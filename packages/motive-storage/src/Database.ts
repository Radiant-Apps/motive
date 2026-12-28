import { PgClient, PgProtocol } from "@effect/sql-pg"
import { Cause, Effect, Fiber, Option, Queue, Schedule } from "effect"
import { SqlClient, SqlError } from "effect/sql"
import type { Fragment } from "effect/sql/Statement"
import { Engine, evidence } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import type { Snapshot } from "@radiantops/motive/driver"

export interface Options {
  readonly prefix?: string
  readonly stepRetention?: number | "all"
  /** Minimum age before a diary entry can be pruned. Defaults to ten minutes. */
  readonly redeliveryWindowMs?: number
  readonly receiptTtlMs?: number
}

export type Target = Snapshot.Identity
export type Failure = SqlError.SqlError | Engine.StorageError

export function identifier(prefix = "statechart"): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(prefix) || new TextEncoder().encode(prefix).length > 32)
    throw new RangeError("Expected a SQL identifier of at most 32 UTF-8 bytes")
  return prefix
}

export function failure(
  who: Target,
  operation: string,
  error: unknown,
  phase: Engine.StorageError["phase"] = "BeforeCommit",
) {
  return new Engine.StorageError({ ...who, operation, phase, evidence: evidence(Cause.fail(error)) })
}

/** An application's error can throw when it is read. It is no database error. */
function isSqlError(error: unknown): error is SqlError.SqlError {
  try {
    return SqlError.isSqlError(error)
  } catch {
    return false
  }
}
/** The operation of the error for a row that is too large for `maxMessageSize`.
 * In the phase `Read`, this client cannot read it. In `BeforeCommit`, Motive did
 * not save it. */
export const unreadableRow = "PostgresMessageExceedsMaxMessageSize"
/** @internal Whether PostgreSQL's client refused a row because of its size. That
 * closes the connection, which looks like an outage. */
export function unreadable(error: unknown, depth = 0): boolean {
  try {
    if (depth > 8 || !error || typeof error !== "object") return false
    if (error instanceof Engine.StorageError)
      return error.operation === unreadableRow && error.phase === "Read"
    // The version of the client is pinned, and the tests need this text.
    if (error instanceof Error && error.message.includes("exceeds maxMessageSize")) return true
    if (SqlError.isSqlError(error)) return unreadable(error.reason, depth + 1)
    if (Cause.isCause(error))
      return error.reasons.some((r) =>
        Cause.isFailReason(r)
          ? unreadable(r.error, depth + 1)
          : Cause.isDieReason(r) && unreadable(r.defect, depth + 1),
      )
    return "cause" in error && unreadable(error.cause, depth + 1)
  } catch {
    // An application's error can throw when it is read. It is no database error.
    return false
  }
}
export function transactionFailure(
  who: Target,
  cause: Cause.Cause<unknown>,
  phase: Engine.StorageError["phase"] = "BeforeCommit",
) {
  for (const reason of cause.reasons) {
    const error = Cause.isFailReason(reason)
      ? reason.error
      : Cause.isDieReason(reason)
        ? reason.defect
        : undefined
    if (!isSqlError(error)) continue
    const failed = unreadable(error)
      ? failure(who, unreadableRow, error, phase === "BeforeCommit" ? "Read" : phase)
      : failure(who, "SQL/" + error.reason._tag, error, phase)
    return Original.withOriginal(failed, cause)
  }
}

const aborts = ["SerializationError", "DeadlockError", "LockTimeoutError"]
export function transient(error: unknown, depth = 0): boolean {
  try {
    if (SqlError.isSqlError(error)) return aborts.includes(error.reason._tag)
    if (error instanceof Engine.StorageError) return aborts.some((tag) => error.operation === "SQL/" + tag)
    if (depth > 6 || !error || typeof error !== "object") return false
    if (Cause.isCause(error))
      return error.reasons.some((r) =>
        Cause.isFailReason(r)
          ? transient(r.error, depth + 1)
          : Cause.isDieReason(r) && transient(r.defect, depth + 1),
      )
    return "cause" in error && transient(error.cause, depth + 1)
  } catch {
    // An application's error can throw when it is read. It is no database error.
    return false
  }
}

/** Include rejected COMMITs (exposed by SqlClient as defects). Retry only a
 * definitive transaction abort, preserving the original failure on exhaustion.
 * Nested calls join the outer unit and never retry a savepoint separately. */
export function retryTransaction<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return Effect.exit(effect).pipe(
    Effect.filterOrFail(
      (exit) => exit._tag === "Success" || !transient(exit.cause),
      (exit) => (exit._tag === "Failure" ? exit.cause : Cause.empty),
    ),
    Effect.retry({ times: 4, schedule: Schedule.exponential("5 millis").pipe(Schedule.jittered) }),
    Effect.catch((cause) => Effect.failCause(cause)),
    Effect.flatMap((exit) =>
      exit._tag === "Failure" ? Effect.failCause(exit.cause) : Effect.succeed(exit.value),
    ),
  )
}

export type Column = "text" | "integer" | "bigint" | "double precision"
export type Columns = Readonly<Record<string, Column>>
/** The address of a machine, for `rows`. */
export const coordinateColumns = { chart_name: "text", instance_id: "text" } as const

const isPgClient = (sql: SqlClient.SqlClient): sql is SqlClient.SqlClient & PgClient.PgClient =>
  PgClient.TypeId in sql

/** Bulk parameters are one JSON array, independent of row count and of the
 * drivers' bind limits. Column names and SQL types are static declarations. */
export class Database {
  readonly prefix: string
  readonly retention: number
  readonly redeliveryWindowMs: number
  readonly pg: boolean
  readonly lock: Fragment
  readonly share: Fragment
  /** A step waits for a lock and then reads what its holder has written, which
   * PostgreSQL shows only at this level. The server, the database or the role can
   * have another default. Transactions that install tables begin with this too. */
  readonly readCommitted: Effect.Effect<void, SqlError.SqlError>
  /** How long a statement can take, and how long it can wait for a lock. */
  readonly limits: Effect.Effect<void, SqlError.SqlError>
  /** Begin a chart's transaction with this. It sets the level and the limits. */
  readonly setup: Effect.Effect<void, SqlError.SqlError>
  readonly sql: SqlClient.SqlClient
  /** The largest row that PostgreSQL's client can read, in bytes. */
  readonly maxMessageSize: number | undefined
  private readonly client: SqlClient.SqlClient
  private cluster?: string
  constructor(
    client: SqlClient.SqlClient,
    readonly options: Options = {},
  ) {
    this.client = client
    this.prefix = identifier(options.prefix)
    this.redeliveryWindowMs = options.redeliveryWindowMs ?? 600_000
    if (!Number.isSafeInteger(this.redeliveryWindowMs) || this.redeliveryWindowMs < 0)
      throw new RangeError("Invalid redelivery window")
    this.retention = options.stepRetention === "all" ? Infinity : (options.stepRetention ?? 100)
    if (this.retention !== Infinity && (!Number.isSafeInteger(this.retention) || this.retention < 0))
      throw new RangeError("Invalid step retention")
    if (
      options.receiptTtlMs !== undefined &&
      (!Number.isSafeInteger(options.receiptTtlMs) || options.receiptTtlMs < 0)
    )
      throw new RangeError("Invalid receipt TTL")
    const sql = (this.sql = client.withoutTransforms())
    this.pg = sql.onDialectOrElse({
      pg: () => true,
      sqlite: () => false,
      orElse: () => {
        throw new TypeError("Expected PostgreSQL or SQLite")
      },
    })
    this.maxMessageSize = isPgClient(sql)
      ? (sql.config.maxMessageSize ?? PgProtocol.defaultMaxMessageSize)
      : undefined
    this.lock = sql.literal(this.pg ? " FOR UPDATE" : "")
    this.share = sql.literal(this.pg ? " FOR SHARE" : "")
    // In small letters. `lost-reply.test.ts` takes COMMIT in capitals for the end
    // of a transaction.
    const level = sql`SET LOCAL transaction_isolation = 'read committed'`
    const limits = [sql`SET LOCAL statement_timeout = '5s'`, sql`SET LOCAL lock_timeout = '250ms'`]
    const begin = (statements: typeof limits) =>
      this.pg ? Effect.asVoid(sql.batch(statements)) : Effect.void
    this.readCommitted = begin([level])
    this.limits = begin(limits)
    this.setup = begin([level, ...limits])
  }
  /** Say so when a server that starts has to wait for its tables. */
  preparing<A, E, R>(tables: string, body: Effect.Effect<A, E, R>) {
    const tell = Effect.logWarning(
      "Still preparing the tables. Another server may be preparing them, or the database does not answer.",
    ).pipe(Effect.annotateLogs({ tables }))
    return Effect.acquireUseRelease(
      Effect.forkDetach(
        Effect.andThen(
          Effect.sleep("5 seconds"),
          Effect.forever(Effect.andThen(tell, Effect.sleep("1 minute"))),
        ),
      ),
      () => body,
      Fiber.interrupt,
    )
  }
  /** How many connections the PostgreSQL pool can open. */
  get connections() {
    const { client } = this
    return Effect.flatMap(Effect.serviceOption(PgClient.PgClient), (pg) =>
      Option.isSome(pg) && pg.value === client
        ? Effect.map(pg.value.poolStats, ({ max }) => max)
        : Effect.succeed(Infinity),
    )
  }
  /** LISTEN is a hint. Subscribe on the driver's dedicated session and
   * scan on initial subscription as well as on every reconnect. */
  watch(channel: string, wake: Effect.Effect<void>) {
    const { client } = this
    return Effect.gen(function* () {
      const pg = yield* Effect.serviceOption(PgClient.PgClient)
      if (Option.isNone(pg) || pg.value !== client) return
      const listen = pg.value.listen(channel)
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const notifications = yield* listen
          yield* wake
          return yield* Effect.forever(Effect.andThen(Queue.take(notifications), wake))
        }),
      ).pipe(
        Effect.tapError((e) => Effect.logWarning("Listener disconnected", e.reason._tag)),
        Effect.retry(Schedule.spaced("1 second")),
      )
    })
  }
  /** The prefix of the Cluster message tables that share this store's
   * transactions. It is unset until a Cluster engine opens them. */
  get clusterPrefix() {
    return this.cluster
  }
  bindCluster(prefix: string) {
    this.cluster = prefix
  }
  shares(client: SqlClient.SqlClient) {
    return this.client === client
  }
  table(name: string) {
    return this.sql(this.prefix + "_" + name)
  }
  /** SQLite preserves a quoted name's spelling but resolves it ignoring
   * ASCII case. Check the marker and independently installed tables. */
  checkNamespace(name = this.prefix): Effect.Effect<void, SqlError.SqlError> {
    if (this.pg) return Effect.void
    const { sql } = this
    return Effect.flatMap(
      sql<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type='table' AND substr(name,1,${name.length})=${name} COLLATE NOCASE
      AND substr(name,${name.length + 1}) IN ('_namespace','_version','_heads','_provider_fences',
        '_messages','_replies','_migrations','_runner_migrations','_runners','_locks')
      ORDER BY CASE WHEN substr(name,1,${name.length})=${name} THEN 1 ELSE 0 END LIMIT 1`,
      (rows) => {
        if (rows.length && rows[0]!.name.slice(0, name.length) !== name)
          return Effect.die(new TypeError("SQLiteNamespaceCaseCollision"))
        return Effect.void
      },
    )
  }
  /** The first DDL serializes competing installers, including the two
   * independent Cluster migrations. Never change an existing spelling. */
  claimNamespace(name = this.prefix) {
    if (this.pg) return Effect.void
    const { sql } = this
    return this.transaction(
      Effect.andThen(
        sql`CREATE TABLE IF NOT EXISTS ${sql(name + "_namespace")} (id INTEGER PRIMARY KEY)`,
        this.checkNamespace(name),
      ),
    )
  }
  /** A chart's transaction. */
  transaction<A, E, R>(body: Effect.Effect<A, E, R>) {
    return this.unit(this.setup, body)
  }
  /** @internal A transaction of someone else's data, at the isolation level that
   * its own client has. */
  ownLevel<A, E, R>(body: Effect.Effect<A, E, R>) {
    return this.unit(this.limits, body)
  }
  /** SQLite's busy wait blocks the whole process, so never repeat it. */
  private unit<A, E, R>(begin: Database["setup"], body: Effect.Effect<A, E, R>) {
    const { sql, pg } = this
    return Effect.flatMap(Effect.serviceOption(sql.transactionService), (tx) => {
      if (tx._tag === "Some") return body
      const unit = sql.withTransaction(Effect.andThen(begin, body))
      return pg ? retryTransaction(unit) : unit
    })
  }
  /** PostgreSQL drivers return a BIGINT as a bigint or as text. */
  integer(value: unknown): number {
    const n = Number(value)
    if (!Number.isSafeInteger(n)) throw new RangeError("Expected a safe integer")
    return n
  }
  /** JSON whose fields a query can read. An application's text can hold a NUL or
   * half of a surrogate pair. PostgreSQL saves the escapes of both, but it
   * refuses to read any field of a document that has one. Leave them out. JSON
   * inside JSON keeps them, because its own escapes start with two backslashes.
   * Most documents have no such escape and skip the replacement, which is slow. */
  readable(json: Fragment): Fragment {
    const { sql } = this
    if (!this.pg) return json
    const refused = sql.literal(String.raw`'(\\[^u])|\\u(?:0000|d[89a-f][0-9a-f]{2})'`)
    const kept = sql.literal(String.raw`'\1'`)
    return sql`CASE WHEN position(${sql.literal(String.raw`'\u'`)} IN ${json})=0 THEN ${json}
      ELSE regexp_replace(${json},${refused},${kept},'g') END`
  }
  rows(data: readonly object[], shape: Columns) {
    const { sql } = this
    const columns = Object.entries(shape)
    for (const [name, type] of columns) {
      if (!/^[a-z][a-z_]*$/.test(name) || !["text", "integer", "bigint", "double precision"].includes(type))
        throw new Error("Invalid column")
    }
    const json = JSON.stringify(data)
    if (this.pg)
      return sql`SELECT * FROM jsonb_to_recordset(${json}::jsonb) AS batch(${sql.literal(columns.map(([name, t]) => '"' + name + '" ' + t).join(","))})`
    return sql`SELECT ${sql.literal(columns.map(([name]) => "json_extract(value,'$." + name + "') AS \"" + name + '"').join(","))} FROM json_each(${json}) WHERE true`
  }
}

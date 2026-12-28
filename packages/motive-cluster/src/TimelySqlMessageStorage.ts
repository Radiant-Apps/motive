import { Clock, Context, Deferred, Duration, Effect, Exit, Layer, Option, identity } from "effect"
import {
  ClusterError,
  MessageStorage,
  Reply,
  RunnerHealth,
  Runners,
  RunnerStorage,
  Sharding,
  ShardingConfig,
  Snowflake,
  SqlMessageStorage,
  SqlRunnerStorage,
} from "effect/cluster"
import { Digest } from "effect/crypto"
import { SqlClient, SqlError } from "effect/sql"
import {
  MessageSize,
  failure,
  identifier,
  retryTransaction,
  type Database,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import * as Tables from "./ClusterTables.js"
import { answering, confirmed, replying, storing } from "./Confirm.js"
import { checkHost, hostOf, hosts, tellsHost } from "./Host.js"
import { isMachine, patiently, replied } from "./Retry.js"

export interface RuntimeOptions {
  /** Defaults to the storage prefix followed by `_cluster`. */
  readonly clusterPrefix?: string
  readonly runnerStorage?: "memory" | "sql"
  readonly shardingConfig?: Partial<ShardingConfig.ShardingConfig["Service"]>
  readonly rediscoverMillis?: number
}
export function prefix(db: Database, options: RuntimeOptions) {
  return options.clusterPrefix === undefined ? db.prefix + "_cluster" : identifier(options.clusterPrefix)
}

export { isFinished } from "./ClusterTables.js"
export const replyGone = "ReplyUnavailable"
type Replies = MessageStorage.MessageStorage["Service"]["repliesFor"]
/** A caller on another runner polls for its reply. Once its request is gone no
 * reply can come, so end the call and say that the change may be saved. */
function endLostCalls(db: Database, base: Replies): Replies {
  let checked = -Infinity
  return (requests) =>
    Effect.gen(function* () {
      const all = Array.from(requests)
      const replies = yield* base(all)
      const now = Number((yield* Clock.monotonicTimeNanos) / 1_000_000n)
      const prefix = db.clusterPrefix
      if (!all.length || !prefix || now - checked < 1000) return replies
      checked = now
      const answered = new Set(replies.map((reply) => reply.requestId))
      const waiting = all.filter(
        ({ envelope }) => !answered.has(envelope.requestId) && isMachine(envelope.address),
      )
      if (!waiting.length) return replies
      const ids = waiting.map(({ envelope }) => envelope.requestId)
      const rows = yield* Tables.present(db, prefix, ids).pipe(Effect.orDie)
      const kept = new Set(rows.map((row) => row.id))
      for (const request of waiting)
        if (!kept.has(String(request.envelope.requestId)))
          replies.push(gone(request, "The reply was removed"))
      return replies
    })
}

/** Whom a saved message or answer is for. A host can run entities of its own. */
const targetOf = ({ entityType, entityId }: { entityType: string; entityId: string }): Target => ({
  chartName: isMachine({ entityType }) ? entityType.slice("Statechart/".length) : entityType,
  instanceId: entityId,
})
/** Only Motive's own messages have names that Motive wrote. */
const describe = (address: { readonly entityType: string }, start: string) =>
  isMachine(address) ? MessageSize.describe(start) : "message"
interface Request {
  readonly envelope: {
    readonly requestId: ConstructorParameters<typeof Reply.WithExit>[0]["requestId"]
    readonly address: { readonly entityType: string; readonly entityId: string }
  }
}
type Encoded = Effect.Success<ReturnType<typeof SqlMessageStorage.makeEncodedStorage>>
function gone({ envelope: { requestId, address } }: Request, why: string) {
  const error = failure(targetOf(address), replyGone, why, "AfterCommit")
  // Every request to a machine declares Motive's own errors.
  const exit = isMachine(address) ? Exit.fail(error) : Exit.die(error)
  return new Reply.WithExit({ id: requestId, requestId, exit: exit as never })
}
/** One read finds the answers for all callers on this server. If one is too large
 * to read, tell its caller, and read the others. A server with a higher limit, or
 * an earlier release, has saved it. As in Cluster's own read, a chunk that the
 * caller has confirmed does not count, or its stream would end while it runs. */
function readable(db: Database, name: string, base: Replies): Replies {
  return (requests) => {
    const all = Array.from(requests)
    return Effect.catch(base(all), (error) =>
      Effect.gen(function* () {
        if (!MessageSize.unreadable(error)) return yield* error
        const ids = all.map(({ envelope }) => envelope.requestId)
        const rows = yield* Tables.oversizedReplies(db, name, ids).pipe(
          Effect.mapError((cause) => new ClusterError.PersistenceError({ cause })),
        )
        if (!rows.length) return yield* error
        const large = new Set(rows.map((row) => row.id))
        const isLarge = ({ envelope }: Request) => large.has(String(envelope.requestId))
        const replies = yield* base(all.filter((request) => !isLarge(request)))
        for (const request of all.filter(isLarge)) replies.push(gone(request, "The reply is too large"))
        return replies
      }),
    )
  }
}
/** Refuse a message that no server could read. It would keep all others waiting. */
function fits(db: Database, envelope: Parameters<Encoded["saveEnvelope"]>[0]["envelope"]) {
  if (db.maxMessageSize === undefined || envelope._tag !== "Request") return Effect.void
  const payload = JSON.stringify(envelope.payload)
  const { address, headers } = envelope
  return MessageSize.check(
    db,
    targetOf(address),
    () => describe(address, payload),
    payload,
    JSON.stringify(headers),
  ).pipe(Effect.mapError((cause) => new ClusterError.PersistenceError({ cause })))
}
type Shards = Parameters<Encoded["resetShards"]>[0]
/** Read without the messages that this server cannot read. */
function unread(db: Database, name: string, base: Pick<Encoded, "resetShards">) {
  const told = new Set<string>()
  /** Cluster would read each of them again, with all others, and fail each time.
   * Reserve them like any other message, for ten minutes. A shard can have a new
   * owner by now, which must not wait longer than that.
   *
   * Cluster reads the request of a stream together with the last chunk, once the
   * caller has confirmed that chunk. Each can fit, and the two together not. */
  const setAside = (shards: readonly string[]) =>
    Effect.gen(function* () {
      const rows = yield* Tables.reserveOversized(db, name, shards)
      for (const row of rows) {
        if (told.has(row.id)) continue
        told.add(row.id)
        const address = { entityType: row.entity_type, entityId: row.entity_id }
        const what = row.streams
          ? "request with the last chunk of its stream"
          : describe(address, row.start)
        yield* MessageSize.tell(db, targetOf(address), row, what)
      }
      return rows.length > 0
    }).pipe(Effect.mapError((cause) => new ClusterError.PersistenceError({ cause })))
  // The failed read has reserved the others too.
  return <A, E, R>(shards: Shards, read: Effect.Effect<A, E, R>) =>
    Effect.catchIf(read, MessageSize.unreadable, (error) =>
      Effect.andThen(base.resetShards(shards), setAside(shards)).pipe(
        Effect.flatMap((found) => (found ? read : Effect.fail(error))),
      ),
    )
}

/** Cluster reserves the messages that it reads, for every shard that it remembers.
 * A runner that was frozen for longer than its lease remembers shards that another
 * runner has by now, and their events would wait while later ones run. So confirm
 * the locks before a read if that was last done more than half a lease ago. Remove
 * this once Effect checks the locks itself before it reads. */
function confirming(base: MessageStorage.MessageStorage["Service"]) {
  return Effect.gen(function* () {
    // The package pins the Effect version that defines this.
    // @effect-diagnostics-next-line unstableApiUsage:off
    const { refresh } = yield* RunnerStorage.RunnerStorage
    const { runnerAddress, shardLockExpiration } = yield* ShardingConfig.ShardingConfig
    const limit = Duration.toMillis(Duration.fromInputUnsafe(shardLockExpiration)) / 2
    // Unlike the monotonic clock, this one also counts the time that a computer sleeps.
    const now = Clock.currentTimeMillis
    const old = (from: number, to: number) => Math.abs(to - from) >= limit
    let confirmed = -Infinity
    const read: typeof base.unprocessedMessages = (shards, options) =>
      Effect.gen(function* () {
        const began = yield* now
        if (Option.isNone(runnerAddress) || !old(confirmed, began))
          return yield* base.unprocessedMessages(shards, options)
        const remembered = Array.from(shards)
        const held = yield* refresh(runnerAddress.value, remembered)
        // Cluster learns of a lost shard later. Ask before each read until then.
        if (held.length === remembered.length) confirmed = began
        // The runner can also have been frozen while it waited for this answer.
        return yield* old(began, yield* now)
          ? read(shards, options)
          : base.unprocessedMessages(held, options)
      })
    return read
  })
}

export class Pulse {
  private latch = Deferred.makeUnsafe<void>()
  readonly notify = Effect.sync(() => {
    const old = this.latch
    this.latch = Deferred.makeUnsafe<void>()
    Deferred.doneUnsafe(old, Effect.void)
  })
  alarm() {
    const signal = Deferred.await(this.latch)
    return (duration: number) => signal.pipe(Effect.timeoutOrElse({ duration, orElse: () => Effect.void }))
  }
  wait(fallback: number) {
    return this.alarm()(fallback)
  }
}
/** Recreate the transaction and its notification buffer on every attempt.
 * As in Database.transaction, only the outermost one retries, and only
 * PostgreSQL retries at once. */
function transaction(
  db: Database,
  base: MessageStorage.MessageStorage["Service"],
): MessageStorage.MessageStorage["Service"]["withTransaction"] {
  return (body) =>
    Effect.flatMap(Effect.serviceOption(db.sql.transactionService), (tx) => {
      const unit = Effect.suspend(() => base.withTransaction(body))
      if (tx._tag === "Some") return unit
      return patiently(unit, db.pg ? retryTransaction : identity, db.sql`SELECT 1`)
    })
}

function install(db: Database, name: string, sqlRunners: boolean) {
  const { sql } = db
  const run = Effect.gen(function* () {
    if (db.pg) {
      yield* db.readCommitted
      // Effect resolves its migration histories through search_path. Check
      // every relation under one lock shared by all schemas using this prefix.
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${"motive/cluster/" + name},0))`
      const tables = ["storage", "migrations", "messages", "replies"]
      if (sqlRunners) tables.push("runner_migrations", "runners", "locks")
      const foreign = yield* sql<{ relation: string; namespace: string; active: string }>`
        SELECT c.relname AS relation,n.nspname AS namespace,current_schema() AS active FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relname IN ${sql.in(tables.map((t) => name + "_" + t))}
          AND pg_table_is_visible(c.oid) AND n.nspname<>current_schema()`
      if (foreign.length)
        return yield* Effect.die(
          new TypeError(
            `Cluster tables outside the current schema "${foreign[0]!.active}" (${foreign.map((t) => t.namespace + "." + t.relation).join(", ")}). If these tables belong to this app, put their schema first in search_path. Otherwise, use a different clusterPrefix or remove the other schema from search_path.`,
          ),
        )
    } else yield* db.claimNamespace(name)
    // These tables can serve one storage. Another one would take its messages.
    const owner = sql(name + "_storage")
    yield* sql`CREATE TABLE IF NOT EXISTS ${owner} (id INTEGER PRIMARY KEY CHECK(id=1), prefix TEXT NOT NULL)`
    yield* sql`INSERT INTO ${owner}(id,prefix) VALUES(1,${db.prefix}) ON CONFLICT(id) DO NOTHING`
    const [saved] = yield* sql<{ prefix: string }>`SELECT prefix FROM ${owner}`
    if (saved?.prefix !== db.prefix)
      return yield* Effect.die(
        new TypeError(
          `The Cluster tables "${name}" belong to Motive storage "${saved?.prefix}", not "${db.prefix}". Give this process a clusterPrefix of its own.`,
        ),
      )
    yield* Layer.build(SqlMessageStorage.layerMigrations({ prefix: name }))
    if (sqlRunners) yield* Layer.build(SqlRunnerStorage.layerMigrations({ prefix: name }))
    yield* Tables.installSchedule(db, name)
  })
  return db.pg ? db.preparing(name, sql.withTransaction(run)) : run
}

/** Machines and their messages belong together. Under another prefix a process
 * would not see the messages that these machines still wait for. */
function checkPrefix(db: Database, name: string) {
  return Effect.flatMap(db.sql<{ prefix: string }>`SELECT prefix FROM ${db.table("cluster")}`, ([saved]) =>
    saved && saved.prefix !== name
      ? Effect.die(
          new TypeError(
            `Motive storage "${db.prefix}" uses clusterPrefix "${saved.prefix}", not "${name}". Start every process of this storage with the saved clusterPrefix, or give this process another storage prefix.`,
          ),
        )
      : Effect.void,
  )
}

export function layerWith(options: RuntimeOptions = {}) {
  const sqlRunners = options.runnerStorage === "sql"
  return Layer.unwrap(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const client = yield* SqlClient.SqlClient
      if (!db.shares(client))
        return yield* Effect.die(new TypeError("JointTransactionRequiresSharedSqlClient"))
      // The leases and LISTEN keep one each, so with fewer all other work waits forever.
      if (sqlRunners && (yield* db.connections) < 3)
        return yield* Effect.die(new TypeError("SqlRunnerStorageNeedsThreeConnections"))
      const name = prefix(db, options)
      yield* checkPrefix(db, name)
      yield* install(db, name, sqlRunners)
      // Another process can have saved its own prefix since the first check, or
      // do so now. Where another isolation level is the default, this would fail.
      const claim = Effect.andThen(
        db.transaction(
          sql`INSERT INTO ${db.table("cluster")}(id,prefix) VALUES(1,${name}) ON CONFLICT(id) DO NOTHING`,
        ),
        checkPrefix(db, name),
      )
      const messages = Layer.effect(
        MessageStorage.MessageStorage,
        Effect.gen(function* () {
          const { runnerAddress } = yield* ShardingConfig.ShardingConfig
          const encoded = yield* SqlMessageStorage.makeEncodedStorage({ prefix: name })
          const wake =
            db.pg && sqlRunners
              ? sql`SELECT pg_notify(${name + "_wake"},'')`.pipe(
                  Effect.asVoid,
                  // The request is stored by now. Report this as Cluster reports that.
                  Effect.mapError((cause) => new ClusterError.PersistenceError({ cause })),
                )
              : Effect.void
          // Cluster reserves the messages it reads for ten minutes. A reservation
          // whose answer is lost is saved all the same, and a release can fail.
          // Release this runner's messages then, before it reads again. It skips
          // those that it is running.
          let stale = false
          const skip = unread(db, name, encoded)
          const releasing = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.onError(effect, () =>
              Effect.sync(() => {
                stale = true
              }),
            )
          const base = yield* MessageStorage.makeEncoded({
            ...encoded,
            // Do not try again here. Cluster reads again within a second, and only
            // then knows which shards have left this runner.
            unprocessedMessages: (shards, now, limits) =>
              Effect.suspend(() => {
                const release = stale ? encoded.resetShards(shards) : Effect.void
                stale = false
                const read = encoded.unprocessedMessages(shards, now, limits)
                return releasing(Effect.andThen(release, skip(shards, read)))
              }),
            resetRequests: (requests) => releasing(encoded.resetRequests(requests)),
            resetAddresses: (addresses) => releasing(encoded.resetAddresses(addresses)),
            resetShards: (shards) => releasing(encoded.resetShards(shards)),
            saveEnvelope: (message) =>
              Effect.flatMap(Effect.serviceOption(sql.transactionService), (tx) => {
                const save = Effect.andThen(fits(db, message.envelope), encoded.saveEnvelope(message))
                if (tx._tag === "Some") return Effect.tap(save, () => wake)
                return storing(save, MessageStorage.SaveResultEncoded.Success(), wake)
              }),
            saveReply: (reply) =>
              Effect.flatMap(Effect.serviceOption(sql.transactionService), (tx) =>
                tx._tag === "Some"
                  ? Effect.andThen(replying(reply), encoded.saveReply(reply))
                  : answering(db, name, reply, encoded.saveReply(reply)),
              ),
            withTransaction: (body) =>
              Effect.catchIf(confirmed(db, name)(body), SqlError.isSqlError, Effect.die),
          })
          const telling: typeof base = {
            ...base,
            saveReply: (reply) =>
              Effect.tap(base.saveReply(reply), () =>
                "exit" in reply.reply ? replied(reply.reply.exit) : Effect.void,
              ),
          }
          return MessageStorage.MessageStorage.of({
            ...telling,
            clearReplies: tellsHost(
              {
                client,
                tables: name,
                runnerStorage: sqlRunners ? "sql" : "memory",
                clientOnly: Option.isNone(runnerAddress),
              },
              base.clearReplies,
            ),
            // Without leases there is no other runner. A message that is read keeps
            // the `saveReply` of the object that read it, so do not pass `base`.
            ...(sqlRunners && { unprocessedMessages: yield* confirming(telling) }),
            repliesFor: endLostCalls(db, readable(db, name, base.repliesFor)),
            withTransaction: transaction(db, base),
          })
        }),
      ).pipe(Layer.provide(Snowflake.layerGenerator))
      const runners = sqlRunners
        ? SqlRunnerStorage.layerStorage({ prefix: name })
        : RunnerStorage.layerMemory
      return Sharding.layer.pipe(
        Layer.tap((context) =>
          Effect.gen(function* () {
            const sharding = Context.get(context, Sharding.Sharding)
            const host = yield* hostOf(sharding)
            if (!host)
              return yield* Effect.die(
                new TypeError(
                  'Another Effect Cluster runs in this layer graph, and Effect would run the machines on it. Provide your own entities and their clients with the layer of the machines. To keep two Clusters, first read "An app with its own Cluster" in the README of @radiantops/motive-cluster, because messages can be lost.',
                ),
              )
            // After a refusal the author can still choose another prefix.
            yield* checkHost(db, host, name)
            yield* claim
            db.bindCluster(name)
            hosts.set(sharding, host)
          }),
        ),
        Layer.provideMerge(Runners.layerNoop),
        Layer.provideMerge(messages),
        Layer.provide([runners, RunnerHealth.layerNoop]),
        Layer.provide([
          Digest.layerWebCrypto,
          ShardingConfig.layer({
            shardsPerGroup: 16,
            entityMessagePollInterval: Duration.seconds(5),
            entityReplyPollInterval: Duration.millis(20),
            // At a limit, new machines wait without an error until others leave memory.
            maxResidentEntities: "unbounded",
            ...options.shardingConfig,
            shardLockDisableAdvisory: true,
          }),
        ]),
      )
    }),
  )
}

/** A persisted deadline is authoritative. The local notification shortens the
 * next wait. A newly assigned shard and a missed notification both converge
 * through rediscovery. Keep the last valid alarm if a scan fails. */
export function wakeups(
  db: Database,
  sharding: Pick<Sharding.Sharding["Service"], "pollStorage">,
  options: RuntimeOptions,
  pulse: Pulse,
) {
  const name = db.clusterPrefix ?? prefix(db, options)
  const fallback = options.rediscoverMillis ?? 1000
  const retry = Math.min(1000, Math.max(50, fallback || 1000))
  return Effect.gen(function* () {
    let earliest: number | undefined
    while (true) {
      const before = yield* Clock.currentTimeMillis
      const wait = pulse.alarm()
      const found = yield* Effect.result(Tables.nextDeadline(db, name, before))
      if (found._tag === "Success")
        earliest = found.success[0] ? Number(found.success[0].deliver_at) : undefined
      else {
        yield* Effect.logWarning("Deadline rediscovery failed", found.failure.reason._tag)
        if (earliest !== undefined && earliest <= before) earliest = undefined
      }
      yield* sharding.pollStorage
      const now = yield* Clock.currentTimeMillis
      const interval = found._tag === "Success" ? fallback : retry
      const delay = earliest === undefined ? interval : Math.min(interval, Math.max(1, earliest - now))
      yield* wait(delay)
    }
  })
}

import { Clock, Deferred, Effect, Exit, Latch, type Cause } from "effect"
import {
  coordinateColumns,
  coordinates,
  type Database,
  type Head,
  type Target,
} from "@radiantops/motive-storage/internal"
import { keyOf } from "./Runtime.js"

type Saved = Pick<Head, "seq" | "status" | "incident_id" | "start_id">
type Row = Omit<Saved, "seq"> & {
  readonly chart_name: string | null
  readonly id: string
  readonly number: string
}
/** What a viewer has read of a machine. */
export interface Seen {
  readonly who: Target
  readonly head: string
  /** The pools that the machine uses, as this viewer has read them.
   * Other machines can change them. A pool that does not exist yet is `undefined`. */
  readonly pools?: ReadonlyMap<string, string | undefined> | undefined
  /** This viewer shows the pools too, and not only the steps of the machine. */
  readonly ledger?: boolean
}
export const headOf = ({ seq, status, incident_id, start_id }: Saved) =>
  JSON.stringify([seq, status, incident_id, start_id])
/** The machine of a pool can be purged and start again. Its pool can then have
 * the same revision as before. */
const poolOf = ({ number, start_id }: Pick<Row, "number" | "start_id">) =>
  JSON.stringify([number, start_id])
const poolRows = (db: Database, ids: readonly string[]) => db.sql<Row>`
  SELECT NULL AS chart_name,p.provider_id AS id,CAST(p.revision AS TEXT) AS number,
      NULL AS status,NULL AS incident_id,h.start_id
    FROM ${db.table("provider_ledgers")} AS p LEFT JOIN ${db.table("heads")} AS h
      ON h.chart_name=p.chart_name AND h.instance_id=p.instance_id
    WHERE p.provider_id IN (${db.rows(
      ids.map((id) => ({ id })),
      { id: "text" },
    )})`

interface Wait {
  readonly machine: string
  readonly seen: Seen
  readonly changed: Deferred.Deferred<void>
}
const pause = Effect.sleep(20)
const longPause = Effect.sleep("10 seconds")

/** Viewers wait here until their machine changes, and then each reads for itself.
 * A commit on this server wakes them at once. To find everything else, such as a
 * commit on another server, one statement asks about many machines together. */
export class Watch {
  private readonly waits = new Map<string, Set<Wait>>()
  /** Those who show pools too. */
  private readonly pooled = new Set<Wait>()
  private readonly sooner = new Set<Wait>()
  private readonly watched = Latch.makeUnsafe()
  private readonly hurry = Latch.makeUnsafe()
  private closed = false
  /** No other warning before this time, by a clock that nobody can set back. */
  private quiet = 0n
  constructor(
    private readonly db: Database,
    readonly readAfterTimeoutMillis = 30_000,
  ) {
    if (!Number.isSafeInteger(readAfterTimeoutMillis) || readAfterTimeoutMillis < 1)
      throw new RangeError("InvalidReadAfterTimeoutMillis")
  }

  /** A viewer can read and wait again before this returns, so pass a copy. */
  private wake(waits: readonly Wait[]) {
    for (const { changed } of waits) Deferred.doneUnsafe(changed, Exit.void)
  }
  private all() {
    return Array.from(this.waits.values()).flatMap((waits) => Array.from(waits))
  }
  /** Do not let them wait for the next look at everybody. */
  private soon(waits: Iterable<Wait>) {
    for (const wait of waits) this.sooner.add(wait)
    if (this.sooner.size) this.hurry.openUnsafe()
  }

  /** What a viewer of these pools has seen. Call it in the transaction that has
   * read and locked those that are `there`. */
  pools(ids: readonly string[], there: ReadonlyMap<string, unknown>) {
    const found = ids.filter((id) => there.has(id))
    const rows = found.length ? poolRows(this.db, found) : Effect.succeed([])
    return Effect.map(rows, (list) => {
      const now = new Map(list.map((row) => [row.id, poolOf(row)]))
      return new Map(ids.map((id) => [id, now.get(id)]))
    })
  }

  /** Those whose machine is no longer as they saw it. A damaged number differs
   * from every other one, so its own viewers read it and report it. Numbers come
   * as text, because SQLite's driver refuses all rows if one has too large a
   * number. One statement asks for both, so it works or fails for everybody. */
  private ask(waits: readonly Wait[]) {
    const { db } = this
    const machines = new Map(waits.map(({ machine, seen }) => [machine, seen.who]))
    const poolsOf = ({ seen }: Wait) => Array.from((seen.ledger && seen.pools) || [])
    const ids = new Set(waits.flatMap((wait) => poolsOf(wait).map(([id]) => id)))
    const question = db.sql<Row>`
      SELECT chart_name,instance_id AS id,CAST(seq AS TEXT) AS number,status,incident_id,start_id
        FROM ${db.table("heads")} WHERE (chart_name,instance_id) IN
          (${db.rows(coordinates(Array.from(machines.values())), coordinateColumns)})
      UNION ALL ${poolRows(db, Array.from(ids))}`
    return Effect.map(question, (rows) => {
      const now = { heads: new Map<string, string>(), pools: new Map<string, string>() }
      for (const row of rows)
        if (row.chart_name === null) now.pools.set(row.id, poolOf(row))
        else
          now.heads.set(
            keyOf({ chartName: row.chart_name, instanceId: row.id }),
            headOf({ ...row, seq: Number(row.number) }),
          )
      return waits.filter(
        (wait) =>
          now.heads.get(wait.machine) !== wait.seen.head ||
          poolsOf(wait).some(([id, pool]) => now.pools.get(id) !== pool),
      )
    })
  }

  /** Ask for a thousand viewers at a time, because SQLite holds the whole process
   * for each question. If one fails, those not asked about yet read for
   * themselves, but only after a while, so that they do not become a load. */
  private look(waits: readonly Wait[]) {
    let rest = waits
    return Effect.gen({ self: this }, function* () {
      while (rest.length) {
        // Others have left meanwhile, or have heard of a change.
        const part = rest.slice(0, 1000).filter((wait) => this.waits.get(wait.machine)?.has(wait))
        if (part.length) this.wake(yield* Effect.timeout(this.ask(part), "5 seconds"))
        rest = rest.slice(1000)
        yield* Effect.yieldNow
      }
    }).pipe(
      // Whatever happened, ask again. This does not catch the end of the server.
      Effect.catchCause((cause) =>
        Effect.gen({ self: this }, function* () {
          const outcome =
            "Cannot ask which machines have changed. The viewers concerned will read their machines themselves."
          yield* this.warn(outcome, cause)
          yield* Effect.sleep("1 second")
          this.wake(rest)
        }),
      ),
    )
  }
  private warn(outcome: string, cause: Cause.Cause<unknown>) {
    return Effect.gen({ self: this }, function* () {
      const now = yield* Clock.monotonicTimeNanos
      if (now < this.quiet) return
      this.quiet = now + 60_000_000_000n
      yield* Effect.ignoreCause(Effect.logWarning(outcome, cause))
    })
  }

  /** A viewer can reject a key that this server or another viewer accepts.
   * Compare only the saved versions here. Leave each viewer registered for
   * direct wakes until its own turn to read, and hold no connection meanwhile. */
  private readonly check = Effect.gen({ self: this }, function* () {
    const waits = this.all().filter(({ seen }) => !seen.ledger && seen.pools?.size)
    for (let i = 0; i < waits.length; i += 1000) {
      const part = waits.slice(i, i + 1000).filter((wait) => this.waits.get(wait.machine)?.has(wait))
      if (!part.length) continue
      const ids = new Set(part.flatMap(({ seen }) => Array.from(seen.pools!.keys())))
      const result = yield* Effect.exit(Effect.timeout(poolRows(this.db, Array.from(ids)), "5 seconds"))
      let changed = part
      if (Exit.isSuccess(result)) {
        const now = new Map(result.value.map((row) => [row.id, poolOf(row)]))
        changed = part.filter(({ seen }) =>
          Array.from(seen.pools!).some(([id, pool]) => now.get(id) !== pool),
        )
      } else {
        yield* this.warn(
          "Cannot check Resources. Viewers will read their machines themselves.",
          result.cause,
        )
        yield* Effect.sleep("1 second")
      }
      for (let j = 0; j < changed.length; j += 4) {
        this.wake(changed.slice(j, j + 4))
        yield* pause
      }
    }
  })

  /** Ends once the machine is no longer as `seen`. */
  changed(seen: Seen) {
    return Effect.uninterruptibleMask((restore) => {
      if (this.closed) return restore(pause)
      const machine = keyOf(seen.who)
      const wait: Wait = { machine, seen, changed: Deferred.makeUnsafe() }
      const waits = this.waits.get(machine) ?? new Set()
      this.waits.set(machine, waits.add(wait))
      if (seen.ledger && seen.pools?.size) this.pooled.add(wait)
      this.watched.openUnsafe()
      // The machine can have changed after it was read and before this line.
      this.soon([wait])
      return Effect.ensuring(
        restore(Deferred.await(wait.changed)),
        Effect.sync(() => {
          this.sooner.delete(wait)
          this.pooled.delete(wait)
          waits.delete(wait)
          if (!waits.size) this.waits.delete(machine)
        }),
      )
    })
  }

  /** Run this after each commit of the machine `who` on this server. */
  touch(who: Target) {
    return Effect.sync(() => {
      this.wake(Array.from(this.waits.get(keyOf(who)) ?? []))
      // The step can also have changed a pool of another machine.
      this.soon(this.pooled)
    })
  }

  /** The first loop looks at everybody, and again 20 ms after each look. The
   * second looks without that pause at those who have just begun to wait, and
   * at the viewers of pools after a step on this server.
   *
   * The third checks the pools of the other viewers, which do not show them. */
  readonly run = Effect.all(
    [
      Effect.gen({ self: this }, function* () {
        yield* this.watched.await
        yield* pause
        if (this.waits.size) yield* this.look(this.all())
        else this.watched.closeUnsafe()
      }).pipe(Effect.forever),
      Effect.gen({ self: this }, function* () {
        yield* this.hurry.await
        this.hurry.closeUnsafe()
        const waits = Array.from(this.sooner)
        this.sooner.clear()
        yield* this.look(waits)
      }).pipe(Effect.forever),
      Effect.gen({ self: this }, function* () {
        yield* this.watched.await
        yield* longPause
        yield* this.check
      }).pipe(Effect.forever),
    ],
    { concurrency: "unbounded", discard: true },
  ).pipe(
    Effect.withTracerEnabled(false),
    // After that, whoever still waits reads for itself.
    Effect.ensuring(
      Effect.sync(() => {
        this.closed = true
        this.wake(this.all())
      }),
    ),
  )
}

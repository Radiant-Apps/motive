import { Cause, Context, Effect, Schedule, Tracer } from "effect"
import { Entity } from "effect/cluster"
import { SqlError } from "effect/sql"
import type { Database } from "@radiantops/motive-storage/internal"
import { answer } from "./Retry.js"
import { saved } from "./ClusterTables.js"

interface Reply {
  readonly id: string
  readonly requestId: string
}
/** One attempt to save a stored request. */
interface Attempt {
  reply?: Reply
  readonly later: Effect.Effect<void>[]
}
const Current = Context.Reference<Attempt | undefined>("@radiantops/motive-cluster/Attempt", {
  defaultValue: () => undefined,
})

/** Leaves out what belongs to one request to an entity. The handlers of a chart
 * outlive the request in which they are registered or made. */
export const outside = ({ sql }: Database) =>
  Context.omit(
    Entity.CurrentAddress,
    // Entity.keepAlive uses it together with the address.
    // @effect-diagnostics-next-line unstableApiUsage:off
    Entity.KeepAliveLatch,
    sql.transactionService,
    Current,
    Tracer.ParentSpan,
  )

/** Run this once the step is saved. `sql.afterCommit` does the same, but it
 * forgets everything when the answer to COMMIT is lost. */
export function afterCommit<R>({ sql }: Database, effect: Effect.Effect<void, never, R>) {
  return Effect.contextWith((context: Context.Context<R>) => {
    let ran = false
    const once = Effect.suspend(() => {
      if (ran) return Effect.void
      ran = true
      return effect
    })
    Context.get(context, Current)?.later.push(
      Effect.provideContext(once, Context.omit(sql.transactionService)(context) as Context.Context<R>),
    )
    return sql.afterCommit(once)
  })
}

const errorOf = (r: Cause.Reason<unknown>) =>
  Cause.isFailReason(r) ? r.error : Cause.isDieReason(r) ? r.defect : undefined
/** Run part of a step so that its failure undoes that part alone, with
 * everything it left for after the commit. If the database cannot begin, keep or
 * undo it, its writes can still be there. Then only the error of the database
 * counts, as a defect that undoes the whole step. A caller must not handle it as
 * a failure of the part. */
export const alone = <A, E, R>({ sql }: Database, body: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Current, (attempt) => {
    const before = attempt?.later.length ?? 0
    let own: ReadonlySet<unknown> = new Set()
    const noted = Effect.tapCause(body, ({ reasons }) =>
      Effect.sync(() => {
        own = new Set(reasons.map(errorOf))
      }),
    )
    return Effect.catchCause(sql.withTransaction(noted), (cause) => {
      attempt?.later.splice(before)
      // Effect adds the error of the database, and makes a defect of ours.
      const broken = cause.reasons.filter((r) => !Cause.isInterruptReason(r) && !own.has(errorOf(r)))
      return Effect.failCause(
        broken.length
          ? Cause.fromReasons<never>(broken.map((r) => Cause.makeDieReason(errorOf(r))))
          : (cause as Cause.Cause<E>),
      )
    })
  })

/** Note the reply that this transaction saves. */
export const replying = (reply: Reply) =>
  Effect.map(Current, (attempt) => {
    if (attempt) attempt.reply = reply
  })

/** Whether this fiber answers a request to a machine. A host can run entities of
 * its own beside the machines, and give them any name.
 *
 * Cluster passes on what a caller has to the entity that it calls or registers.
 * So an application's code runs without this. `confirmed` takes it away inside a
 * step, and `Transport` around everything else. */
export const ForMachine = Context.Reference<boolean>("@radiantops/motive-cluster/ForMachine", {
  defaultValue: () => false,
})

/** Cluster's transaction around a step and its reply. A connection can drop
 * after the database has saved both and before the runner hears of it. Ask the
 * database then, before anything is answered, logged, parked or repeated. */
export function confirmed(db: Database, prefix: string) {
  const { sql, setup, limits } = db
  // An entity of the host's own keeps the isolation level of its client.
  const begin = Effect.flatMap(ForMachine, (machine) => (machine ? setup : limits))
  return <A, E, R>(body: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.serviceOption(sql.transactionService), (outer) => {
      if (outer._tag === "Some") return sql.withTransaction(body)
      const attempt: Attempt = { later: [] }
      let done: { readonly value: A } | undefined
      return sql
        .withTransaction(
          Effect.andThen(begin, Effect.provideService(body, ForMachine, false)).pipe(
            Effect.tap((value) =>
              Effect.sync(() => {
                done = { value }
              }),
            ),
            Effect.provideService(Current, attempt),
          ),
        )
        .pipe(
          Effect.catchCause((cause) => {
            if (!done || !attempt.reply) return Effect.failCause(cause)
            const { value } = done
            const check = Effect.interruptible(saved(db, prefix, attempt.reply))
            return Effect.matchCauseEffect(answer(check, sql`SELECT 1`), {
              // The runner is closing. The next owner finds out.
              onFailure: () => Effect.failCause(cause),
              onSuccess: (found) =>
                found
                  ? Effect.as(
                      Effect.forEach(
                        attempt.later,
                        (effect) => Effect.ignoreCause(effect, { log: "Unhandled" }),
                        { discard: true },
                      ),
                      value,
                    )
                  : Effect.failCause(cause),
            })
          }),
        )
    })
}

/** Cluster's error for a failed statement. */
interface Unsaved {
  readonly cause: unknown
}
const reason = ({ cause }: Unsaved) => (SqlError.isSqlError(cause) ? cause.reason._tag : undefined)
/** Save a reply that no step saves. If an earlier try was saved and only its
 * answer was lost, the next one finds that the request has its reply. */
export const answering = <E extends Unsaved, R>(
  db: Database,
  prefix: string,
  reply: Reply,
  save: Effect.Effect<void, E, R>,
) =>
  Effect.catchIf(
    answer(save, db.sql`SELECT 1`),
    (error) => reason(error) === "UniqueViolation",
    (error) =>
      Effect.flatMap(
        Effect.orElseSucceed(answer(saved(db, prefix, reply), db.sql`SELECT 1`), () => false),
        (found) => (found ? Effect.void : Effect.fail(error)),
      ),
  )
/** Store a request, such as a send. When the connection drops, try again for
 * about a second, as Cluster does for a reply. If the first try was saved and
 * only its answer was lost, the next one finds that the request's id is taken. */
export function storing<A, E extends Unsaved, R>(
  save: Effect.Effect<A, E, R>,
  stored: A,
  wake: Effect.Effect<void, E>,
) {
  return Effect.suspend(() => {
    let tried = false
    return save.pipe(
      Effect.catchIf(
        (error) => tried && reason(error) === "UniqueViolation",
        () => Effect.succeed(stored),
      ),
      Effect.tap(() => wake),
      Effect.tapError(() =>
        Effect.sync(() => {
          tried = true
        }),
      ),
      Effect.retry({
        // One try can take many seconds when the database does not answer.
        schedule: Schedule.exponential("50 millis").pipe(Schedule.upTo({ duration: "1 second", times: 4 })),
        while: (error) => reason(error) === "ConnectionError",
      }),
    )
  })
}

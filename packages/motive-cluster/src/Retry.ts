import { Cause, Context, Effect, Exit, identity } from "effect"
import { Entity } from "effect/cluster"
import { SqlError } from "effect/sql"
import { Engine } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import { MessageSize, type Target } from "@radiantops/motive-storage/internal"
import type { Answer } from "./Commit.js"
import { defect, nameOf, originOf, record, RetryNote, tooLarge, whoOf } from "./Runtime.js"

type Disposition =
  | { readonly _tag: "Terminal" }
  | { readonly _tag: "Bounded"; readonly maxAttempts: number }
  | { readonly _tag: "Unbounded" }
const terminal = { _tag: "Terminal" } as const
const bounded = { _tag: "Bounded", maxAttempts: 100 } as const
const unbounded = { _tag: "Unbounded" } as const

/** How often to try again after this failure. A server that is unreachable,
 * busy, full or read-only recovers, and somebody corrects a refused login, a
 * lost permission or a missing table. All commands wait for that, so there is
 * no limit. A command that runs too long, or fails in an unknown way, may do so
 * every time, so it has one. Refused data fails every time. */
export function disposition(error: unknown, depth = 0): Disposition {
  try {
    if (SqlError.isSqlError(error)) return database(error.reason)
    if (depth > 6 || !record(error)) return terminal
    const origin = originOf(error)
    if (origin) return combine(origin.reasons, depth + 1)
    return "cause" in error ? disposition(error.cause, depth + 1) : terminal
  } catch {
    // An application's error can throw when it is read. It is no database error.
    return terminal
  }
}
function database(reason: SqlError.SqlError["reason"]): Disposition {
  switch (reason._tag) {
    case "StatementTimeoutError":
      return bounded
    case "AuthenticationError":
    case "AuthorizationError":
    case "SqlSyntaxError":
      return unbounded
    case "ConstraintError":
    case "UniqueViolation":
      return terminal
  }
  if (reason.isRetryable) return unbounded
  const { code, errcode, message } = record(reason.cause) ? reason.cause : {}
  if (typeof errcode === "number") {
    // The low byte of an extended SQLite code is its primary result.
    switch (errcode & 0xff) {
      case 1:
        // Also used for bad values such as malformed JSON.
        return /no such|no column|syntax error/.test(String(message)) ? unbounded : bounded
      case 8: // read-only
      case 13: // full
        return unbounded
      case 18: // too large
      case 20: // type mismatch
        return terminal
      default:
        return bounded
    }
  }
  // A connection that ended between two statements has no code.
  if (typeof code !== "string") return bounded
  if (/^(53100|53300|57P..|25006|3D000|3F000)$/.test(code)) return unbounded
  return /^(22|54)/.test(code) ? terminal : bounded
}
/** A possible outage wins over a refusal in the same transaction. */
function combine(reasons: readonly Cause.Reason<unknown>[], depth = 0): Disposition {
  let result: Disposition = terminal
  for (const reason of reasons) {
    if (Cause.isInterruptReason(reason)) continue
    const next = disposition(Cause.isFailReason(reason) ? reason.error : reason.defect, depth)
    if (next._tag === "Unbounded") return next
    if (next._tag === "Bounded") result = next
  }
  return result
}
/** Count only failures with a budget. No next attempt means the failure is final. */
function retry(policy: Disposition, used: number) {
  switch (policy._tag) {
    case "Terminal":
      return
    case "Bounded":
      return used + 1 < policy.maxAttempts ? used + 1 : undefined
    case "Unbounded":
      return used
  }
}
const isStopped = (r: Cause.Reason<unknown>) =>
  Cause.isFailReason(r) && r.error instanceof Engine.RuntimeStopped

/** Whether the database refused what this error is about. An outage or a lost
 * answer says nothing about the data. */
export const saveRefused = (error: Engine.Fault) =>
  error._tag === "StorageError" &&
  (tooLarge(error) || (originOf(error) !== undefined && disposition(error)._tag !== "Unbounded"))

/** The machine was purged after this activation began, and its ID has started
 * again elsewhere. The restart takes the ID over and runs the command again. */
export const replaced = "StaleActivation"
export const isReplaced = (error: Engine.Fault) =>
  error._tag === "StorageError" && error.operation === replaced

/** An application can throw the same error for several requests. Attach the
 * report to this failure alone. Cluster keeps its Exit until it saves the reply,
 * by which time the transaction knows whether the command ran out of tries. */
function pending<E>(error: E, note: RetryNote = { at: {} }) {
  return Effect.failCause(Cause.annotate(Cause.fail(error), Context.make(RetryNote, note)))
}
function lose(error: Engine.Fault, loss: Effect.Effect<void>) {
  return pending(error, { at: {}, loss })
}
function noteOf(reason: Cause.Reason<unknown>) {
  return Context.getOrUndefined(Cause.reasonAnnotations(reason), RetryNote)
}
function waiting(reason: Cause.Reason<unknown>) {
  const note = noteOf(reason)
  return note !== undefined && !note.loss
}
/** Whether somebody else logs this failure, or the command runs again. */
export const handled = (reason: Cause.Reason<unknown>) => noteOf(reason) !== undefined
/** A runner that loses the machine never saves the reply. The next owner can
 * still apply the command, so report a loss only once the reply is saved. */
export const replied = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? Effect.forEach(exit.cause.reasons, (reason) => noteOf(reason)?.loss ?? Effect.void, { discard: true })
    : Effect.void

/** Log what is lost, in any case. `report` says whether it could tell the cause.
 * It cannot if somebody has told it already, or for an error of Motive's own.
 * Then `why` has to do. A logger that throws changes nothing. */
const always = (report: Effect.Effect<boolean>, outcome: string, at: object, ...why: unknown[]) =>
  Effect.flatMap(report, (told) =>
    told
      ? Effect.void
      : Effect.ignoreCause(Effect.annotateLogs(Effect.logError(outcome, ...why), { ...at })),
  )
type Lost = Answer["type"] | "Interrupted" | Engine.Fault
/** Log an event that is lost. An error of Motive's own, such as InstanceParked,
 * stands for itself. */
function dropped(owner: Target, raw: unknown, why: Lost) {
  const outcome = "Dropped an accepted command"
  const at = { ...whoOf(owner), event: nameOf(raw) }
  const report = typeof why === "string" ? Effect.succeed(false) : Original.report(why, outcome, at)
  // Only an event that was applied has a receipt, so this one is usually a repeat.
  const reason =
    why === "Expired"
      ? "An event with this key was applied before, and its receipt has expired"
      : Original.publicPart(why)
  return always(report, outcome, at, reason)
}
/** Only the step that checked the machine can say this. A binding can
 * throw InstanceEnded even for the same address in another store. */
export class AlreadyEnded extends Engine.InstanceEnded {}
/** An answer that a waiting caller would read as a failure. */
const untaken = ({ type }: Answer) => type === "NotStarted" || type === "Conflict" || type === "Expired"

/** Note a stored event whose step met a closed registration. It waits, and its
 * failure is saved nowhere, so log the cause once. */
export function noted(owner: Target, id: string, stopped: Set<string>, error: Engine.Fault) {
  return Effect.suspend(() => {
    if (error._tag !== "RuntimeStopped" || stopped.has(id)) return Effect.void
    stopped.add(id)
    const where = { ...whoOf(owner), closed: error.chartName }
    return Effect.asVoid(Original.report(error, Original.outcomes.closed, where, "Warn"))
  })
}

/** Run an event whose caller left as soon as it was stored. Nobody reads its
 * failure, so log an event that is lost. A machine that has ended needs none. */
export function unattended<R>(
  owner: Target,
  raw: unknown,
  afterCommit: (log: Effect.Effect<void>) => Effect.Effect<void>,
  body: Effect.Effect<Answer, Engine.Fault, R>,
) {
  return body.pipe(
    // This answer is saved with the step, which can still fail and run again.
    Effect.tap((answer) => (untaken(answer) ? afterCommit(dropped(owner, raw, answer.type)) : Effect.void)),
    Effect.catch((error) => {
      // A registration that has closed says nothing about the event.
      if (!isReplaced(error) && error._tag !== "RuntimeStopped" && disposition(error)._tag === "Terminal")
        return error instanceof AlreadyEnded ? Effect.fail(error) : lose(error, dropped(owner, raw, error))
      return pending(error, { at: { ...whoOf(owner), event: nameOf(raw) } })
    }),
    // The step can also end by interrupting itself, for example when it waits
    // for a queue that has shut down. That is final too. When the runner stops
    // the step, this does not run, and the step runs again.
    Effect.catchCauseIf(Cause.hasInterruptsOnly, (cause) =>
      lose(defect(owner, cause), dropped(owner, raw, "Interrupted")),
    ),
  )
}

/** Run an event that waited in its machine's queue. Its caller has left too. One
 * that can never be applied would park the machine again after each redrive, or
 * keep all later events waiting. Drop it by the same rules as one that did not
 * wait. `body` must undo its own writes when it fails, and `tries` counts the
 * failures that have a limit. */
export function held<R>(
  owner: Target,
  raw: unknown,
  id: string,
  tries: Map<string, number>,
  stopped: Set<string>,
  afterCommit: (log: Effect.Effect<void>) => Effect.Effect<void>,
  body: Effect.Effect<Answer, Engine.Fault, R>,
) {
  const over = () => {
    tries.delete(id)
    stopped.delete(id)
  }
  const drop = (why: Lost) => {
    over()
    return Effect.as(afterCommit(dropped(owner, raw, why)), { type: "Stale" } as const)
  }
  return body.pipe(
    Effect.flatMap((answer): Effect.Effect<Answer> => {
      if (untaken(answer)) return drop(answer.type)
      over()
      return Effect.succeed(answer)
    }),
    Effect.catch((error): Effect.Effect<Answer, Engine.Fault> => {
      if (error instanceof AlreadyEnded) return Effect.succeed({ type: "Stale" })
      // The machine cannot take any event now, so this one keeps its place.
      if (
        error._tag === "InstanceParked" ||
        error._tag === "RuntimeStopped" ||
        error._tag === "CheckpointIncompatible" ||
        (error._tag === "StorageError" && !originOf(error) && !tooLarge(error))
      )
        return Effect.andThen(
          noted(owner, id, stopped, error),
          // The worker that delivers this event would tell the cause again.
          Effect.fail(error._tag === "RuntimeStopped" ? Original.stopped(error) : error),
        )
      const used = retry(disposition(error), tries.get(id) ?? 0)
      if (used === undefined) return drop(error)
      tries.set(id, used)
      return Effect.fail(error)
    }),
    // As in `unattended`, the step can end by interrupting itself. That would
    // end the whole turn, and do so again in each later one.
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () => drop("Interrupted")),
  )
}

/** Run a command that this runner's own work waits for, such as an Activity's
 * result. The work is still owed, so after most failures it runs again later.
 * Repeating it here could hold up its machine for good. In an outage, repeating
 * the command saves running the work again. A row that is too large for this
 * server's client looks like an outage, but it stays too large. */
export function owed<A, R>(body: Effect.Effect<A, Engine.Fault, R>) {
  return Effect.catchIf(
    body,
    (error) => disposition(error)._tag === "Unbounded" && !MessageSize.unreadable(originOf(error)),
    (error) => pending(error),
  )
}

/** Save a reply. Cluster tries for about a second. After that the caller would
 * never get an answer. */
export function answer<A, E extends object, R>(
  save: Effect.Effect<A, E, R>,
  probe: Effect.Effect<unknown, SqlError.SqlError>,
) {
  return patiently(
    Effect.catch(save, (error) => pending(error)),
    identity,
    probe,
  )
}

/** A host can run entities of its own beside the machines. */
export const isMachine = (address: { readonly entityType: string }) =>
  address.entityType.startsWith("Statechart/")
const placeOf = (address: { readonly entityType: string; readonly entityId: string }) =>
  isMachine(address)
    ? { chartName: address.entityType.slice("Statechart/".length), instanceId: address.entityId }
    : { address }

/** Run a stored request again, in its place, until the database accepts it.
 * Stop when a waiting caller can read the failure. If an earlier commit did
 * succeed, saving a second reply conflicts and undoes the repeat, and Cluster
 * then finds the first reply. Restarting the entity instead would stop its
 * Activities and hold up the other machines on this runner. */
export function patiently<A, E, R>(
  run: Effect.Effect<A, E, R>,
  fast: (run: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
  probe: Effect.Effect<unknown, SqlError.SqlError>,
): Effect.Effect<A, E, R> {
  return Effect.suspend(() => {
    let failed: RetryNote["at"] | undefined
    const tries = fast(
      Effect.tapCause(run, (cause) =>
        Effect.sync(() => {
          const first = cause.reasons.find(waiting)
          if (first) failed ??= noteOf(first)?.at
        }),
      ),
    )
    // Cluster keeps the failure of an earlier try, and would store it now. A
    // defect makes it leave the request for the next entity or server.
    const stop = (cause: Cause.Cause<E>) =>
      Effect.failCause(
        failed ? Cause.combine(cause, Cause.die(new Error("Stopped before the command was saved"))) : cause,
      )
    const attempt = (count: number, limited = 0): Effect.Effect<A, E, R> =>
      Effect.catchCause(tries, (cause) => {
        if (Cause.hasInterrupts(cause)) return stop(cause)
        // The registration closed during this step. The next try only puts the event
        // in line, so this does not count, however often the database has failed.
        const unattended = cause.reasons.filter(waiting)
        const queues = unattended.some(isStopped)
        // Waiting callers read their own failures. Retry only unattended
        // failures and transaction defects that nobody has heard about.
        const policy = queues
          ? unbounded
          : combine([...unattended, ...cause.reasons.filter(Cause.isDieReason)])
        const last = failed && "event" in failed && unattended[0] ? noteOf(unattended[0]) : undefined
        // An application's error can change after 'unattended' reads it.
        if (policy._tag === "Terminal" && !last) return Effect.failCause(cause)
        // A warning can consume the report attached to a shared error. Give
        // each unattended event its own account of the database failure.
        const report = () =>
          last ? Cause.map(cause, (error) => (record(error) ? (originOf(error) ?? error) : error)) : cause
        const where = Effect.map(Effect.serviceOption(Entity.CurrentAddress), (address) => ({
          ...(address._tag === "Some" && placeOf(address.value)),
          ...failed,
        }))
        // An outage has no limit, so its tries do not count towards one.
        const used = retry(policy, limited)
        if (used === undefined) {
          // A transaction defect can leave the request for the next runner.
          const outcome = last
            ? "Gave up on a stored command after " + count + " attempts"
            : "Could not confirm a stored command after " + count + " attempts"
          const told = Effect.flatMap(where, (at) =>
            always(Original.report(report(), outcome, at), outcome, at),
          )
          if (!last) return Effect.andThen(told, Effect.failCause(cause))
          // As in `unattended`, an event is only lost once this failure is saved.
          last.loss = told
          return Effect.failCause(cause)
        }
        // About once a minute while it lasts.
        const warn =
          count % 12 === 1 && !queues
            ? Effect.flatMap(where, (at) =>
                Original.report(
                  report(),
                  "Waiting for the database to accept a stored command",
                  at,
                  "Warn",
                ),
              )
            : Effect.void
        // Nothing can interrupt a transaction while it begins. Ask the database
        // first, so that the runner can close when a connection hangs.
        const wait = Effect.andThen(Effect.sleep(Math.min(5000, 50 * 2 ** count)), Effect.ignore(probe))
        return Effect.andThen(warn, Effect.interruptible(wait)).pipe(
          Effect.matchCauseEffect({
            onFailure: () => stop(cause),
            onSuccess: () => attempt(count + 1, used),
          }),
        )
      })
    return attempt(1)
  })
}

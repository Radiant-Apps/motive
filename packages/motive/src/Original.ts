import { type Array as Arr, Cause, Effect, Logger, type Pull, Stream } from "effect"
import { Fault } from "./Errors.js"
import type { Mount, Program } from "./Compile.js"
import type { TimerArgs } from "./Deadline.js"
import { placeError, placeOf } from "./Place.js"
import type { Identity } from "./Snapshot.js"
import { isRecord } from "./Types.js"

/** Errors and incidents leave out what an application threw, because its text
 * can hold private data. This process keeps the original for its own log until
 * `report` takes it. */
const originals = new WeakMap<object, Cause.Cause<unknown>>()

/** Remember what `replacement`, a new error or Cause, stands in for. */
export function withOriginal<A extends object>(replacement: A, original: unknown): A {
  const cause =
    read(() => Cause.isCause(original)) === true ? (original as Cause.Cause<unknown>) : Cause.die(original)
  const prior = originals.get(replacement)
  // Cause.combine compares errors, which runs an application's Hash and Equal.
  originals.set(replacement, prior ? Cause.fromReasons([...reasonsOf(prior), ...reasonsOf(cause)]) : cause)
  return replacement
}
/** Its reasons alone would lose what a Cause stands in for, so then keep it whole. */
function reasonsOf(cause: Cause.Cause<unknown>): readonly Cause.Reason<unknown>[] {
  return originals.has(cause) ? [Cause.makeDieReason(cause)] : cause.reasons
}
function valueOf(reason: Cause.Reason<unknown>) {
  if (Cause.isFailReason(reason)) return reason.error
  return Cause.isDieReason(reason) ? reason.defect : undefined
}

// Reading an application's error can run its code, and can throw. Copy what a
// developer needs into plain errors of a bounded size, so no logger has to.
const unreadable = "[could not be read]"
const limits = { reasons: 10, depth: 5, text: 2_000, stack: 8_000 }
function clip(text: string, limit = limits.text) {
  return text.length > limit ? text.slice(0, limit) + "..." : text
}
export function read<A>(from: () => A): A | typeof unreadable {
  try {
    return from()
  } catch {
    return unreadable
  }
}
const textOf = (value: unknown, limit?: number) =>
  typeof value === "string" ? clip(value, limit) : undefined
/** The plain fields of a thrown object that has no message. */
function fieldsOf(value: Readonly<Record<string, unknown>>) {
  const fields: Record<string, string | number | boolean> = {}
  let count = 0
  for (const key in value) {
    if (++count > 10) break
    const field = read(() => value[key])
    if (typeof field === "string") fields[clip(key, 100)] = clip(field, 200)
    else if (typeof field === "number" || typeof field === "boolean") fields[clip(key, 100)] = field
  }
  return JSON.stringify(fields)
}
function copy(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return clip(value)
  if (!isRecord(value)) return read(() => clip(String(value)))
  const message = textOf(read(() => value.message)) ?? read(() => fieldsOf(value))
  const name = textOf(read(() => value.name)) ?? textOf(read(() => value._tag)) ?? "Error"
  const stack = textOf(
    read(() => value.stack),
    limits.stack,
  )
  const cause = read(() => value.cause)
  const error =
    cause === undefined || depth === limits.depth
      ? new Error(message)
      : new Error(message, { cause: copy(cause, depth + 1) })
  error.name = name
  error.stack = stack === undefined || stack === unreadable ? name + ": " + message : stack
  return error
}
/** The start of what the log shows for this error, to notice a different one. */
export const reasonOf = (cause: Cause.Cause<unknown>) =>
  read(() => String(copy(Cause.squash(cause))).slice(0, 1000))
/** Take each original out, so another observer of the same error does not tell
 * it again. An error of Motive's own, with no original, has nothing to add.
 * `seen` gets each value on the way, because any of them can have a place. */
function take(cause: Cause.Cause<unknown>, seen: unknown[], depth = 0): readonly Cause.Reason<unknown>[] {
  seen.push(cause)
  const original = originals.get(cause)
  originals.delete(cause)
  if (original && depth < limits.depth) return take(original, seen, depth + 1)
  return cause.reasons.slice(0, limits.reasons).flatMap((reason) => {
    if (Cause.isInterruptReason(reason)) return []
    const value = valueOf(reason)
    seen.push(value)
    if (depth === limits.depth) return [reason]
    if (Cause.isCause(value)) return take(value, seen, depth + 1)
    if (isRecord(value)) {
      const hidden = originals.get(value)
      originals.delete(value)
      if (hidden) return take(hidden, seen, depth + 1)
      if (Fault.is(value)) return []
    }
    return [reason]
  })
}
function entry(error: unknown, at: object) {
  const where: Readonly<Record<string, unknown>> = { ...at }
  const seen: unknown[] = []
  const reasons = take(Cause.isCause(error) ? error : Cause.fail(error), seen).slice(0, limits.reasons)
  if (!reasons.length) return
  const place = seen
    .map(placeOf)
    .find((found) => found?.chartName === where.chartName && found?.instanceId === where.instanceId)
  return {
    where: { ...where, ...place },
    cause: Cause.fromReasons(
      reasons.map((reason) =>
        Cause.isFailReason(reason)
          ? Cause.makeFailReason(copy(reason.error))
          : Cause.makeDieReason(copy(valueOf(reason))),
      ),
    ),
  }
}
/** Log outside the application's traces, which hold no error text. A logger
 * that throws must not change what the machine or its caller gets. */
function write(
  outcome: string,
  where: object,
  cause: Cause.Cause<unknown> = Cause.empty,
  level: "Error" | "Warn" = "Error",
) {
  return Effect.logWithLevel(level)(outcome, cause).pipe(
    Effect.annotateLogs({ ...where }),
    Effect.updateService(
      Logger.CurrentLoggers,
      (loggers) => new Set([...loggers].filter((logger) => logger !== Logger.tracerLogger)),
    ),
    Effect.catchCause((failed) => (Cause.hasInterrupts(failed) ? Effect.interrupt : Effect.void)),
  )
}
/** Log an application's own error with its stack. Call this once Motive has
 * settled what happens to the machine, so `outcome` can say so. Returns whether
 * there was anything to tell. It never fails. */
export function report(
  error: unknown,
  outcome: string,
  at: object,
  level?: "Error" | "Warn",
): Effect.Effect<boolean> {
  return Effect.suspend(() => {
    const told = read(() => entry(error, at))
    if (told === undefined) return Effect.succeed(false)
    return Effect.as(
      told === unreadable
        ? write(outcome, at, Cause.die(new Error("The error " + unreadable)), level)
        : write(outcome, told.where, told.cause, level),
      true,
    )
  })
}
export function deliveryGap(): never {
  throw new TypeError("DeliveryGap")
}
/** A codec refusal has an original error. A routing or storage failure can
 * have none, but the operator still needs to know that the work is waiting. */
export function reportMessages(at: () => object) {
  return (cause: Cause.Cause<unknown>, waiting = false) => {
    const where = at()
    if (!waiting) return report(cause, "An Activity's message was refused.", where)
    return Effect.flatMap(report(cause, outcomes.waiting, where, "Warn"), (told) =>
      told ? Effect.succeed(true) : Effect.as(write(outcomes.waiting, where, Cause.empty, "Warn"), true),
    )
  }
}
/** What a log can say of an error of Motive's own. The key of a message or of a
 * child can be private, so an error that has one gives only its name. */
export const publicPart = (error: unknown) =>
  Fault.is(error) && ("key" in error || "messageId" in error) ? error._tag : error
/** Settle a failure where application code meets Motive, before a caller sees it.
 * Interruption stays interruption. A finalizer can throw while its work stops, so
 * tell the host about that, and let only the fiber IDs through, because defects
 * and annotations can be private. An Activity can also carry sanitized defects
 * to its supervisor via `mixed`. `failed` settles causes without interruption.
 *
 * Effect skips an error handler when its own fiber has been interrupted, so an
 * ordinary `catchCause` would miss the work that a caller cancels. */
export function settled<A, E, R, E2>(
  effect: Effect.Effect<A, E, R>,
  at: object,
  failed: (cause: Cause.Cause<E>) => Effect.Effect<never, E2>,
  mixed?: (cause: Cause.Cause<E>) => Effect.Effect<never, E2>,
): Effect.Effect<A, E2, R> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.catchCause(restore(effect), (cause) => {
      const interrupts = cause.reasons.filter(Cause.isInterruptReason)
      if (!interrupts.length) return failed(cause)
      if (mixed && !Cause.hasInterruptsOnly(cause)) return mixed(cause)
      const stopped = Effect.failCause(
        Cause.fromReasons<never>(interrupts.map((r) => Cause.makeInterruptReason(r.fiberId))),
      )
      return Effect.andThen(reportUnseen(cause, "Work failed during interruption.", at), stopped)
    }),
  )
}
/** Catch an error of a stream with one of Effect's operators for effects. They pass on
 * every reason of a failure that they do not catch. `Stream.catchTag` and
 * `Stream.catchIf` pass on only the first. */
export function catchInPull<A, E, E2, R2>(
  handle: (
    pull: Pull.Pull<Arr.NonEmptyReadonlyArray<A>, E>,
  ) => Pull.Pull<Arr.NonEmptyReadonlyArray<A>, E2, void, R2>,
) {
  return <R>(stream: Stream.Stream<A, E, R>) =>
    Stream.transformPull(stream, (pull) => Effect.succeed(handle(pull)))
}
/** Log the defects of a cause that no caller gets. `report` leaves out an error of
 * Motive's own, because its caller normally has it. Here nobody else would tell. */
export function reportUnseen(cause: Cause.Cause<unknown>, outcome: string, at: object) {
  const defects = cause.reasons.filter(Cause.isDieReason)
  if (!defects.length) return Effect.void
  return Effect.flatMap(report(Cause.fromReasons(defects), outcome, at), (told) =>
    told ? Effect.void : report(new Error("Unexpected", { cause: defects[0]?.defect }), outcome, at),
  )
}
/** Tell the log why a request failed, before its caller gets an error without
 * that detail. */
export function reportRefused(error: Fault): Effect.Effect<void> {
  // A key that is too long tells its caller everything.
  if (!("instanceId" in error) || error._tag === "KeyTooLong") return Effect.void
  const { chartName, instanceId } = error
  const outcome =
    error._tag === "StorageError"
      ? "The database failed a request."
      : error._tag === "CheckpointIncompatible" && error.phase === "Reply"
        ? outcomes.unread
        : outcomes.refused
  return Effect.asVoid(report(error, outcome, { chartName, instanceId }))
}
/** Lead an operator from a machine that a child's failure parked to the child,
 * whose own entry has the error. */
export function reportChild(child: Identity, parked: object) {
  return write("The machine is parked because a child machine failed.", {
    ...parked,
    childChartName: child.chartName,
    childInstanceId: child.instanceId,
  })
}
/** Keep an error about another machine, which a remote caller does not get. */
export function reportRelated(error: Fault, at: Identity) {
  return write("The request failed because of another machine.", { ...at, error: publicPart(error) })
}
export const outcomes = {
  waiting: "An Activity is waiting to deliver a message. It will try again.",
  refused: "The request failed and its event changed nothing.",
  unread: "The change was saved, but its reply could not be read.",
  parked: "The machine is parked until its incident is resolved.",
  handled: "The state machine handled the failure.",
  ended: "The child machine ended and its parent was told.",
  closed: "A registration had closed when this failed, so the failure was not saved.",
  unseen: "The caller got only another error of the same failure.",
  late: "The work had already been stopped, so the machine did not change.",
  unreadable:
    "This release cannot read saved data that the machine needs. The machine is unchanged, and any saved work waits.",
  unmigrated: "The migration failed and the machine did not change.",
  unanswered:
    "The machine could not confirm what it did about this failure. It may be parked, or the work may run again.",
} as const
/** The state and the kind of work a mounted Activity, timer or child runs. */
export function workPlace(program: Program, mount: Mount) {
  return {
    state: program.nodes[mount.owner]!.path || program.chart.name,
    [mount.site.kind.toLowerCase()]: mount.tag,
  }
}
/** Remember which timer's binding threw while this machine decided. */
export function inTimer(who: Identity, timer: string, { address }: TimerArgs) {
  return <A, E, R>(resolve: Effect.Effect<A, E, R>) =>
    Effect.tapCause(resolve, (cause) =>
      Effect.sync(() => {
        for (const reason of cause.reasons)
          placeError(valueOf(reason), {
            chartName: who.chartName,
            instanceId: who.instanceId,
            state: address.statePath || who.chartName,
            timer,
          })
      }),
    )
}

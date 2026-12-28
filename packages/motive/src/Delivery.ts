import { Schema } from "effect"
import { ClaimPath } from "./Resource.js"
import { member, type Frame } from "./Snapshot.js"
import type { Mount } from "./Compile.js"
import * as Ev from "./Event.js"
import type { Requester } from "./ResourceProtocol.js"
import type { Stimulus } from "./Decision.js"
import { fail } from "./Types.js"

// A generation number reused on each entry is insufficient. The coordinate
// includes the microstep within a macrostep, plus ordinal within that entry.
// Saved machines add their start id, so a machine that is started again under
// the same id, or in another database, never repeats a reference.
export function ref(
  chart: string,
  instanceId: string,
  site: string,
  key: string | undefined,
  revision: number,
  microstep: number,
  ordinal: number,
  startId?: string,
) {
  const parts = ["Ref/v1", chart, instanceId, site, key ?? null, revision, microstep, ordinal]
  return JSON.stringify(startId === undefined ? parts : [...parts, startId])
}
/** A snapshot does not hold its machine's start id, so compare the rest. */
export function sameOccurrence(saved: string, expected: string) {
  const end = expected.length - 1
  return (
    saved === expected ||
    (saved.startsWith(expected.slice(0, end)) && /^,"[^"\\]+"\]$/.test(saved.slice(end)))
  )
}
/** The parts of a saved reference. */
export const Ref = Schema.fromJsonString(
  Schema.Tuple([
    Schema.Literal("Ref/v1"),
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.NullOr(Schema.String),
    Schema.Int,
    Schema.Int,
    Schema.Int,
    Schema.optionalKey(Schema.String),
  ]),
)
/** The site that a reference was made for. A migration can move kept work to
 * another site, but never changes the reference. Saved births and messages name
 * this site. With the aliases that the migration saves, this is the current site. */
export function site(
  ref: string,
  aliases: readonly { readonly ref: string; readonly destination: string }[] = [],
): string {
  const parts: typeof Ref.Type = JSON.parse(ref)
  return aliases.find((a) => a.ref === ref)?.destination ?? parts[3]
}
const Natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const occurrence = { ref: Schema.NonEmptyString, attempt: Positive }
const run = { ...occurrence, epoch: Positive }
const delivery = { ...run, delivery: Positive }
const progress = [
  Schema.TaggedStruct("Begin", delivery),
  Schema.TaggedStruct("Send", { ...delivery, n: Positive }),
  Schema.TaggedStruct("Finish", { ...delivery, through: Natural }),
] as const
export const Event = Schema.Union(progress)
export type Event = typeof Event.Type
export type Progress = Extract<Event, { _tag: "Begin" | "Send" }>
export type Finish = Extract<Event, { _tag: "Finish" }>
/** Each outward emission spends a position in the same contiguous prefix as sends. */
export const Emit = Schema.TaggedStruct("Emit", { ...delivery, through: Natural, n: Positive })
export type Emit = typeof Emit.Type

/** Old outbox rows recorded a compiled index. There is no sound mapping
 * from that index to a state in the chart installed at delivery time. */
export interface LegacyOrigin {
  readonly phase: "legacy"
  readonly originalPhase: import("./Decision.js").ActionOrigin["phase"]
  readonly microstep: number
}
export function emitOrigin(origin: object) {
  if (!("state" in origin)) return origin
  return Object.freeze({
    phase: "legacy" as const,
    originalPhase: Reflect.get(origin, "phase"),
    microstep: Reflect.get(origin, "microstep"),
  }) satisfies LegacyOrigin
}

/** Storage header only. The registered codec and transport own the payload.
 * A handler packet requires a live epoch. A committed Publish confirmation
 * belongs to its exact path even if a different runner now owns the instance. */
export const Confirmation = Schema.Struct({
  provider: Schema.NonEmptyString,
  path: ClaimPath,
  keyId: Schema.NonEmptyString,
})
export type Confirmation = typeof Confirmation.Type
export const Header = Schema.Struct({
  mountId: Schema.NonEmptyString,
  key: Schema.optionalKey(Schema.String),
  packet: Schema.Union([
    ...progress,
    Emit,
    Schema.TaggedStruct("Published", { ...occurrence, confirmation: Confirmation }),
    Schema.TaggedStruct("ChildEmit", { ...occurrence, address: Schema.NonEmptyString, n: Positive }),
    Schema.TaggedStruct("ChildOutcome", { ...occurrence, through: Natural }),
    Schema.TaggedStruct("ChildRetry", { ...occurrence, through: Natural }),
    Schema.TaggedStruct("Timer", occurrence),
    Schema.TaggedStruct("Retry", occurrence),
  ]),
})
export type Header = typeof Header.Type
/** Resolve stable identity before handing a local coordinate to the kernel.
 * The fold checks epoch, delivery, phase, sequence and publication evidence. */
export function resolve(frame: Frame, header: Header) {
  const mount = frame.program.mounts.find((m) => m.id === header.mountId)
  if (!mount) return
  const { packet } = header
  const current = member(frame, mount.index, header.key)
  if (
    !current ||
    current.ref !== packet.ref ||
    current.attempt !== packet.attempt ||
    current.status === "Settled"
  )
    return
  const kind = mount.site.kind
  switch (packet._tag) {
    case "ChildEmit":
    case "ChildOutcome":
    case "ChildRetry":
      return kind === "Child" ? current : undefined
    case "Timer":
      return kind === "Timer" ? current : undefined
    case "Retry":
      return current.status === "Retrying" ? current : undefined
    default:
      return kind === "Activity" ? current : undefined
  }
}
/** A provider can still hold the requester's pre-migration mount number.
 * Resolve it before the fold so keyed member writes use the same coordinate. */
export function resolveWake(
  frame: Frame,
  target: Requester,
  refusal?: "Closed" | "ExceedsCapacity",
): Extract<Stimulus, { _tag: "Ready" }> | undefined {
  const { key, ref, attempt } = target
  if (frame.chartName !== target.chartName || frame.instanceId !== target.instanceId) return
  let current = member(frame, target.mount, key)
  if (current?.ref !== ref) {
    for (const mount of frame.program.mounts) {
      const candidate = member(frame, mount.index, key)
      if (candidate?.ref === ref) {
        current = candidate
        break
      }
    }
  }
  if (!current || current.ref !== ref || current.attempt !== attempt || current.status !== "Waiting") return
  return {
    _tag: "Ready",
    mount: current.mount,
    ref,
    attempt,
    ...(key !== undefined && { key }),
    ...(refusal && { refusal }),
  }
}
/** The full address that a handler's event has where its work is now. */
export function resolveEvent(current: Mount, kind: "sends" | "emits", name = "") {
  const events = (current.site.kind === "Activity" && current.site.spec[kind]) || []
  const addresses = current[kind] ?? []
  const at = events.findIndex((e, i) => addresses[i] === name || Ev.declaredName(e) === name)
  if (at < 0) return fail("UnknownEvent", name)
  return { address: addresses[at]!, schema: Ev.address(events[at]!).schema }
}
export function finish(cursor: Cursor): Finish {
  const { ref, epoch, attempt, delivery, through } = cursor
  return { _tag: "Finish", ref, epoch, attempt, delivery, through }
}
export function emit(cursor: Cursor, packet: Emit, epoch = cursor.epoch): Result {
  if (packet?._tag !== "Emit" || !Number.isSafeInteger(packet.n) || packet.n < 1)
    return { outcome: "Stale" }
  // A repeated emission names its original predecessor, even when the cursor
  // has moved on. Check ownership and its number just as for a send.
  const result = advance(cursor, { ...packet, _tag: "Send" }, epoch)
  if (result.outcome !== "Stale" && packet.through !== packet.n - 1) return { outcome: "Gap" }
  return result
}
export const Cursor = Schema.Struct({
  ...run,
  delivery: Natural,
  through: Natural,
  finished: Schema.Boolean,
})
export type Cursor = typeof Cursor.Type
export function arm(ref: string, epoch: number): Cursor {
  return { ref, epoch, attempt: 1, delivery: 0, through: 0, finished: false }
}
export const Outcome = Schema.Literals(["Stale", "Gap", "Duplicate", "Handled", "Started", "Complete"])
export type Outcome = typeof Outcome.Type
export interface Result {
  readonly outcome: Outcome
  readonly cursor?: Cursor
}

export function advance(c: Cursor, event: Event, ownerEpoch = c.epoch): Result {
  const stale = { outcome: "Stale" } as const
  if (
    !Number.isSafeInteger(event.epoch) ||
    event.epoch < 1 ||
    !Number.isSafeInteger(event.delivery) ||
    event.delivery < 1
  )
    return stale
  if (c.ref !== event.ref || ownerEpoch !== event.epoch || c.attempt !== event.attempt || c.finished)
    return stale
  // A new owner cannot resume a previous handler's numbered prefix just
  // by putting its new epoch on a packet. First commit a fresh Begin.
  if (c.epoch !== ownerEpoch && event._tag !== "Begin") return stale
  if (event._tag === "Begin") {
    if (event.delivery === c.delivery) return c.epoch === ownerEpoch ? { outcome: "Duplicate" } : stale
    if (event.delivery < c.delivery) return stale
    if (event.delivery !== c.delivery + 1) return { outcome: "Gap" }
    return {
      outcome: "Started",
      cursor: { ...c, epoch: ownerEpoch, delivery: event.delivery, through: 0 },
    }
  }
  if (event.delivery !== c.delivery || c.delivery === 0) return stale
  if (event._tag === "Finish") {
    if (event.through !== c.through) return { outcome: "Gap" }
    return { outcome: "Complete", cursor: { ...c, finished: true } }
  }
  // A delivery numbers each event once, so an earlier number is a repeat.
  if (event.n <= c.through) return { outcome: "Duplicate" }
  if (event.n !== c.through + 1) return { outcome: "Gap" }
  // An event the state machine refuses still spends its place.
  return { outcome: "Handled", cursor: { ...c, through: event.n } }
}

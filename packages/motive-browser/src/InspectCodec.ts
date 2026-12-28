import { Inspection } from "@radiantops/motive/driver"
import { InspectionCodec as Stored } from "@radiantops/motive/internal"
import { DateTime, Effect, Schema } from "effect"

const head = { head: "headJson", lineage: "lineageJson" } as const
export const Head = Stored.Head.pipe(Schema.encodeKeys(head))
export const Summary = Schema.Struct(Stored.Summary)
export const Member = Stored.Member.pipe(Schema.encodeKeys({ member: "memberJson" }))
const undo = Schema.Struct({
  fields: Inspection.Differences,
  removed: Schema.Array(Schema.Struct(Stored.Slot)),
  replaced: Schema.Array(Member),
  changed: Schema.Array(Stored.Changed),
})
const step = Schema.Struct({
  ...Stored.Step,
  undo: Schema.fromJsonString(Schema.Union([undo, Schema.Tuple([])])),
  rules: Schema.optionalKey(Schema.String),
})
const stepKeys = {
  event: "eventJson",
  provenance: "provenanceJson",
  trace: "traceJson",
  undo: "undoJson",
} as const
export const Step = step.pipe(Schema.encodeKeys(stepKeys))
const duty = Schema.Struct({
  ...Stored.Duty,
  failures: Stored.Duty.failures.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  redriven: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
})
export const Duty = duty.pipe(Schema.encodeKeys({ payload: "payloadJson" }))
export const ParkEntry = Stored.ParkEntry.pipe(Schema.encodeKeys({ cause: "causeJson" }))

// Version one uses milliseconds in requests and a suffix on response times.
export const WireHead = Stored.Head.pipe(Schema.encodeKeys({ ...head, updatedAt: "updatedAtMs" }))
export const WireSummary = Summary.pipe(Schema.encodeKeys({ updatedAt: "updatedAtMs" }))
export const WireStep = step.pipe(Schema.encodeKeys({ ...stepKeys, occurredAt: "occurredAtMs" }))
export const WireDuty = duty.pipe(
  Schema.encodeKeys({ payload: "payloadJson", nextDeliverAt: "nextDeliverAtMs" }),
)
export const WireParkEntry = Stored.ParkEntry.pipe(
  Schema.encodeKeys({ cause: "causeJson", occurredAt: "occurredAtMs" }),
)
export function millis(after: Inspection.TimeCursor | undefined): readonly [number, string] | undefined {
  return after && [DateTime.toEpochMillis(after[0]), after[1]]
}
export function cursor(after: readonly [number, string] | undefined) {
  return after ? { after: [DateTime.makeUnsafe(after[0]), after[1]] as const } : {}
}

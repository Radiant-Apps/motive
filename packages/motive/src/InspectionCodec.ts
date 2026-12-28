/** Storage and version-one worker codecs. The outer envelopes differ, but
 * both stores keep JSON text and a separately encoded family key. */
import { DateTime, Schema, SchemaGetter, Struct } from "effect"
import { Incident } from "./Engine.js"
import * as Inspection from "./Inspection.js"

export const Summary = {
  ...Inspection.InstanceSummary.fields,
  updatedAt: Schema.DateTimeUtcFromMillis,
}
export const Head = Schema.Struct({
  ...Inspection.Head.fields,
  ...Summary,
  lineage: Schema.fromJsonString(Inspection.Head.fields.lineage),
  head: Schema.fromJsonString(Inspection.Head.fields.head),
})
export const Slot = {
  ...Inspection.Slot.fields,
  memberKey: Schema.fromJsonString(Schema.String),
}
export const Member = Schema.Struct({
  ...Slot,
  member: Schema.fromJsonString(Inspection.Member.fields.member),
})
export const Changed = Schema.Struct({ ...Slot, fields: Inspection.Differences })
const step = Struct.omit(Inspection.Step.fields, ["chartName", "instanceId"])
export const Step = {
  ...step,
  occurredAt: Schema.DateTimeUtcFromMillis,
  event: Schema.fromJsonString(step.event),
  provenance: Schema.fromJsonString(step.provenance),
  trace: Schema.fromJsonString(step.trace),
}
// Relative timers can add fractional milliseconds. Going through a JS Date
// would truncate them before the version-one worker encodes the deadline.
const epoch = DateTime.makeUnsafe(0)
const deadline = Schema.Finite.check(
  Schema.isBetween({ minimum: -8_640_000_000_000_000, maximum: 8_640_000_000_000_000 }),
).pipe(
  Schema.decodeTo(Schema.DateTimeUtc, {
    decode: SchemaGetter.transform((ms) => DateTime.mapEpochMillis(epoch, () => ms)),
    encode: SchemaGetter.transform(DateTime.toEpochMillis),
  }),
)
export const Duty = {
  ...Inspection.Duty.fields,
  payload: Schema.fromJsonString(Inspection.Duty.fields.payload),
  lastError: Schema.optionalKey(Schema.fromJsonString(Incident.fields.cause)),
  nextDeliverAt: Schema.OptionFromNullOr(deadline),
}
export const ParkEntry = Schema.Struct({
  ...Inspection.ParkEntry.fields,
  occurredAt: Schema.DateTimeUtcFromMillis,
  cause: Schema.fromJsonString(Schema.Json),
})

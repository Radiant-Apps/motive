/** Read-only evidence. Application fields stay encoded so a reader needs no
 * registration or services from the release that saved the machine. */
import { Schema } from "effect"
import { Incident } from "./Engine.js"
import { valid } from "./Identity.js"

export const Status = Schema.Literals([
  "running",
  "done",
  "error",
  "escalated",
  "interrupted",
  "cancelled",
  "parked",
])
export type Status = typeof Status.Type
export const Target = Schema.Struct({
  chartName: Schema.String.check(Schema.makeFilter((name) => valid(name, 139))),
  instanceId: Schema.String.check(Schema.makeFilter((id) => valid(id, 255))),
})
const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const time = Schema.DateTimeUtcFromString
export const TimeCursor = Schema.Tuple([time, Schema.String])
export type TimeCursor = typeof TimeCursor.Type

export const InstanceSummary = Schema.Struct({
  ...Target.fields,
  seq: positive,
  status: Status,
  updatedAt: time,
  incidentId: Schema.OptionFromNullOr(Schema.NonEmptyString),
})
export type InstanceSummary = typeof InstanceSummary.Type
export const Head = Schema.Struct({
  ...InstanceSummary.fields,
  epoch: positive,
  lineage: Schema.JsonObject,
  head: Schema.JsonObject,
  birthDigest: Schema.NullOr(Schema.String),
  resolving: Schema.NullOr(Schema.String),
  through: natural,
})
export type Head = typeof Head.Type

export const Slot = Schema.Struct({ mountId: Schema.NonEmptyString, memberKey: Schema.String })
export const Member = Schema.Struct({ ...Slot.fields, member: Schema.JsonObject })
export type Member = typeof Member.Type
const difference = Schema.Struct({
  path: Schema.Array(Schema.String),
  value: Schema.optionalKey(Schema.Json),
  edit: Schema.optionalKey(Schema.Tuple([natural, natural, Schema.String])),
})
// Check keys before Struct can strip an unknown operation and leave a deletion.
export const Differences = Schema.Array(
  Schema.JsonObject.check(Schema.isPropertyNames(Schema.Literals(["path", "value", "edit"]))).pipe(
    Schema.decodeTo(difference),
  ),
)
export const Undo = Schema.Struct({
  fields: Differences,
  removed: Schema.Array(Slot),
  replaced: Schema.Array(Member),
  changed: Schema.Array(Schema.Struct({ ...Slot.fields, fields: Differences })),
})
export const Provenance = Schema.TaggedUnion({
  ExternalAdmission: { admissionId: Schema.String },
  CommittedIntent: { owner: Target, seq: natural, actionIndex: natural },
})
export const Trace = Schema.Array(
  Schema.Struct({
    index: natural,
    trigger: Schema.String,
    entries: Schema.Array(natural),
    exits: Schema.Array(natural),
    winners: Schema.Array(
      Schema.Struct({
        source: natural,
        position: natural,
        branch: Schema.optionalKey(natural),
      }),
    ),
  }),
)
export const Step = Schema.Struct({
  ...Target.fields,
  seq: positive,
  occurredAt: time,
  event: Schema.JsonObject,
  provenance: Provenance,
  trace: Trace,
  // A migration participant can omit its reverse delta.
  undo: Schema.Union([Undo, Schema.Tuple([])]),
  rules: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type Step = typeof Step.Type

export const Duty = Schema.Struct({
  ...Target.fields,
  id: Schema.NonEmptyString,
  seq: natural,
  actionIndex: natural,
  // A release can inspect work introduced by a later one.
  kind: Schema.NonEmptyString,
  source: Schema.Literals(["Boot", "Step", "Held"]),
  destination: Schema.String,
  lane: Schema.NullOr(Schema.String),
  payload: Schema.Json,
  origin: Schema.optionalKey(Schema.NullOr(Provenance)),
  status: Schema.Literals(["pending", "delivering", "exhausted"]),
  failures: natural,
  redriven: Schema.Boolean,
  lastError: Schema.optionalKey(Incident.fields.cause),
  attempts: natural,
  claimEpoch: Schema.NullOr(positive),
  nextDeliverAt: Schema.OptionFromNullOr(time),
})
export type Duty = typeof Duty.Type
export const ParkEntry = Schema.Struct({
  incidentId: Schema.NonEmptyString,
  seq: natural,
  occurredAt: time,
  cause: Schema.Json,
})
export type ParkEntry = typeof ParkEntry.Type

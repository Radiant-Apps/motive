import { PrimaryKey, Schema } from "effect"
import { Evidence } from "./Evidence.js"

const target = { chartName: Schema.String, instanceId: Schema.String }
const command = { ...target, address: Schema.String, key: Schema.String }
const terminal = Schema.Literals(["done", "error", "escalated", "interrupted", "cancelled"])

// Schema.TaggedError is the schema-backed error class constructor in Effect 4.2.
export class InvalidRegistrable extends Schema.TaggedError<
  InvalidRegistrable,
  { readonly brand: unique symbol }
>()("InvalidRegistrable", {
  chartName: Schema.String,
  reason: Schema.Literals([
    "UnrecognizedChart",
    "UnrecognizedRegistration",
    "MissingBindings",
    "InvalidBindings",
    "ActivationFailed",
    "InvalidLineage",
  ]),
  law: Schema.optionalKey(Schema.String),
  evidence: Schema.optionalKey(Evidence),
}) {
  override get message(): string {
    return `${this.chartName} registration failed (${this.reason}). Check the chart, its bindings and the engine log.`
  }
}
export class ChartRegistrationConflict extends Schema.TaggedError<
  ChartRegistrationConflict,
  { readonly brand: unique symbol }
>()("ChartRegistrationConflict", { chartName: Schema.String }) {
  override get message(): string {
    return `A different chart is registered as ${this.chartName}. Give each chart a unique name.`
  }
}
export class ChartNotRegistered extends Schema.TaggedError<
  ChartNotRegistered,
  { readonly brand: unique symbol }
>()("ChartNotRegistered", { chartName: Schema.String }) {
  override get message(): string {
    return `Register ${this.chartName} with this engine before using it.`
  }
}
export class InvalidStatechartIdentity extends Schema.TaggedError<
  InvalidStatechartIdentity,
  { readonly brand: unique symbol }
>()("InvalidStatechartIdentity", { ...target }) {
  override get message(): string {
    return "Invalid chart or instance ID. Check the chart name and the instance ID format."
  }
}
export class InstanceNotStarted extends Schema.TaggedError<
  InstanceNotStarted,
  { readonly brand: unique symbol }
>()("InstanceNotStarted", { ...target }) {
  override get message(): string {
    return `This ${this.chartName} instance has not started. Call start with its input first.`
  }
}
export class InstanceEnded extends Schema.TaggedError<InstanceEnded, { readonly brand: unique symbol }>()(
  "InstanceEnded",
  { ...target, status: terminal },
) {
  override get message(): string {
    return `This ${this.chartName} instance has ended (${this.status}). Use a new ID to start another.`
  }
}
/** An engine names the parked machine and its incident. That can be a machine
 * above the one that was called. Over RPC or HTTP, `send` names the machine
 * that was called instead, with the incident of the parked one. */
export class InstanceParked extends Schema.TaggedError<InstanceParked, { readonly brand: unique symbol }>()(
  "InstanceParked",
  { ...target, incidentId: Schema.NonEmptyString },
) {
  override get message(): string {
    return `A parked instance blocked ${this.chartName}. Inspect incident ${this.incidentId} before redriving or interrupting it.`
  }
}
export class RuntimeStopped extends Schema.TaggedError<RuntimeStopped, { readonly brand: unique symbol }>()(
  "RuntimeStopped",
  { ...target },
) {
  override get message(): string {
    return `The scope in which the chart "${this.chartName}" was registered has closed, or the engine itself has. If the engine still runs, register the chart in the scope of the app. A request handler or Effect.scoped ends too early.`
  }
}
/** The machine already started with other input, so this start changed nothing. */
export class InputMismatch extends Schema.TaggedError<InputMismatch, { readonly brand: unique symbol }>()(
  "InputMismatch",
  { ...target },
) {
  override get message(): string {
    return `${this.chartName} ${JSON.stringify(this.instanceId)} already started with other input.`
  }
}
/** The input to `start` does not match the chart's schema. `field` follows the
 * same rules as in `MalformedEvent`. */
export class MalformedInput extends Schema.TaggedError<MalformedInput, { readonly brand: unique symbol }>()(
  "MalformedInput",
  { ...target, field: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    const reason = this.field === undefined ? "input" : "input field " + JSON.stringify(this.field)
    return `${this.chartName} ${JSON.stringify(this.instanceId)} cannot start: its ${reason} is not valid.`
  }
}
export class EventTagMustBelongToChartAlphabet extends Schema.TaggedError<
  EventTagMustBelongToChartAlphabet,
  { readonly brand: unique symbol }
>()("EventTagMustBelongToChartAlphabet", { ...target, address: Schema.String }) {
  override get message(): string {
    return `${this.chartName} does not accept this event. Check its qualified tag and the chart’s accepts list.`
  }
}
/** The event does not match its schema. When known, `address` names the event.
 * `field` gives the part of the first failing path that the schema identifies,
 * such as `lines.0.quantity`. It can be absent. Declared field names are
 * public. The path omits refused values and dynamic record keys. */
export class MalformedEvent extends Schema.TaggedError<MalformedEvent, { readonly brand: unique symbol }>()(
  "MalformedEvent",
  { ...target, address: Schema.optionalKey(Schema.String), field: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    const event = this.address ?? "an event"
    const refused = `${this.chartName} ${JSON.stringify(this.instanceId)} cannot take ${event}: `
    if (this.field === PrimaryKey.symbol)
      return (
        refused +
        "its key does not match. Either `messageId` is not its `PrimaryKey`, " +
        "or two releases of the app make the key in different ways."
      )
    const reason = this.field === undefined ? "it" : "its field " + JSON.stringify(this.field)
    return `${refused}${reason} is not valid.`
  }
}
/** A database limits the size of what it can index, and every engine has the
 * same limits. `site` names the family, the event or the Resource. The key
 * itself can be private, so it is left out. */
export class KeyTooLong extends Schema.TaggedError<KeyTooLong, { readonly brand: unique symbol }>()(
  "KeyTooLong",
  {
    ...target,
    kind: Schema.Literals([
      "FamilyKey",
      "MessageId",
      "ResourceKey",
      "RequestId",
      "MigrationId",
      "MigrationEpoch",
    ]),
    site: Schema.optionalKey(Schema.String),
    bytes: Schema.Int,
    limit: Schema.Int,
  },
) {
  override get message(): string {
    const site = this.site === undefined ? "" : " " + JSON.stringify(this.site)
    const key = {
      FamilyKey: `A key of the family${site}`,
      MessageId: `The message ID of the event${site}`,
      ResourceKey: `A key of the Resource${site}`,
      RequestId: "The request ID",
      MigrationId: "The migration ID",
      MigrationEpoch: "The migration epoch",
    }[this.kind]
    return `${key} is too long: ${this.bytes} bytes as JSON, and the limit is ${this.limit}.`
  }
}
export class StepDefect extends Schema.TaggedError<StepDefect, { readonly brand: unique symbol }>()(
  "StepDefect",
  {
    ...target,
    phase: Schema.Literals(["Decision", "Export"]),
    law: Schema.optionalKey(Schema.String),
    evidence: Evidence,
  },
) {
  override get message(): string {
    const law = this.law ? " (" + this.law + ")" : ""
    return this.phase === "Decision"
      ? `${this.chartName} failed while deciding a step${law}. Check the engine log for the failing rule.`
      : `${this.chartName} failed while exporting a step${law}. Check the codecs and the committed state before retrying.`
  }
}
export class ChildArmingDefect extends Schema.TaggedError<
  ChildArmingDefect,
  { readonly brand: unique symbol }
>()("ChildArmingDefect", {
  ...target,
  site: Schema.String,
  key: Schema.optionalKey(Schema.String),
  evidence: Evidence,
}) {
  override get message(): string {
    return `Could not start child ${this.site} in ${this.chartName}. Check the child input and its schema.`
  }
}
export class ResourceRequirementsNotClosed extends Schema.TaggedError<
  ResourceRequirementsNotClosed,
  { readonly brand: unique symbol }
>()("ResourceRequirementsNotClosed", {
  ...target,
  requirements: Schema.Array(
    Schema.Struct({
      resource: Schema.String,
      direction: Schema.Literals(["Input", "Output"]),
      path: Schema.String,
      slot: Schema.optionalKey(Schema.String),
      reason: Schema.Literals(["Unresolved", "Ambiguous"]),
      candidatePaths: Schema.Array(Schema.String),
    }),
  ),
}) {
  override get message(): string {
    const first = this.requirements[0]
    const need = first
      ? `${first.reason} ${first.resource}.${first.direction} at ${first.path || this.chartName}`
      : "Open Resource requirements"
    return `${need}. Bind exactly one provider for each requirement before starting ${this.chartName}.`
  }
}
export class ResourceProviderUnavailable extends Schema.TaggedError<
  ResourceProviderUnavailable,
  { readonly brand: unique symbol }
>()("ResourceProviderUnavailable", { ...target, provider: Schema.String }) {
  override get message(): string {
    return `A Resource provider for ${this.chartName} is unavailable. Check that its owner is running and the provider is active.`
  }
}
export class ReceiptExpired extends Schema.TaggedError<ReceiptExpired, { readonly brand: unique symbol }>()(
  "ReceiptExpired",
  { ...command },
) {
  override get message(): string {
    return `The ${this.chartName} receipt expired. Check the outcome before sending another command.`
  }
}
export class Conflict extends Schema.TaggedError<Conflict, { readonly brand: unique symbol }>()(
  "Conflict",
  { ...command },
) {
  override get message(): string {
    return `This ${this.chartName} command key was used with different content. Retry with the original content or use a new key for a new command.`
  }
}
export class ChangesHistoryGap extends Schema.TaggedError<
  ChangesHistoryGap,
  { readonly brand: unique symbol }
>()("ChangesHistoryGap", { ...target, expected: Schema.Int, observed: Schema.Int }) {
  override get message(): string {
    return `${this.chartName} expected step ${this.expected} but observed ${this.observed}. Read a fresh snapshot and resubscribe.`
  }
}
export class ParkIncidentConflict extends Schema.TaggedError<
  ParkIncidentConflict,
  { readonly brand: unique symbol }
>()("ParkIncidentConflict", {
  ...target,
  expected: Schema.String,
  current: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return `The parked incident for ${this.chartName} changed. Check the current incident before acting again.`
  }
}
export class ChildClientTargetMustExist extends Schema.TaggedError<
  ChildClientTargetMustExist,
  { readonly brand: unique symbol }
>()("ChildClientTargetMustExist", { ...target, site: Schema.String }) {
  override get message(): string {
    return `No current child at ${this.site} in ${this.chartName}. Check the latest parent snapshot.`
  }
}
export class EndedBeforePresence extends Schema.TaggedError<
  EndedBeforePresence,
  { readonly brand: unique symbol }
>()("EndedBeforePresence", { ...target }) {
  override get message(): string {
    return `${this.chartName} ended before the requested state became present. Inspect the terminal snapshot.`
  }
}
export class PositionMismatch extends Schema.TaggedError<
  PositionMismatch,
  { readonly brand: unique symbol }
>()("PositionMismatch", { ...target, floor: Schema.optionalKey(Schema.Int) }) {
  override get message(): string {
    const floor = this.floor === undefined ? "" : " at step " + this.floor
    return `${this.chartName} cannot satisfy the requested position${floor}. Use a receipt from the same instance.`
  }
}
export class UnknownView extends Schema.TaggedError<UnknownView, { readonly brand: unique symbol }>()(
  "UnknownView",
  { ...target, view: Schema.String },
) {
  override get message(): string {
    return `Unknown view on ${this.chartName}. Check which views this surface exposes.`
  }
}
/** Only the refusal encoded by the declared public error schema may cross this boundary. */
export class ViewRefused extends Schema.TaggedError<ViewRefused, { readonly brand: unique symbol }>()(
  "ViewRefused",
  {
    ...target,
    view: Schema.String,
    reason: Schema.Json,
  },
) {
  override get message(): string {
    return `The ${this.chartName} view refused the request. Handle the declared refusal reason.`
  }
}
export class InvalidView extends Schema.TaggedError<InvalidView, { readonly brand: unique symbol }>()(
  "InvalidView",
  { ...target, view: Schema.String, evidence: Evidence },
) {
  override get message(): string {
    return `Could not read the ${this.chartName} view. Check the selection and its codecs.`
  }
}
export class RequestCapacityExceeded extends Schema.TaggedError<
  RequestCapacityExceeded,
  { readonly brand: unique symbol }
>()("RequestCapacityExceeded", {
  ...target,
  capacity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}) {
  override get message(): string {
    return `${this.chartName} reached its request capacity (${this.capacity}). Retry with backoff.`
  }
}
export class RequestRoutingUnavailable extends Schema.TaggedError<
  RequestRoutingUnavailable,
  { readonly brand: unique symbol }
>()("RequestRoutingUnavailable", { ...target, operation: Schema.NonEmptyString }) {
  override get message(): string {
    return `Cannot route the request for ${this.chartName}. Check runner availability.`
  }
}
export class StorageError extends Schema.TaggedError<StorageError, { readonly brand: unique symbol }>()(
  "StorageError",
  {
    ...target,
    operation: Schema.NonEmptyString,
    phase: Schema.Literals(["BeforeCommit", "AfterCommit", "Read", "Unknown"]),
    evidence: Evidence,
  },
) {
  override get message(): string {
    const guidance = {
      Read: "Check storage availability and the saved data.",
      BeforeCommit: "This attempt did not commit. Check the storage log.",
      AfterCommit:
        this.operation === "ReplyUnavailable"
          ? "The outcome is unknown. Retry a keyed send only within the receipt window, with the original key and encoded content."
          : "The change was saved. Recover the receipt before acting again.",
      Unknown: "The outcome is unknown. Inspect the saved state before retrying.",
    }[this.phase]
    return `${this.chartName} storage failure (${this.phase}). ${guidance}`
  }
}
/** This release of the chart cannot use what is saved for a machine, or a message
 * for it. The `phase` tells what became of the request:
 *
 * - `BeforeCommit` and `Read`: its change was not saved. If it repeats an earlier
 *   request, that one can still have been saved.
 * - `Reply`: its change was saved, and only the result could not be read. That is
 *   normal while servers with different releases run the same machines. Repeat a
 *   `send` only with its key. */
export class CheckpointIncompatible extends Schema.TaggedError<
  CheckpointIncompatible,
  { readonly brand: unique symbol }
>()("CheckpointIncompatible", {
  ...target,
  seq: Schema.Int,
  artifact: Schema.NonEmptyString,
  phase: Schema.Literals(["BeforeCommit", "Reply", "Read"]),
  evidence: Evidence,
}) {
  override get message(): string {
    // Older senders can put a full diagnostic in artifact.
    const artifact =
      /^(Head|History|HistoryBeforeMigration|Manifest|ManifestMismatch|Plan|Snapshot|Duty|Event|Reply|Step|Ack)$/i.test(
        this.artifact,
      )
        ? this.artifact
        : "saved data"
    const outcome =
      this.phase === "Reply"
        ? "The change was saved. Retry a send only with its original key."
        : "Use a compatible release or migrate the saved data."
    return `${this.chartName} cannot read ${artifact} at step ${this.seq} (${this.phase}). ${outcome}`
  }
}
export class GenerationOutcomeUnknown extends Schema.TaggedError<
  GenerationOutcomeUnknown,
  { readonly brand: unique symbol }
>()("GenerationOutcomeUnknown", {
  ...target,
  operation: Schema.Literals(["Start", "Send", "Interrupt", "Redrive", "RedriveOutbox", "InterruptParked"]),
  generation: Schema.NonEmptyString,
  messageId: Schema.optionalKey(Schema.String),
}) {
  override get message() {
    return `${this.operation} outcome is unknown after client generation ${this.generation} was lost; inspect current state before acting again.`
  }
}
export class GenerationProtocolFailure extends Schema.TaggedError<
  GenerationProtocolFailure,
  { readonly brand: unique symbol }
>()("GenerationProtocolFailure", {
  generation: Schema.optionalKey(Schema.NonEmptyString),
  reason: Schema.NonEmptyString,
  evidence: Schema.optionalKey(Evidence),
}) {
  override get message(): string {
    return this.generation
      ? `Worker generation ${this.generation} failed a protocol check. Check client and worker versions.`
      : "The worker failed a protocol check. Check client and worker versions."
  }
}
export class GenerationDisconnected extends Schema.TaggedError<
  GenerationDisconnected,
  { readonly brand: unique symbol }
>()("GenerationDisconnected", {
  generation: Schema.NonEmptyString,
  reason: Schema.optionalKey(Schema.NonEmptyString),
}) {
  override get message(): string {
    return `Worker generation ${this.generation} disconnected. Reconnect and inspect the latest state.`
  }
}

const all = Schema.Union([
  InvalidRegistrable,
  ChartRegistrationConflict,
  ChartNotRegistered,
  InvalidStatechartIdentity,
  InstanceNotStarted,
  InstanceEnded,
  InstanceParked,
  RuntimeStopped,
  InputMismatch,
  MalformedInput,
  EventTagMustBelongToChartAlphabet,
  MalformedEvent,
  KeyTooLong,
  StepDefect,
  ChildArmingDefect,
  ResourceRequirementsNotClosed,
  ResourceProviderUnavailable,
  ReceiptExpired,
  Conflict,
  ChangesHistoryGap,
  ParkIncidentConflict,
  ChildClientTargetMustExist,
  EndedBeforePresence,
  PositionMismatch,
  UnknownView,
  InvalidView,
  ViewRefused,
  RequestCapacityExceeded,
  RequestRoutingUnavailable,
  StorageError,
  CheckpointIncompatible,
  GenerationOutcomeUnknown,
  GenerationProtocolFailure,
  GenerationDisconnected,
])
const matches = Schema.is(all)
/** An application's error can throw when it is read. It is not one of these. */
function isFault(value: unknown): value is typeof all.Type {
  try {
    return matches(value)
  } catch {
    return false
  }
}
export const Fault = Object.assign(all, { is: isFault })
export type Fault = typeof all.Type
export type FaultTag = Fault["_tag"]

const declaration = [
  InvalidRegistrable,
  ChartRegistrationConflict,
  StorageError,
  RequestRoutingUnavailable,
  GenerationProtocolFailure,
] as const
const transport = [
  RequestCapacityExceeded,
  RequestRoutingUnavailable,
  StorageError,
  CheckpointIncompatible,
  RuntimeStopped,
  GenerationProtocolFailure,
  GenerationDisconnected,
] as const
const read = [...transport, ChartNotRegistered, InvalidStatechartIdentity, StepDefect] as const
const decision = [
  ...read,
  InvalidRegistrable,
  InstanceParked,
  ChildArmingDefect,
  ResourceProviderUnavailable,
  KeyTooLong,
] as const

export const DeclareError = Schema.Union([...declaration])
export type DeclareError = typeof DeclareError.Type
export const RegisterError = Schema.Union([...declaration, RequestCapacityExceeded, CheckpointIncompatible])
export type RegisterError = typeof RegisterError.Type
export const StartError = Schema.Union([
  ...decision,
  InputMismatch,
  MalformedInput,
  ResourceRequirementsNotClosed,
  GenerationOutcomeUnknown,
])
export type StartError = typeof StartError.Type
export const SendError = Schema.Union([
  ...decision,
  ResourceRequirementsNotClosed,
  InstanceEnded,
  InstanceNotStarted,
  ReceiptExpired,
  Conflict,
  MalformedEvent,
  EventTagMustBelongToChartAlphabet,
  GenerationOutcomeUnknown,
])
export type SendError = typeof SendError.Type
export const InterruptError = Schema.Union([...decision, GenerationOutcomeUnknown])
export type InterruptError = typeof InterruptError.Type
export const SnapshotError = Schema.Union([
  ...read,
  InstanceNotStarted,
  InstanceParked,
  InstanceEnded,
  InvalidRegistrable,
  ChildArmingDefect,
  ResourceRequirementsNotClosed,
])
export type SnapshotError = typeof SnapshotError.Type
export const ChangesError = Schema.Union([...read, InstanceNotStarted, InstanceParked, ChangesHistoryGap])
export type ChangesError = typeof ChangesError.Type
export const ViewError = Schema.Union([
  ...read,
  InstanceNotStarted,
  InstanceParked,
  ChangesHistoryGap,
  UnknownView,
  InvalidView,
  ViewRefused,
  PositionMismatch,
])
export type ViewError = typeof ViewError.Type
export type ViewClientError = Exclude<ViewError, ViewRefused>
export const TimelineError = Schema.Union([...read])
export type TimelineError = typeof TimelineError.Type
export const InspectError = Schema.Union([...transport, InvalidStatechartIdentity, ChartNotRegistered])
export type InspectError = typeof InspectError.Type
export const ResolveError = Schema.Union([...decision, ParkIncidentConflict, GenerationOutcomeUnknown])
export type ResolveError = typeof ResolveError.Type

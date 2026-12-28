import { Context, Schema } from "effect"
import { Context as IncidentContext } from "./Incident.js"
import { Evidence } from "./Evidence.js"
export type { AccessCheck } from "./Access.js"
export { Evidence } from "./Evidence.js"
import type { Effect, Stream } from "effect"
import type { Chart } from "./Declaration.js"
import type { Frame, Identity } from "./Snapshot.js"
import type { Decision, StepMeta, Microstep } from "./Decision.js"
import type { Provider } from "./ResourceProtocol.js"
import type { Coordinate, Wire } from "./View.js"

import type * as Errors from "./Errors.js"
export * from "./Errors.js"

export const StartInput = Schema.TaggedStruct("Input", { input: Schema.Unknown })
export type StartInput = typeof StartInput.Type
export const EventPrimaryKeyTypeId: unique symbol = Symbol.for("@radiantops/motive/EventPrimaryKey")
export type StartAck = { readonly outcome: "Started" | "AlreadyStarted"; readonly position: Position }
export type Position = Coordinate<string, string>
/** Only successful keyed commands retain evidence. A replay needs no native frame. */
export const CommandReceipt = Schema.Struct({
  outcome: Schema.Literal("Handled"),
  position: Schema.Struct({
    chart: Schema.NonEmptyString,
    instance: Schema.NonEmptyString,
    seq: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  address: Schema.NonEmptyString,
  key: Schema.String,
  contentDigest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  expiresAt: Schema.optionalKey(Schema.Finite),
})
export type CommandReceipt = typeof CommandReceipt.Type
export type SendAck = StepAck | CommandReceipt
export type StepAck =
  | {
      readonly outcome: "Handled"
      readonly position: Position
      readonly meta: StepMeta
      readonly result: Decision
    }
  | { readonly outcome: "Refused" | "NotStarted" }
export interface Cursor {
  readonly seq: number
}
export interface Change {
  readonly cursor: Cursor
  readonly snapshot: Frame
}
export interface PageOptions {
  readonly fromSeq?: number
  readonly limit?: number
}
/** A saved step. If you write a driver, its rows must follow the notes on
 * `event` and `snapshot`, because Motive's inspector relies on them. */
export interface Row {
  readonly seq: number
  readonly occurredAt: number
  /** What the step handled, with its name in `_tag`.
   *
   * - An event that somebody sent has all the fields it was sent with. The name of
   *   a command is its whole address, such as `Hall/Timer`. An event that an
   *   Activity sent can have the last part alone.
   * - An event of the engine, such as `Timer`, has only `_tag`, or `_tag` and
   *   all the fields of a `Delivery.Header`.
   * - A migration has `_tag: "Migrate"`, `migrationId` and `epoch`, which are
   *   strings, and `sourceSeq`, the `seq` of the step before it.
   *
   * A chart can have an event of its own that is called `Timer`. Without a trace,
   * only the fields can show that the engine did not send it. They never prove
   * that it did. So put what you want to add beside `event`, not inside it. */
  readonly event: unknown
  readonly provenance: Provenance
  /** Each piece of work has the `ref` that its deliveries have, and no two
   * pieces have the same one. */
  readonly snapshot: Readonly<Record<string, unknown>> & { readonly seq: number }
  readonly trace: readonly Microstep[]
  /** The digest of the rules that the trace refers to. Null if the step was
   * saved without one. A reader then cannot say which rules ran, or which work
   * a number in the trace means. The names in the snapshot still hold. */
  readonly rules?: string | null
}
export interface Timeline {
  readonly entries: readonly Row[]
  readonly next?: number
}
export type Provenance =
  | { readonly _tag: "ExternalAdmission"; readonly admissionId: string }
  | {
      readonly _tag: "CommittedIntent"
      readonly owner: Identity
      readonly seq: number
      readonly actionIndex: number
    }
export interface SendOptions {
  readonly discard?: false
  /** The key of this event. While the machine keeps the receipt, it applies an
   * event of this name only once for each key, so you can repeat the send. If the
   * content differs, the send fails with `Conflict`. An event with a `PrimaryKey`
   * has that as its key. You can leave this out then, but not give another key. */
  readonly messageId?: string
}
export interface DiscardSendOptions {
  /** Return once the engine has taken the event: stored on a durable engine, in
   * line in memory. The machine applies it in its turn. In memory and in the
   * browser, that is after the events that were taken before it. On Cluster it
   * normally is too, but this is not guaranteed. The sender hears only what is
   * known by then. While this machine or one above it waits for an operator, the
   * send fails with `InstanceParked`. During a redrive the event is taken. If the
   * machine parks later, it applies the event once it is redriven. If the event's
   * rule throws, the memory engine parks the machine, or ends it if it is a child.
   * A durable engine drops the event with an entry in the log. Nothing limits how
   * many events wait. */
  readonly discard: true
  /** The key of this event, as in `SendOptions`. If the content differs, the
   * machine does not apply the event, but the send can still succeed. */
  readonly messageId?: string
}
export interface RegistrationOptions {
  readonly redelivery?: {
    /** Total failed outbound deliveries before operator intervention. Defaults to ten. */
    readonly maxAttempts?: number
    /** Milliseconds to wait, starting at index zero. */
    readonly schedule?: (index: number) => number
  }
  readonly lineage?: typeof import("./Migration.js").Lineage.Encoded
  readonly slots?: Readonly<Record<string, unknown>>
  readonly access?: readonly unknown[]
}
export type Registration = import("./Runtime.js").Registration
export const ViewId = Schema.Struct({ chart: Schema.NonEmptyString, view: Schema.NonEmptyString })
export type ViewId = typeof ViewId.Type
/** A checked local projector. A transport looks up a registered ViewId and
 * supplies its own projector. Never interpret a projection supplied on the wire. */
export type Projector = import("./View.js").Descriptor
export interface ViewResult {
  readonly position: Position
  readonly value: Wire<unknown>
}
export interface Ledger {
  /** The provider book may change without an owner macrostep. */
  readonly revision: number
  readonly snapshot: Frame
  readonly providers: readonly Provider[]
}
const owner = Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })
// The runner records only its own size refusal, never an author's message.
// Read any name, so that this release can list an incident from a later one.
const incidentCause = Schema.Array(
  Schema.Struct({
    ...Evidence.value.fields,
    operation: Schema.optionalKey(Schema.NonEmptyString),
  }),
)
export const Duty = Schema.Struct({
  id: Schema.NonEmptyString,
  kind: Schema.NonEmptyString,
  source: Schema.Literals(["Boot", "Step", "Held"]),
  owner,
  seq: Schema.Int,
  actionIndex: Schema.Int,
  destination: Schema.String,
  state: Schema.Literals(["Deferred", "Running", "Failed"]),
  attempts: Schema.Int,
  failure: Schema.optionalKey(incidentCause),
})
export type Duty = typeof Duty.Type
export const Incident = Schema.Struct({
  ...IncidentContext.fields,
  target: owner,
  incidentId: Schema.NonEmptyString,
  seq: Schema.Int,
  cause: incidentCause,
  duties: Schema.Array(Duty),
  occurredAt: Schema.Finite,
})
export type Incident = typeof Incident.Type
export const ParkRequest = Schema.Struct({
  target: owner,
  expectedIncidentId: Schema.NonEmptyString,
  requestId: Schema.optionalKey(Schema.NonEmptyString),
  dutyId: Schema.optionalKey(Schema.NonEmptyString),
})
export type ParkRequest = typeof ParkRequest.Type
/** What has become of a request to `redriveParked` or `interruptParked`.
 *
 * `Interrupted` means that the machine has ended. It does not say that the work the
 * machine still owes, such as a notification or a `releaseGrant`, has succeeded. If
 * that work fails again, its own delivery budget applies. An empty
 * `listParked` right after the answer does not mean that it has succeeded, because
 * it can still be running. */
export const Disposition = Schema.Struct({
  requestId: Schema.NonEmptyString,
  incidentId: Schema.NonEmptyString,
  target: owner,
  outcome: Schema.Literals(["Queued", "ReplayCommitted", "Interrupted", "StillParked", "Superseded"]),
  pending: Schema.Array(Schema.String),
  seq: Schema.Int,
})
export type Disposition = typeof Disposition.Type
type Call<A, E extends Errors.Fault> = Effect.Effect<A, E>
/** Encoded command ingress, native snapshots, projected wire reads. This is the
 * only driver surface required by the chart, local client and view adapter. */
export interface Driver {
  readonly declare: (chart: Chart) => Call<void, Errors.DeclareError>
  /** Only the local descriptor produced by chart.registration can install
   * executable bindings. Persist its manifest separately from its services. */
  readonly register: (registration: Registration) => Call<void, Errors.RegisterError>
  readonly start: (
    chartName: string,
    instanceId: string,
    input?: StartInput,
  ) => Call<StartAck, Errors.StartError>
  readonly send: {
    (
      chartName: string,
      instanceId: string,
      event: unknown,
      options: DiscardSendOptions,
    ): Call<void, Errors.SendError>
    (
      chartName: string,
      instanceId: string,
      event: unknown,
      options?: SendOptions,
    ): Call<SendAck, Errors.SendError>
  }
  readonly snapshot: (chartName: string, instanceId: string) => Call<Frame, Errors.SnapshotError>
  /** Current first, or resume strictly after the cursor. Pruned and future
   * cursors require a fresh read. Ends after the terminal frame. */
  readonly changes: (
    chartName: string,
    instanceId: string,
    options?: { readonly after?: Cursor },
  ) => Stream.Stream<Change, Errors.ChangesError>
  /** Return current state at or beyond an inclusive causal floor. A wrong
   * target or an unreachable floor at termination fails with PositionMismatch. */
  readonly readView: (
    surface: Projector,
    instanceId: string,
    view: string,
    options?: { readonly after?: Position },
  ) => Call<ViewResult, Errors.ViewError>
  /** Same floor and terminal rule as readView. Every subscription starts at
   * current state and skips equal encoded values. It never replays old data. */
  readonly observeView: (
    surface: Projector,
    instanceId: string,
    view: string,
    options?: { readonly after?: Position },
  ) => Stream.Stream<ViewResult, Errors.ViewError>
  readonly resourceLedger: (chartName: string, instanceId: string) => Call<Ledger, Errors.SnapshotError>
  readonly observeLedger: (
    chartName: string,
    instanceId: string,
  ) => Stream.Stream<Ledger, Errors.SnapshotError>
  readonly awaitTerminal: (chartName: string, instanceId: string) => Call<Frame, Errors.ChangesError>
  readonly timeline: (
    chartName: string,
    instanceId: string,
    options?: PageOptions,
  ) => Call<Timeline, Errors.TimelineError>
  readonly interrupt: (chartName: string, instanceId: string) => Call<Frame, Errors.InterruptError>
}
export interface Ops {
  /** Nudge pending outbound work. Named rows must all belong to the target.
   * Only an explicit selection can reopen an exhausted row. */
  readonly redriveOutbox: (
    chartName: string,
    instanceId: string,
    rowIds?: readonly string[],
  ) => Call<void, Errors.ResolveError>
  readonly listParked: (chartName: string) => Call<readonly Incident[], Errors.InspectError>
  readonly redriveParked: (request: ParkRequest) => Call<Disposition, Errors.ResolveError>
  readonly interruptParked: (request: ParkRequest) => Call<Disposition, Errors.ResolveError>
  readonly disposition: (
    target: Identity,
    requestId: string,
  ) => Call<Disposition | undefined, Errors.InspectError>
  readonly incident: (
    target: Identity,
    incidentId: string,
  ) => Call<Incident | undefined, Errors.InspectError>
}
export class StatechartEngine extends Context.Service<StatechartEngine, Driver>()(
  "@radiantops/motive/Engine",
) {}
export class StatechartOps extends Context.Service<StatechartOps, Ops>()("@radiantops/motive/Ops") {}
export class CurrentInstance extends Context.Service<CurrentInstance, Identity>()(
  "@radiantops/motive/CurrentInstance",
) {}
export class CurrentAttempt extends Context.Service<CurrentAttempt, number>()(
  "@radiantops/motive/CurrentAttempt",
) {}

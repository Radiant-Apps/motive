import { Context, type Effect, type Option, Schema } from "effect"
import { Engine, type Inspection } from "@radiantops/motive/driver"

export interface Target {
  readonly chartName: string
  readonly instanceId: string
}

export interface Grant extends Target {
  readonly epoch: number
}

export type Durability = "strict" | "relaxed"

export class IndexedDbStoreAccessError extends Schema.TaggedError<
  IndexedDbStoreAccessError,
  { readonly brand: unique symbol }
>()("IndexedDbStoreAccessError", {
  database: Schema.NonEmptyString,
  namespace: Schema.NonEmptyString,
  operation: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
  evidence: Schema.optionalKey(Engine.Evidence),
}) {
  override get message() {
    return this.database + ": " + this.reason
  }
}

export class IndexedDbStoreShapeError extends Schema.TaggedError<
  IndexedDbStoreShapeError,
  { readonly brand: unique symbol }
>()("IndexedDbStoreShapeError", {
  database: Schema.NonEmptyString,
  namespace: Schema.NonEmptyString,
  store: Schema.optionalKey(Schema.String),
  index: Schema.optionalKey(Schema.String),
  reason: Schema.NonEmptyString,
}) {}

export interface HeadRow {
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly epoch: number
  /** Random, and set once, when the machine's first row is written. */
  readonly startId: string
  readonly status: string
  readonly lineageJson: string
  readonly headJson: string
  readonly updatedAt: number
  readonly birthDigest: string | null
  readonly incidentId: string | null
  readonly resolving: string | null
  readonly through: number
}

export interface MemberRow {
  readonly chartName: string
  readonly instanceId: string
  readonly mountId: string
  readonly memberKey: string
  readonly memberJson: string
}

export interface MemberPut {
  readonly mountId: string
  readonly memberKey: string
  readonly memberJson: string
}

export interface MemberRemoval {
  readonly mountId: string
  readonly memberKey: string
}

export interface StepRow {
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly occurredAt: number
  readonly eventJson: string
  readonly provenanceJson: string
  readonly traceJson: string
  readonly undoJson: string
  /** The digest of the chart's rules. A reader treats a missing one as unknown. */
  readonly rules?: string
}

export interface ReceiptRow {
  readonly chartName: string
  readonly instanceId: string
  readonly address: string
  readonly key: string
  readonly contentDigest: string | null
  readonly positionSeq: number | null
  readonly expiresAt: number | null
}

export interface BirthRow {
  readonly chartName: string
  readonly instanceId: string
  readonly parentChartName: string
  readonly parentInstanceId: string
  readonly siteId: string
  readonly memberKey: string | null
  readonly generation: string
  readonly attempt: number
  /** The step of the parent that started this attempt. */
  readonly parentSeq: number
  readonly inputJson: string
  readonly ancestryJson: string
  readonly delegationsJson: string
  readonly createdAt: number
}

export interface OwnershipRow {
  readonly chartName: string
  readonly instanceId: string
  readonly parentChartName: string
  readonly parentInstanceId: string
  readonly open: boolean
}

export type DutyStatus = "pending" | "delivering" | "failed" | "deferred" | "exhausted"

export interface DutyRow {
  readonly id: string
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly actionIndex: number
  readonly kind: string
  readonly source: "Boot" | "Step" | "Held"
  readonly destination: string
  readonly lane: string | null
  readonly payloadJson: string
  readonly failures?: number
  readonly confirmedPublication?: boolean
  readonly redriven?: boolean
  readonly lastError?: string
  readonly status: DutyStatus
  readonly attempts: number
  readonly claimEpoch: number | null
  /** Zero for work that is due at once. */
  readonly nextDeliverAt: number
}

export type DutyEnqueue = Omit<DutyRow, "status" | "attempts" | "claimEpoch">

export interface ProviderLedgerRow {
  readonly providerId: string
  readonly chartName: string
  readonly instanceId: string
  readonly revision: number
  readonly ledgerJson: string
  readonly updatedAt: number
}

export interface ProviderObligationRow {
  readonly providerId: string
  readonly obligationId: string
  readonly kind: "Retention" | "Abandon" | "Release" | "Settlement"
  readonly chartName: string
  readonly instanceId: string
  readonly payloadJson: string
  readonly nextDeliverAt: number | null
}

export interface PublicationObligationRow {
  readonly providerId: string
  readonly obligationId: string
  readonly chartName: string
  readonly instanceId: string
  readonly path: string
  readonly keyId: string
  readonly payloadJson: string
}

export interface ParkIncidentRow {
  readonly chartName: string
  readonly instanceId: string
  readonly incidentId: string
  readonly seq: number
  readonly occurredAt: number
  readonly causeJson: string
}

export interface ParkDutyRow {
  readonly chartName: string
  readonly instanceId: string
  readonly incidentId: string
  readonly dutyId: string
  readonly seq: number
  readonly actionIndex: number
  readonly dutyJson: string
}

export interface ParkDispositionRow {
  readonly chartName: string
  readonly instanceId: string
  readonly requestId: string
  readonly incidentId: string
  readonly commandJson: string
  readonly dispositionJson: string
}

export interface StepCommitInput {
  readonly target: Target
  readonly cleanupEpoch?: string
  readonly epoch: number
  readonly previousSeq: number
  readonly status: string
  readonly headJson: string
  readonly lineageJson?: string
  /** Set on a first step, and names the input that it started from. An upgrade can
   * change the input of a child until that step is saved. Unless `status` is
   * `cancelled`, refuse the step if the child's birth now has another input. The
   * digest is `Identity.digest(ResourceProtocol.canonical(JSON.parse(inputJson)))`. */
  readonly birthDigest?: string
  readonly through: number
  readonly step: StepRow
  readonly putMembers: readonly MemberPut[]
  readonly removeMembers: readonly MemberRemoval[]
  readonly receipt?: Engine.CommandReceipt
  /** Save the same receipt under this accepted key in the step transaction. */
  readonly sentKey?: string
  readonly duties?: readonly DutyEnqueue[]
  readonly births?: readonly BirthRow[]
  readonly ownership?: readonly OwnershipRow[]
  readonly closeOwnership?: readonly Target[]
  /** Work this step stopped, such as a cancelled timer. In the same transaction,
   * delete each one that is a Timer, Retry or Activity of this target, whatever
   * its status. Leave any other row alone. Most of them are already gone. */
  readonly retireDuties?: readonly string[]
  /** This can be work of another machine. If that machine is parked and its open
   * redrive names this duty, end the redrive in the same transaction. Do that
   * before you check that the parents of this target are running. The README
   * lists what to save. */
  readonly consumeDuty?: { readonly id: string; readonly epoch: number; readonly attempt: number }
  readonly consumeTimer?: { readonly id: string; readonly epoch: number; readonly now: number }
  /** The accepted event that this step applies. Delete it in the same transaction,
   * and fail if it is gone. */
  readonly consumeEvent?: string
  readonly providerLedgers?: readonly ProviderLedgerRow[]
  readonly putObligations?: readonly ProviderObligationRow[]
  readonly deleteObligations?: readonly { readonly providerId: string; readonly obligationId: string }[]
  readonly putPublications?: readonly PublicationObligationRow[]
  readonly deletePublications?: readonly { readonly providerId: string; readonly obligationId: string }[]
  /** This step answers an operator's request. Such a step, any other step of a
   * target with an open redrive, and one that ends a redrive with `consumeDuty`
   * may pass a parked parent that has an open redrive too. An interrupt can
   * have another request than the open one, which then becomes `Superseded`. */
  readonly clearResolving?: {
    readonly incidentId: string
    readonly clearIncident?: boolean
    readonly disposition?: ParkDispositionRow
  }
}

export interface MigrationFence {
  readonly target: Target
  readonly root?: Target
  readonly sourceSeq: number
  readonly migrationId: string
  readonly epoch: string
}
export interface MigrationFenceRow extends Target {
  readonly rootChartName: string
  readonly rootInstanceId: string
  readonly sourceSeq: number
  readonly epoch: string
  readonly migrationId: string
  readonly status: "open" | "closed"
  readonly createdAt: number
  readonly updatedAt: number
}
export interface MigrationReceiptRow extends Target {
  readonly migrationId: string
  readonly sourceSeq: number
  readonly seq: number
  readonly epoch: string
  readonly committedAt: number
}
export interface MigrationImage {
  /** Complete, because an upgrade reads them. */
  readonly heads: readonly HeadRow[]
  readonly births: readonly BirthRow[]
  readonly ownership: readonly OwnershipRow[]
  /** Large values can be null in these. */
  readonly members: readonly MemberRow[]
  readonly receipts: readonly MigrationReceiptRow[]
  /** Only the open ones. */
  readonly fences: readonly MigrationFenceRow[]
}
export interface MigrationCommit {
  readonly input: StepCommitInput
  readonly epoch: string
  readonly migrationId: string
  readonly retire: readonly string[]
  readonly revisions: readonly { readonly providerId: string; readonly revision: number }[]
  readonly children: readonly {
    readonly target: Target
    readonly ref: string
    readonly attempt: number
    /** The new parent does not keep it, so it must have ended, with whatever
     * status. One that it keeps must still belong to it, but may not have started. */
    readonly cancelled: boolean
    /** The input that the new parent has for a child it keeps. Save it in the
     * birth of that child if it has not started, because it starts from there. */
    readonly inputJson?: string
  }[]
}
type Stored<A> = Effect.Effect<A, Engine.StorageError>
export interface MigrationStore {
  /** One machine and those below it, without the children that their parents have let go. */
  readonly family: (root: Target) => Effect.Effect<MigrationImage, Engine.StorageError>
  readonly releaseStopped: (target: Target, jobs: readonly DutyRow[]) => Stored<void>
  /** `births` are those of the children and of `holders`, which can be further below. */
  readonly resume: (
    target: Target,
    holders: readonly Target[],
  ) => Stored<{
    readonly duties: readonly DutyRow[]
    readonly births: readonly BirthRow[]
    readonly publications: readonly PublicationObligationRow[]
  }>
  readonly current: (
    target: Target,
    migrationId: string,
    sourceSeq?: number,
  ) => Stored<{
    readonly head: HeadRow | undefined
    readonly receipt: MigrationReceiptRow | undefined
  }>
  readonly reserve: (
    requests: readonly MigrationFence[],
    now: number,
    supplied?: boolean,
    visited?: MigrationImage["heads"],
  ) => Stored<boolean>
  readonly close: (target: Target, epoch: string, now: number) => Stored<void>
  readonly abort: (epoch: string, now: number) => Stored<number>
  readonly recover: (beforeMs: number, now: number) => Stored<readonly string[]>
  readonly commitMigration: (write: MigrationCommit) => Stored<void>
}

export interface InspectPage {
  readonly fromSeq?: number
  readonly toSeq?: number
  readonly limit?: number
}

export type InspectHead = Inspection.Head
export type InspectMember = Inspection.Member
export type InspectStep = Inspection.Step
export type InspectDuty = Inspection.Duty
export type InspectInstanceSummary = Inspection.InstanceSummary
export type InspectParkEntry = Inspection.ParkEntry

export const BrowserInspectError = Schema.Union([
  Engine.StorageError,
  Engine.GenerationProtocolFailure,
  Engine.RequestCapacityExceeded,
])
export type BrowserInspectError = typeof BrowserInspectError.Type

export interface BrowserInspectApi {
  readonly headCheckpoint: (key: Target) => Effect.Effect<Option.Option<InspectHead>, BrowserInspectError>
  readonly members: (key: Target) => Effect.Effect<readonly InspectMember[], BrowserInspectError>
  readonly steps: (key: Target & InspectPage) => Effect.Effect<readonly InspectStep[], BrowserInspectError>
  readonly outboxPending: (
    key: Target & { readonly after?: readonly [number, number]; readonly limit?: number },
  ) => Effect.Effect<readonly InspectDuty[], BrowserInspectError>
  readonly instancesByStatus: (key: {
    readonly chartName: string
    readonly status: Inspection.Status
    readonly after?: Inspection.TimeCursor
    readonly limit?: number
  }) => Effect.Effect<readonly InspectInstanceSummary[], BrowserInspectError>
  readonly parkJournal: (
    key: Target & { readonly after?: Inspection.TimeCursor; readonly limit?: number },
  ) => Effect.Effect<readonly InspectParkEntry[], BrowserInspectError>
}

/** An event that is stored for later, because its sender does not wait. */
export interface AcceptedEvent {
  readonly target: Target
  readonly id: string
  readonly payloadJson: string
  /** Whether an event can start this machine. A chart with input cannot be started so. */
  readonly starts: boolean
}
export type EventRefusal = Engine.InstanceParked | Engine.InstanceEnded | Engine.InstanceNotStarted

interface IndexedDbService {
  readonly migration?: MigrationStore
  /** Completes when the store can no longer be used, so that this worker ends. A
   * store that never closes by itself can leave this out. */
  readonly closed?: Effect.Effect<void>
  /** Random, and saved when this database first held this namespace. A database
   * that replaces a deleted one has another. An open tab then stops, because a
   * command sent again could run twice. */
  readonly storeId: string
  readonly database: string
  readonly namespace: string
  readonly durability: Durability
  readonly retention: number
  readonly validate: Effect.Effect<void, IndexedDbStoreAccessError | IndexedDbStoreShapeError>
  /** Take a machine over, and create it if it is new. Each call raises the epoch,
   * which ends every earlier grant. */
  readonly reserve: (target: Target) => Effect.Effect<Grant, Engine.StorageError>
  readonly head: (target: Target) => Effect.Effect<HeadRow | undefined, Engine.StorageError>
  /** The `seq` that `head` would return now, without the checkpoint. The worker compares
   * it with a head that it has read, to see whether an upgrade was saved since. So read
   * the store each time, and never answer from a cache. */
  readonly headSequence: (target: Target) => Effect.Effect<number | undefined, Engine.StorageError>
  readonly members: (target: Target) => Effect.Effect<readonly MemberRow[], Engine.StorageError>
  readonly stepsRange: (
    target: Target,
    fromSeq: number,
    toSeq: number,
    limit?: number,
  ) => Effect.Effect<readonly StepRow[], Engine.StorageError>
  readonly stepsDesc: (
    target: Target,
    fromSeq: number,
    toSeq: number,
    limit?: number,
  ) => Effect.Effect<readonly StepRow[], Engine.StorageError>
  readonly birth: (target: Target) => Effect.Effect<BirthRow | undefined, Engine.StorageError>
  readonly ownership: (target: Target) => Effect.Effect<OwnershipRow | undefined, Engine.StorageError>
  readonly providerLedgers: (
    target: Target,
  ) => Effect.Effect<readonly ProviderLedgerRow[], Engine.StorageError>
  /** The ledgers of a machine as each of these steps left them, in the order of `seqs`. A change that another machine
   * makes to a ledger belongs to the owner's next step. The saved steps hold no copy, so keep what every retained
   * step saw. */
  readonly providerLedgersAt: (
    target: Target,
    seqs: readonly number[],
  ) => Effect.Effect<readonly (readonly ProviderLedgerRow[])[], Engine.StorageError>
  readonly providerLedger: (
    providerId: string,
  ) => Effect.Effect<ProviderLedgerRow | undefined, Engine.StorageError>
  readonly providerObligations: (
    providerId: string,
  ) => Effect.Effect<readonly ProviderObligationRow[], Engine.StorageError>
  readonly publicationObligations: (
    providerId: string,
  ) => Effect.Effect<readonly PublicationObligationRow[], Engine.StorageError>
  readonly dueObligations: (
    now: number,
    limit?: number,
  ) => Effect.Effect<readonly ProviderObligationRow[], Engine.StorageError>
  readonly lookupReceipt: (
    target: Target,
    address: string,
    key: string,
    contentDigest: string,
    now: number,
    /** On an exact match, bind this previously absent accepted key to the same receipt. */
    sentKey?: string,
  ) => Effect.Effect<
    Engine.CommandReceipt | Engine.Conflict | Engine.ReceiptExpired | undefined,
    Engine.StorageError
  >
  readonly commitStep: (input: StepCommitInput) => Effect.Effect<void, Engine.StorageError>
  /** Store an event behind the others that wait for this machine, or say why the
   * machine does not take it. Read the machine and all machines above it in the
   * same transaction, so that none can park in between. A machine with an open
   * redrive still takes events, which stay deferred until the redrive has ended. */
  readonly acceptEvent: (
    event: AcceptedEvent,
  ) => Effect.Effect<EventRefusal | undefined, Engine.StorageError>
  /** The events that wait for this machine, in the order in which they were accepted. */
  readonly acceptedEvents: (
    target: Target,
    limit?: number,
  ) => Effect.Effect<readonly DutyRow[], Engine.StorageError>
  /** Delete an accepted event that its machine will never apply. */
  readonly dropEvent: (grant: Grant, id: string) => Effect.Effect<void, Engine.StorageError>
  /** If a claim may have been saved but its rows cannot be returned, fail with
   * phase `AfterCommit` or `Unknown`. That fails startup. Only the next worker
   * can take such a claim over. For a parked machine, claim nothing but a
   * `Stop`, until `resolving` is set. */
  readonly claimDuties: (
    grant: Grant,
    now: number,
    limit?: number,
    /** Required of every store. Never claim a duty this rejects. It keeps its
     * place at the front of its lane. */
    include?: (job: DutyRow) => boolean,
  ) => Effect.Effect<readonly DutyRow[], Engine.StorageError>
  readonly completeDuty: (
    id: string,
    epoch: number,
    attempt: number,
    /** An external replay has no chart step to commit its disposition. Without
     * one, end an open redrive that names this duty, as `commitStep` does. */
    resolution?: ParkDispositionRow,
  ) => Effect.Effect<DutyRow | undefined, Engine.StorageError>
  /** Give a claim back. The worker repeats a failed release, so do nothing if
   * the claim's epoch or attempt has changed. Keep the saved deadline when
   * `nextDeliverAt` is undefined. */
  readonly releaseDuty: (
    grant: Grant,
    duty: Pick<DutyRow, "id" | "attempts">,
    nextDeliverAt?: number,
    lastError?: string,
  ) => Effect.Effect<void, Engine.StorageError>
  readonly redriveOutbox: (
    target: Target,
    ids?: readonly string[],
  ) => Effect.Effect<void, Engine.StorageError>
  /** The saved work of this machine, without the events that `acceptedEvents` returns. */
  readonly listDuties: (target: Target) => Effect.Effect<readonly DutyRow[], Engine.StorageError>
  /** Every machine with work that is `pending` or being delivered and due. Include
   * parked ones, because each can owe a `Stop` to a child that it has left. The
   * worker looks at no other machine. */
  readonly liveInstancesWithDuties: (
    chartName: string,
    now: number,
    limit?: number,
  ) => Effect.Effect<
    readonly { readonly instanceId: string; readonly nextDeliverAt: number }[],
    Engine.StorageError
  >
  /** Earliest pending deadline. When `after` is supplied, return only one that is
   * strictly later. Every store must honor it, or refused work that is already
   * due hides later deadlines and keeps the worker scanning. */
  readonly nextDutyDeadline: (
    chartName: string,
    after?: number,
  ) => Effect.Effect<number | undefined, Engine.StorageError>
  /** Defer the machine's other work until the incident is resolved, with two
   * exceptions. Other machines wait for a `Release` that is being delivered, and
   * deferring it would run its `releaseGrant` twice. A `Stop` stops a child
   * that the machine has left, and nobody else can. Unless it is `failedDuty`, leave
   * it as it is. */
  readonly commitPark: (input: {
    readonly target: Target
    readonly epoch: number
    readonly incident: ParkIncidentRow
    readonly duties: readonly ParkDutyRow[]
    readonly failedDuty?: Pick<DutyRow, "id" | "attempts">
    readonly resolution?: ParkDispositionRow
  }) => Effect.Effect<void, Engine.StorageError>
  readonly parkIncidents: (
    chartName: string,
    lookup?: { readonly target: Target; readonly incidentId: string },
  ) => Effect.Effect<
    readonly { readonly incident: ParkIncidentRow; readonly duties: readonly ParkDutyRow[] }[],
    Engine.StorageError
  >
  readonly parkDisposition: (
    target: Target,
    requestId: string,
  ) => Effect.Effect<ParkDispositionRow | undefined, Engine.StorageError>
  readonly setResolving: (
    target: Target,
    epoch: number,
    expectedIncidentId: string,
    requestId: string | null,
    clearIncident?: boolean,
    /** Record the request together with making the selected owner duty eligible.
     * An interrupt can replace an open request, which then becomes `Superseded`. */
    queued?: {
      readonly disposition: ParkDispositionRow
      readonly dutyId?: string
      readonly interrupt?: boolean
    },
  ) => Effect.Effect<boolean, Engine.StorageError>
  readonly inspect: BrowserInspectApi
}

export class IndexedDbStorageService extends Context.Service<IndexedDbStorageService, IndexedDbService>()(
  "@radiantops/motive-browser/IndexedDbStorage",
) {}

export class BrowserInspect extends Context.Service<BrowserInspect, BrowserInspectApi>()(
  "@radiantops/motive-browser/Inspect",
) {}

export class RecoveryReadiness extends Context.Service<
  RecoveryReadiness,
  { readonly awaitReady: Effect.Effect<void, Engine.StorageError> }
>()("@radiantops/motive-browser/RecoveryReadiness") {}

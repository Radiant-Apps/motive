import { Context, Effect, Layer, Schema, type Scope } from "effect"
import { Engine, FieldCodec, Identity, ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import { outbound, report } from "@radiantops/motive/internal"
import { expiryId, storedLedger } from "./SnapshotCodec.js"
import { BeforeOpen, nameOf } from "./Locks.js"
import * as Database from "./IndexedDbDatabase.js"
import * as Migration from "./IndexedDbMigration.js"
import * as Inspect from "./IndexedDbInspect.js"
import {
  createStores,
  failure,
  headStores,
  key,
  ledgerStores,
  memberStores,
  type SavedHead,
  SCHEMA_VERSION,
  Store,
  type Transaction,
  validateNamespace,
} from "./IndexedDbStore.js"
import { isTerminal } from "./BrowserMigrationTree.js"
import {
  type AcceptedEvent,
  BrowserInspect,
  IndexedDbStorageService,
  type Durability,
  type DutyRow,
  type Grant,
  type MigrationCommit,
  type IndexedDbStoreAccessError,
  type ParkDispositionRow,
  type StepCommitInput,
  type Target,
} from "./StorageContract.js"

export interface LayerOptions extends Database.Options {
  readonly durability?: Durability
  readonly retention?: number
}

const noTarget = { chartName: "", instanceId: "" }
const decodeStatus = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ status: Schema.String })),
)
const decodeDisposition = Schema.decodeUnknownSync(Schema.fromJsonString(Engine.Disposition))

function stale(target: Target) {
  return failure(target, "StaleEpochOrSequence", "CommitExpectedHeadMismatch")
}

function sameTarget(a: Target, b: Target) {
  return a.chartName === b.chartName && a.instanceId === b.instanceId
}

function claimed(duty: DutyRow | undefined, epoch: number, attempt: number): duty is DutyRow {
  return duty?.status === "delivering" && duty.claimEpoch === epoch && duty.attempts === attempt
}

function* consume(tx: Transaction, duty: DutyRow) {
  tx.delete("duties", [duty.id])
  if (duty.kind === "Release" && duty.lane?.startsWith("migration/")) {
    // The migration lane is a barrier, not a shared execution lane. Let
    // every promoted waiter proceed once the last release is acknowledged.
    const gated = yield* tx.scan("duties", [...key(duty), duty.lane], { index: "by_lane" })
    if (!gated.some((row) => row.kind === "Release"))
      for (const row of gated) tx.put("duties", { ...row, lane: null })
  }
}

function* resumeDuties(tx: Transaction, target: Target, status: "deferred" | "failed") {
  const rows = yield* tx.scan("duties", key(target), {
    index: "by_position",
    include: (row) => row.status === status,
  })
  for (const duty of rows) tx.put("duties", { ...duty, status: "pending", claimEpoch: null })
}

/** Save the answer to an operator's request. An interrupt can replace a redrive
 * that is still queued. The answer to that redrive then says so. */
function* resolveRequest(
  tx: Transaction,
  head: SavedHead,
  disposition: ParkDispositionRow,
  interrupt = false,
) {
  const { resolving } = head
  if (!sameTarget(disposition, head) || disposition.incidentId !== head.incidentId) throw stale(head)
  if (resolving !== null && resolving !== disposition.requestId) {
    const queued = interrupt && (yield* tx.get("park_dispositions", [...key(head), resolving]))
    if (!queued) throw stale(head)
    const replaced = { ...decodeDisposition(queued.dispositionJson), outcome: "Superseded", pending: [] }
    tx.put("park_dispositions", { ...queued, dispositionJson: Protocol.canonical(replaced) })
  }
  tx.put("park_dispositions", disposition, resolving === disposition.requestId ? "put" : "add")
}

// Name what an interrupt retires. Work of an unknown kind stays stored. Wakes and
// messages to a parent are already promised to other machines, so they stay too.
const RETIRED_DUTY_KINDS = new Set(["Activity", "Timer", "Retry", "Birth", "Send"])

function* resumePayableFailed(tx: Transaction, target: Target) {
  const rows = yield* tx.scan("duties", key(target), {
    index: "by_position",
    include: (row) => row.status === "failed",
  })
  for (const duty of rows) {
    if (RETIRED_DUTY_KINDS.has(duty.kind)) {
      yield* consume(tx, duty)
    } else {
      tx.put("duties", { ...duty, status: "pending", claimEpoch: null })
    }
  }
}

function* clearPark(tx: Transaction, head: SavedHead) {
  const status = head.seq === 0 ? "unborn" : decodeStatus(head.bodyJson).status.toLowerCase()
  tx.put("heads", { ...head, status, incidentId: null, resolving: null })
  yield* resumeDuties(tx, head, "deferred")
}

/** End the redrive of a machine whose failed work another machine has taken.
 * Says whether there was one. */
function* endRedrive(tx: Transaction, head: SavedHead, duty: DutyRow) {
  if (head.resolving === null) return false
  const request = yield* tx.get("park_dispositions", [...key(head), head.resolving])
  if (!request) return false
  const queued = decodeDisposition(request.dispositionJson)
  if (!queued.pending.includes(duty.id)) return false
  const done: Engine.Disposition = { ...queued, outcome: "ReplayCommitted", seq: head.seq, pending: [] }
  yield* resolveRequest(tx, head, { ...request, dispositionJson: Protocol.canonical(done) })
  yield* clearPark(tx, head)
  return true
}

function targetsDuty(duty: DutyRow, target: Target) {
  if (sameTarget(duty, target)) return true
  if (duty.destination === target.instanceId) return true
  try {
    const parsed: unknown = JSON.parse(duty.payloadJson)
    if (typeof parsed === "object" && parsed !== null && "target" in parsed) {
      const dest = (parsed as { readonly target?: unknown }).target
      if (
        typeof dest === "object" &&
        dest !== null &&
        "chartName" in dest &&
        "instanceId" in dest &&
        (dest as { readonly chartName?: unknown }).chartName === target.chartName &&
        (dest as { readonly instanceId?: unknown }).instanceId === target.instanceId
      )
        return true
    }
  } catch {
    return false
  }
  return false
}

/** Says whether an operator asked for this step, with a request to its machine
 * or to the one that sent the work. */
function* consumeInputs(tx: Transaction, input: StepCommitInput, head: SavedHead) {
  const { target, consumeDuty, consumeTimer, consumeEvent } = input
  // `waitsForParked` in BrowserRuntime.ts asks the same before it repeats work.
  let requested = head.resolving !== null || !!input.clearResolving
  if (consumeDuty) {
    const { id, epoch, attempt } = consumeDuty
    const duty = yield* tx.get("duties", [id])
    if (!claimed(duty, epoch, attempt) || !targetsDuty(duty, target)) throw stale(target)
    const own = sameTarget(duty, target)
    const dutyHead = own ? head : yield* tx.get("heads", key(duty))
    if (dutyHead?.epoch !== epoch) throw stale(target)
    yield* consume(tx, duty)
    if (!own && (yield* endRedrive(tx, dutyHead, duty))) requested = true
  }
  if (consumeTimer) {
    const { id, epoch, now } = consumeTimer
    const timer = yield* tx.get("duties", [id])
    if (
      !timer ||
      !sameTarget(timer, target) ||
      epoch !== head.epoch ||
      (timer.kind !== "Timer" && timer.kind !== "Retry") ||
      timer.status !== "pending" ||
      !(timer.nextDeliverAt <= now)
    )
      throw stale(target)
    tx.delete("duties", [id])
  }
  if (consumeEvent !== undefined) yield* takeEvent(tx, target, consumeEvent)
  return requested
}

/** Accepted events have a lane of their own. Their action indexes count up from
 * one that no step uses, as in the SQL store. */
const line = "deferred"
const front = 1_000_000_000
/** Only the first event of a line is due. The others have this deadline, so that
 * a search for work meets one row of each line, however long it is. */
const later = 8.64e15

/** The machines above this one, the root first. Undefined once one of them has
 * let go of its child. */
function* owners(tx: Transaction, target: Target) {
  const chain: Target[] = []
  let at = target
  while (at.instanceId.startsWith("child-")) {
    const edge = yield* tx.get("ownership", key(at))
    if (!edge?.open) return
    at = { chartName: edge.parentChartName, instanceId: edge.parentInstanceId }
    if (chain.some((t) => sameTarget(t, at)))
      throw failure(target, "OwnershipFenceClosed", "CyclicAncestry")
    chain.unshift(at)
  }
  return chain
}

function* acceptEvent(tx: Transaction, { target, id, payloadJson, starts }: AcceptedEvent) {
  const { chartName, instanceId } = target
  const head = yield* tx.get("heads", key(target))
  // While a redrive is open, the machine takes events and applies them after it.
  const refuses = (row: SavedHead | undefined) =>
    row && row.incidentId !== null && row.resolving === null
      ? new Engine.InstanceParked({
          chartName: row.chartName,
          instanceId: row.instanceId,
          incidentId: row.incidentId,
        })
      : undefined
  const parked = refuses(head)
  if (parked) return parked
  const chain = yield* owners(tx, target)
  if (!chain) return new Engine.InstanceEnded({ chartName, instanceId, status: "cancelled" })
  if (head && isTerminal(head.status))
    return new Engine.InstanceEnded({ chartName, instanceId, status: head.status })
  for (const above of yield* tx.getMany("heads", chain.map(key))) {
    const stopped = refuses(above)
    if (stopped) return stopped
  }
  if (!head?.seq && (chain.length || !starts))
    return new Engine.InstanceNotStarted({ chartName, instanceId })
  const [last] = yield* tx.scan("duties", [...key(target), line], {
    index: "by_lane",
    direction: "prev",
    limit: 1,
  })
  tx.put(
    "duties",
    {
      chartName,
      instanceId,
      id,
      seq: head?.seq ?? 0,
      actionIndex: (last?.actionIndex ?? front) + 1,
      kind: "Send",
      source: "Held",
      destination: instanceId,
      lane: line,
      payloadJson,
      status: head && head.incidentId !== null ? "deferred" : "pending",
      attempts: 0,
      claimEpoch: null,
      nextDeliverAt: last ? later : 0,
    },
    "add",
  )
}

function* takeEvent(tx: Transaction, target: Target, id: string) {
  const event = yield* tx.get("duties", [id])
  if (event?.source !== "Held" || event.status !== "pending" || !sameTarget(event, target))
    throw stale(target)
  tx.delete("duties", [id])
  const [next] = yield* tx.scan("duties", [...key(target), line], { index: "by_lane", limit: 1 })
  if (next) tx.put("duties", { ...next, nextDeliverAt: 0 })
}

/** Visit the saved work of a machine, but not its accepted events. These are the
 * last rows of their step, so go on with the next one. */
const visitWork = (tx: Transaction, target: Target, visit: (row: DutyRow) => "stop" | void) =>
  tx.visit("duties", key(target), { index: "by_position" }, (row) =>
    row.source === "Held" ? [row.seq + 1] : visit(row),
  )

const isCheckpoint = Schema.is(
  Schema.Struct({
    status: Schema.String,
    providers: Schema.Record(Schema.String, Schema.Int),
  }),
)
const isProviderImage = Schema.is(storedLedger)
const sameJson = (encoded: string, expected: unknown) =>
  Protocol.canonical(JSON.parse(encoded)) === Protocol.canonical(expected)

/** Expiry outlives a child. Only the exact exchange of a due retention for its
 * settlement can cross a closed edge. Read the evidence before deleting it. */
function* retainedExpiry(tx: Transaction, input: StepCommitInput, head: SavedHead) {
  const { target, step } = input
  if (
    step.eventJson !== '{"_tag":"Expire"}' ||
    !["done", "error", "interrupted", "escalated"].includes(head.status) ||
    head.status !== input.status ||
    head.through !== input.through ||
    input.lineageJson !== undefined ||
    input.birthDigest !== undefined ||
    input.putMembers.length ||
    input.removeMembers.length ||
    input.births?.length ||
    input.ownership?.length ||
    input.closeOwnership?.length ||
    input.retireDuties?.length ||
    input.receipt ||
    input.consumeTimer ||
    input.clearResolving ||
    input.putPublications?.length ||
    input.deletePublications?.length ||
    input.providerLedgers?.length !== 1 ||
    input.duties?.length !== 1 ||
    input.deleteObligations?.length !== 1 ||
    input.putObligations?.length !== 1
  )
    return false

  const { providerId, obligationId: keyId } = input.deleteObligations[0]!
  const next = input.providerLedgers[0]!
  const duty = input.duties[0]!
  const settlement = input.putObligations[0]!
  if (
    !sameTarget(next, target) ||
    next.providerId !== providerId ||
    next.updatedAt !== step.occurredAt ||
    !sameTarget(duty, target) ||
    duty.seq !== step.seq ||
    duty.actionIndex !== 0 ||
    duty.kind !== "Expire" ||
    duty.destination !== providerId ||
    duty.source !== "Step" ||
    duty.nextDeliverAt !== 0 ||
    duty.lane !== null ||
    !sameTarget(settlement, target) ||
    settlement.providerId !== providerId ||
    settlement.kind !== "Settlement" ||
    settlement.obligationId !== duty.id ||
    settlement.payloadJson !== duty.payloadJson ||
    settlement.nextDeliverAt !== null
  )
    return false

  const owed = yield* tx.get("provider_obligations", [providerId, keyId])
  const prior = yield* tx.ledger(providerId)
  if (
    owed?.kind !== "Retention" ||
    !sameTarget(owed, target) ||
    owed.nextDeliverAt === null ||
    !(owed.nextDeliverAt <= step.occurredAt) ||
    !prior ||
    !sameTarget(prior, target) ||
    next.revision !== prior.revision + 1
  )
    return false

  const before: unknown = JSON.parse((yield* tx.join(head)).headJson)
  const ledger: unknown = JSON.parse(prior.ledgerJson)
  if (
    !isCheckpoint(before) ||
    before.status.toLowerCase() !== head.status ||
    !Object.hasOwn(before.providers, providerId) ||
    !isProviderImage(ledger)
  )
    return false
  const item = ledger.retention.find((r) => r.keyId === keyId)
  if (!item || item.deadline !== owed.nextDeliverAt) return false
  const { generation, key } = item
  return (
    (!input.consumeDuty || input.consumeDuty.id === expiryId(providerId, generation)) &&
    sameJson(owed.payloadJson, { generation, keyId }) &&
    sameJson(input.headJson, {
      ...before,
      providers: { ...before.providers, [providerId]: next.revision },
    }) &&
    sameJson(next.ledgerJson, {
      ...ledger,
      next: ledger.next + 1,
      retention: ledger.retention.filter((r) => r !== item),
    }) &&
    sameJson(duty.payloadJson, {
      kind: "Settlement",
      provider: providerId,
      operation: {
        _tag: "Expire",
        provider: providerId,
        owner: providerId,
        key,
        order: ledger.next,
        keyId,
        profile: ledger.profile,
        path: [],
        grant: { id: generation, arming: generation, attempt: step.seq },
      },
    })
  )
}

function* commit(
  tx: Transaction,
  input: StepCommitInput,
  parts: FieldCodec.Parts,
  retention: number,
  migration?: MigrationCommit,
) {
  const { target, step, receipt, clearResolving, lineageJson } = input
  const owner = key(target)
  const head = yield* tx.get("heads", owner)
  if (
    !head ||
    head.epoch !== input.epoch ||
    head.seq !== input.previousSeq ||
    input.previousSeq + 1 !== step.seq ||
    !sameTarget(step, target)
  )
    throw stale(target)
  const expiry =
    target.instanceId.startsWith("child-") &&
    input.status !== "cancelled" &&
    (yield* retainedExpiry(tx, input, head))
  // Taking redriven work lets its sender run again, and a child can only save a
  // step while its parent runs. So take the work first.
  const requested = yield* consumeInputs(tx, input, head)
  yield* Migration.authorize(tx, head, input, expiry, migration, requested)

  let incidentId = head.incidentId
  if (clearResolving) {
    if (incidentId !== clearResolving.incidentId) throw stale(target)
    const { disposition } = clearResolving
    const interrupt = input.status === "interrupted" || input.status === "cancelled"
    if (disposition) yield* resolveRequest(tx, head, disposition, interrupt)
    if (clearResolving.clearIncident) {
      incidentId = null
      yield* resumeDuties(tx, target, "deferred")
      if (interrupt) yield* resumePayableFailed(tx, target)
    }
  }
  tx.put("heads", {
    ...head,
    seq: step.seq,
    status: incidentId === null ? input.status : "parked",
    incidentId,
    resolving: clearResolving ? null : head.resolving,
    bodyJson: parts.body,
    fieldsJson: parts.index,
    manifestDigest: lineageJson === undefined ? head.manifestDigest : yield* tx.saveManifest(lineageJson),
    birthDigest: input.birthDigest ?? head.birthDigest,
    updatedAt: step.occurredAt,
    through: input.through,
  })
  tx.replaceFields(target, head.fieldsJson, parts)
  yield* tx.saveMembers(target, input.removeMembers, input.putMembers)
  if (retention > 0) tx.put("steps", step, "add")
  if (Number.isFinite(retention) && step.seq > retention) yield* tx.pruneSteps(target, step.seq - retention)
  if (receipt) {
    const { position, address, key, contentDigest, expiresAt } = receipt
    if (
      position.chart !== target.chartName ||
      position.instance !== target.instanceId ||
      position.seq !== step.seq
    )
      throw stale(target)
    const row = {
      chartName: position.chart,
      instanceId: position.instance,
      address,
      key,
      contentDigest,
      positionSeq: position.seq,
      expiresAt: expiresAt ?? null,
    }
    tx.put("receipts", row, "add")
    if (input.sentKey !== undefined) tx.put("receipts", { ...row, key: input.sentKey }, "add")
  }
  if (input.retireDuties?.length) {
    const ids = input.retireDuties.map((id) => [id])
    for (const duty of yield* tx.getMany("duties", ids))
      if (duty && sameTarget(duty, target) && ["Timer", "Retry", "Activity"].includes(duty.kind))
        tx.delete("duties", [duty.id])
  }
  for (const duty of input.duties ?? []) {
    if (!sameTarget(duty, target)) throw stale(target)
    tx.put("duties", { ...duty, status: "pending", attempts: 0, claimEpoch: null }, "add")
  }
  for (const row of input.births ?? []) tx.put("births", row, "add")
  for (const row of input.ownership ?? []) tx.put("ownership", row, "add")
  for (const child of input.closeOwnership ?? []) {
    const edge = yield* tx.get("ownership", key(child))
    if (edge) tx.put("ownership", { ...edge, open: false })
  }
  for (const row of input.providerLedgers ?? []) {
    const seq = sameTarget(row, target) ? head.seq : (yield* tx.get("heads", key(row)))?.seq
    yield* tx.saveLedger(row, seq ?? 0)
  }
  for (const row of input.deleteObligations ?? [])
    tx.delete("provider_obligations", [row.providerId, row.obligationId])
  for (const row of input.putObligations ?? []) tx.put("provider_obligations", row)
  for (const row of input.deletePublications ?? [])
    tx.delete("publication_obligations", [row.providerId, row.obligationId])
  for (const row of input.putPublications ?? []) tx.put("publication_obligations", row)
}

function* claim(
  tx: Transaction,
  grant: Grant,
  now: number,
  limit: number,
  include?: (job: DutyRow) => boolean,
) {
  const owner = key(grant)
  const head = yield* tx.get("heads", owner)
  if (head?.epoch !== grant.epoch) throw stale(grant)
  if ((yield* Migration.blocked(tx))(grant)) return []
  const parked = head.incidentId !== null && head.resolving === null
  const lanes = new Set<string>()
  const rows: DutyRow[] = []
  yield* visitWork(tx, grant, (duty) => {
    if (rows.length >= limit) return "stop"
    if (parked && duty.kind !== "Stop" && !outbound(duty)) return
    // Even a delayed, already claimed, or failed predecessor blocks its lane.
    if (duty.lane !== null) {
      if (lanes.has(duty.lane)) return
      lanes.add(duty.lane)
    }
    if (duty.nextDeliverAt > now || (include && !include(duty))) return
    if (
      duty.status === "pending" ||
      (duty.status === "delivering" && duty.claimEpoch !== null && duty.claimEpoch < grant.epoch)
    )
      rows.push(duty)
  })
  return rows.map((duty): DutyRow => {
    const row: DutyRow = {
      ...duty,
      status: "delivering",
      attempts: duty.attempts + 1,
      claimEpoch: grant.epoch,
    }
    tx.put("duties", row)
    return row
  })
}

function* release(
  tx: Transaction,
  grant: Grant,
  claim: Pick<DutyRow, "id" | "attempts">,
  nextDeliverAt?: number,
  lastError?: string,
) {
  const duty = yield* tx.get("duties", [claim.id])
  if (!claimed(duty, grant.epoch, claim.attempts) || !sameTarget(duty, grant)) return
  if ((yield* tx.get("heads", key(grant)))?.epoch !== grant.epoch) return
  tx.put("duties", {
    ...duty,
    status: lastError && nextDeliverAt === undefined ? "exhausted" : "pending",
    claimEpoch: null,
    nextDeliverAt: nextDeliverAt ?? (lastError ? 0 : duty.nextDeliverAt),
    ...(lastError && { failures: (duty.failures ?? 0) + 1, lastError }),
  })
}

function service(store: Store, retention: number, storeId: string): DatabaseService {
  const { namespace, factory: indexedDB, db } = store.handle
  const steps =
    (direction: "next" | "prev"): DatabaseService["stepsRange"] =>
    (target, fromSeq, toSeq, limit) =>
      store.run(target, direction === "next" ? "stepsRange" : "stepsDesc", "readonly", ["steps"], (tx) =>
        tx.scan("steps", key(target), { from: [fromSeq], to: [toSeq], direction, limit }),
      )

  const write = (input: StepCommitInput, migration?: MigrationCommit) =>
    store.run(
      input.target,
      "commitStep",
      "readwrite",
      [
        ...headStores,
        "migration_fences",
        "migration_receipts",
        ...memberStores,
        "steps",
        "receipts",
        "duties",
        "births",
        "ownership",
        ...ledgerStores,
        "provider_obligations",
        "publication_obligations",
        "park_dispositions",
      ],
      (tx) => commit(tx, input, FieldCodec.pack(input.headJson, Identity.digest), retention, migration),
    )
  return {
    storeId,
    database: db.name,
    namespace,
    durability: store.durability,
    retention,
    closed: store.handle.awaitClosed,
    validate: validateNamespace(db.name, namespace, { indexedDB }),
    inspect: Inspect.make(store),
    reserve: (target) =>
      store.run(target, "reserve", "readwrite", ["heads", "duties"], function* (tx) {
        const owner = key(target)
        const head = yield* tx.get("heads", owner)
        const { chartName, instanceId } = target
        const epoch = (head?.epoch ?? 0) + 1
        if (head) {
          tx.put("heads", { ...head, epoch })
          const oldClaims: DutyRow[] = []
          yield* visitWork(tx, target, (duty) => {
            if (duty.status === "delivering" && duty.claimEpoch !== null && duty.claimEpoch < epoch)
              oldClaims.push(duty)
          })
          for (const duty of oldClaims) tx.put("duties", { ...duty, status: "pending", claimEpoch: null })
        } else {
          tx.put(
            "heads",
            {
              chartName,
              instanceId,
              epoch,
              startId: Identity.random(),
              seq: 0,
              status: "unborn",
              manifestDigest: null,
              bodyJson: "{}",
              fieldsJson: null,
              updatedAt: 0,
              birthDigest: null,
              incidentId: null,
              resolving: null,
              through: 0,
            },
            "add",
          )
        }
        return { chartName, instanceId, epoch }
      }),
    head: (target) => store.run(target, "head", "readonly", headStores, (tx) => tx.head(target)),
    headSequence: (target) =>
      store.run(target, "headSequence", "readonly", ["heads"], function* (tx) {
        return (yield* tx.get("heads", key(target)))?.seq
      }),
    members: (target) => store.run(target, "members", "readonly", memberStores, (tx) => tx.members(target)),
    stepsRange: steps("next"),
    stepsDesc: steps("prev"),
    birth: (target) =>
      store.run(target, "birth", "readonly", ["births"], (tx) => tx.get("births", key(target))),
    ownership: (target) =>
      store.run(target, "ownership", "readonly", ["ownership"], (tx) => tx.get("ownership", key(target))),
    providerLedgers: (target) =>
      store.run(target, "providerLedgers", "readonly", ledgerStores, (tx) => tx.ledgers(target)),
    providerLedgersAt: (target, seqs) =>
      store.run(target, "providerLedgersAt", "readonly", ledgerStores, (tx) => tx.ledgersAt(target, seqs)),
    providerLedger: (id) =>
      store.run(noTarget, "providerLedger", "readonly", ledgerStores, (tx) => tx.ledger(id)),
    providerObligations: (id) =>
      store.run(noTarget, "providerObligations", "readonly", ["provider_obligations"], (tx) =>
        tx.scan("provider_obligations", [id]),
      ),
    publicationObligations: (id) =>
      store.run(noTarget, "publicationObligations", "readonly", ["publication_obligations"], (tx) =>
        tx.scan("publication_obligations", [id]),
      ),
    dueObligations: (now, limit = 128) =>
      store.run(noTarget, "dueObligations", "readonly", ["provider_obligations"], (tx) =>
        tx.scan("provider_obligations", [], { index: "by_deadline", to: [now, []], limit }),
      ),
    lookupReceipt: (target, address, key, contentDigest, now, sentKey) =>
      store.run(target, "lookupReceipt", "readwrite", ["receipts"], function* (tx) {
        const { chartName, instanceId } = target
        const row = yield* tx.get("receipts", [chartName, instanceId, address, key])
        if (!row) return
        if (
          row.contentDigest === null ||
          row.positionSeq === null ||
          (row.expiresAt !== null && row.expiresAt <= now)
        ) {
          // Expiry is a successful transaction. Failing it would roll back the tombstone.
          tx.put("receipts", { ...row, contentDigest: null, positionSeq: null, expiresAt: null })
          return new Engine.ReceiptExpired({ chartName, instanceId, address, key })
        }
        if (row.contentDigest !== contentDigest)
          return new Engine.Conflict({ chartName, instanceId, address, key })
        if (sentKey !== undefined) tx.put("receipts", { ...row, key: sentKey }, "add")
        return Engine.CommandReceipt.make({
          outcome: "Handled",
          position: { chart: chartName, instance: instanceId, seq: row.positionSeq },
          address,
          key,
          contentDigest,
          ...(row.expiresAt === null ? {} : { expiresAt: row.expiresAt }),
        })
      }),
    commitStep: (input) => write(input),
    acceptEvent: (event) =>
      store.run(event.target, "acceptEvent", "readwrite", ["heads", "ownership", "duties"], (tx) =>
        acceptEvent(tx, event),
      ),
    acceptedEvents: (target, limit) =>
      store.run(target, "acceptedEvents", "readonly", ["duties"], (tx) =>
        tx.scan("duties", [...key(target), line], { index: "by_lane", limit }),
      ),
    dropEvent: (grant, id) =>
      store.run(grant, "dropEvent", "readwrite", ["heads", "duties"], function* (tx) {
        if ((yield* tx.get("heads", key(grant)))?.epoch !== grant.epoch) throw stale(grant)
        yield* takeEvent(tx, grant, id)
      }),
    migration: Migration.make(store, (m) => write(m.input, m)),
    claimDuties: (grant, now, limit = 64, include) =>
      store.run(
        grant,
        "claimDuties",
        "readwrite",
        ["migration_fences", "ownership", "heads", "duties"],
        (tx) => claim(tx, grant, now, limit, include),
      ),
    completeDuty: (id, epoch, attempt, resolution) =>
      store.run(
        noTarget,
        "completeDuty",
        "readwrite",
        ["heads", "duties", "provider_obligations", "publication_obligations", "park_dispositions"],
        function* (tx) {
          const duty = yield* tx.get("duties", [id])
          if (!claimed(duty, epoch, attempt)) return
          const head = yield* tx.get("heads", key(duty))
          if (head?.epoch !== epoch) return
          yield* consume(tx, duty)
          tx.delete("provider_obligations", [duty.destination, duty.id])
          tx.delete("publication_obligations", [duty.destination, duty.id])
          if (resolution) {
            yield* resolveRequest(tx, head, resolution)
            yield* clearPark(tx, head)
          } else yield* endRedrive(tx, head, duty)
          return duty
        },
      ),
    redriveOutbox: (target, ids) =>
      store.run(target, "redriveOutbox", "readwrite", ["duties"], function* (tx) {
        const selected = ids && new Set(ids)
        const rows = yield* tx.scan("duties", key(target), {
          index: "by_position",
          include: (row) =>
            outbound(row) &&
            (selected
              ? selected.has(row.id) && (row.status === "pending" || row.status === "exhausted")
              : row.status === "pending"),
        })
        if (ids && (!ids.length || rows.length !== ids.length))
          throw failure(target, "OutboxRowUnavailable", "OutboxRowUnavailable")
        for (const row of rows)
          tx.put("duties", { ...row, status: "pending", failures: 0, redriven: true, nextDeliverAt: 0 })
      }),
    releaseDuty: (grant, duty, nextDeliverAt, lastError) =>
      store.run(grant, "releaseDuty", "readwrite", ["heads", "duties"], (tx) =>
        release(tx, grant, duty, nextDeliverAt, lastError),
      ),
    listDuties: (target) =>
      store.run(target, "listDuties", "readonly", ["duties"], function* (tx) {
        const rows: DutyRow[] = []
        yield* visitWork(tx, target, (row) => void rows.push(row))
        return rows
      }),
    liveInstancesWithDuties: (chartName, now, limit = 128) =>
      store.run(
        { chartName, instanceId: "" },
        "liveInstancesWithDuties",
        "readonly",
        ["duties", "migration_fences", "ownership"],
        function* (tx) {
          const blocked = yield* Migration.blocked(tx)
          // The earliest work of each instance comes first within a status.
          const deadlines = new Map<string, number>()
          for (const status of ["pending", "delivering"])
            yield* tx.visit(
              "duties",
              [chartName, status],
              { index: "by_deadline", to: [now, []] },
              ({ instanceId, nextDeliverAt }) => {
                const prior = deadlines.get(instanceId)
                if (prior === undefined && deadlines.size >= limit) return "stop"
                if (blocked({ chartName, instanceId })) return
                deadlines.set(instanceId, Math.min(prior ?? nextDeliverAt, nextDeliverAt))
              },
            )
          return Array.from(deadlines, ([instanceId, nextDeliverAt]) => ({ instanceId, nextDeliverAt }))
        },
      ),
    nextDutyDeadline: (chartName, after) =>
      store.run(
        { chartName, instanceId: "" },
        "nextDutyDeadline",
        "readonly",
        ["duties", "migration_fences", "ownership"],
        function* (tx) {
          const blocked = yield* Migration.blocked(tx)
          const [duty] = yield* tx.scan("duties", [chartName, "pending"], {
            index: "by_deadline",
            limit: 1,
            after: after === undefined ? undefined : [after],
            to: [later - 1],
            include: (row) => !blocked(row),
          })
          return duty?.nextDeliverAt
        },
      ),
    commitPark: ({ target, epoch, incident, duties, failedDuty, resolution }) =>
      store.run(
        target,
        "commitPark",
        "readwrite",
        ["heads", "duties", "park_incidents", "park_duties", "park_dispositions"],
        function* (tx) {
          const owner = key(target)
          const head = yield* tx.get("heads", owner)
          if (head?.epoch !== epoch || !sameTarget(incident, target) || incident.seq !== head.seq)
            throw stale(target)
          if (failedDuty) {
            const duty = yield* tx.get("duties", [failedDuty.id])
            if (
              !claimed(duty, epoch, failedDuty.attempts) ||
              !sameTarget(duty, target) ||
              !duties.some((row) => row.dutyId === duty.id)
            )
              throw stale(target)
          }
          if (resolution) yield* resolveRequest(tx, head, resolution)
          const { incidentId } = incident
          if (head.incidentId !== incidentId) tx.put("park_incidents", incident, "add")
          for (const row of duties) {
            if (!sameTarget(row, target) || row.incidentId !== incidentId) throw stale(target)
            tx.put("park_duties", row)
          }
          tx.put("heads", { ...head, status: "parked", incidentId, resolving: null })
          for (const duty of yield* tx.scan("duties", owner, { index: "by_position" })) {
            const failed = duty.id === failedDuty?.id
            // Other machines wait for a releaseGrant that has begun. A child that
            // this machine has left must stop, however long the incident lasts, because
            // nobody else can stop it.
            const begun = duty.kind === "Release" && duty.status === "delivering"
            if (!failed && (begun || duty.kind === "Stop" || outbound(duty))) continue
            if (duty.status === "pending" || duty.status === "delivering")
              tx.put("duties", {
                ...duty,
                ...(failed && duty.kind === "Publish" && { confirmedPublication: true }),
                status: failed ? "failed" : "deferred",
                claimEpoch: null,
              })
          }
        },
      ),
    parkIncidents: (chartName, lookup) =>
      store.run(
        lookup?.target ?? { chartName, instanceId: "" },
        "parkIncidents",
        "readonly",
        ["heads", "park_incidents", "park_duties"],
        function* (tx) {
          if (lookup && lookup.target.chartName !== chartName) return []
          const incidents = lookup
            ? yield* tx.scan("park_incidents", [...key(lookup.target), lookup.incidentId])
            : yield* tx.scan("park_incidents", [chartName], { index: "by_time" })
          const entries = []
          for (const incident of incidents) {
            if (!lookup && (yield* tx.get("heads", key(incident)))?.incidentId !== incident.incidentId)
              continue
            const duties = yield* tx.scan("park_duties", [...key(incident), incident.incidentId], {
              index: "by_position",
            })
            entries.push({ incident, duties })
          }
          return entries
        },
      ),
    parkDisposition: (target, requestId) =>
      store.run(target, "parkDisposition", "readonly", ["park_dispositions"], (tx) =>
        tx.get("park_dispositions", [...key(target), requestId]),
      ),
    setResolving: (target, epoch, expectedIncidentId, requestId, clearIncident = false, queued) =>
      store.run(
        target,
        "setResolving",
        "readwrite",
        ["heads", "duties", "park_dispositions"],
        function* (tx) {
          const head = yield* tx.get("heads", key(target))
          if (head?.epoch !== epoch || head.incidentId !== expectedIncidentId) return false
          if (clearIncident) {
            if (queued) {
              const { disposition } = queued
              if (
                (head.resolving !== null && head.resolving !== requestId && !queued.interrupt) ||
                disposition.requestId !== requestId
              )
                return false
              yield* resolveRequest(tx, head, disposition, queued.interrupt)
              yield* clearPark(tx, head)
              if (queued.interrupt) yield* resumePayableFailed(tx, target)
            } else {
              yield* clearPark(tx, head)
            }
          } else {
            if (requestId !== null && head.resolving !== null) return false
            if (queued) {
              const { disposition, dutyId } = queued
              if (
                !sameTarget(disposition, target) ||
                disposition.incidentId !== expectedIncidentId ||
                disposition.requestId !== requestId
              )
                return false
              if (dutyId !== undefined) {
                const duty = yield* tx.get("duties", [dutyId])
                if (duty?.status !== "failed" || !sameTarget(duty, target)) return false
                tx.put("duties", { ...duty, status: "pending", claimEpoch: null })
              }
              tx.put("park_dispositions", disposition, "add")
            } else if (requestId !== null) yield* resumeDuties(tx, target, "failed")
            tx.put("heads", { ...head, resolving: requestId })
          }
          return true
        },
      ),
  }
}

export function make(
  options: LayerOptions,
): Effect.Effect<DatabaseService, IndexedDbStoreAccessError, Scope.Scope> {
  return Effect.gen(function* () {
    const retention = options.retention ?? 100
    if (retention !== Infinity && (!Number.isSafeInteger(retention) || retention < 0))
      return yield* Database.accessError(options, "open", "InvalidRetention")
    const before = yield* BeforeOpen
    if (before)
      yield* before(nameOf(options)).pipe(
        Effect.mapError((cause) => Database.accessError(options, "open", cause.reason, cause)),
      )
    const handle = yield* Database.make({
      ...options,
      version: SCHEMA_VERSION,
      onUpgrade(db, _tx, oldVersion) {
        // Throwing here undoes the version change, so the old database stays as it was.
        // Version 9 adds optional retry evidence to existing duty rows. Version
        // 8 needs no rewrite, but must never open this store as a writer again.
        if (oldVersion === 8) return
        if (oldVersion !== 0)
          throw Database.accessError(
            options,
            "open",
            "UnsupportedVersion: a build from before 0.1.0 made this database. Delete it or use a new database name",
          )
        createStores(db)
      },
    })
    const store = new Store(handle, options.durability ?? "strict")
    const target = { chartName: "", instanceId: "" }
    const storeId = yield* store
      .run(target, "open", "readwrite", ["meta"], function* (tx) {
        const saved = yield* tx.get("meta", [])
        if (saved) return saved.storeId
        const storeId = Identity.random()
        tx.put("meta", { storeId }, "add")
        return storeId
      })
      .pipe(Effect.mapError((error) => Database.accessError(options, "open", "OpenFailed", error)))
    return service(store, retention, storeId)
  }).pipe(
    Effect.tapError((error) =>
      report(error, "The database could not be opened.", {
        database: options.database,
        namespace: options.namespace,
      }),
    ),
  )
}

export function layer(
  options: LayerOptions,
): Layer.Layer<IndexedDbStorageService | BrowserInspect, IndexedDbStoreAccessError> {
  return Layer.effectContext(
    Effect.map(make(options), (store) =>
      Context.make(IndexedDbStorageService, store).pipe(Context.add(BrowserInspect, store.inspect)),
    ),
  )
}

type DatabaseService = typeof import("./StorageContract.js").IndexedDbStorageService.Service

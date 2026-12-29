import * as InspectCodec from "../src/InspectCodec.js"
import { expect, it } from "@effect/vitest"
import { IDBFactory } from "fake-indexeddb"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  PrimaryKey,
  Queue,
  Scheduler,
  Schema,
  Stream,
} from "effect"
import { one, two, version } from "../../motive/test/message-release.js"
import { TestClock } from "effect/testing"
import {
  Activity,
  Component,
  Namespace,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
  View,
} from "@radiantops/motive"
import { layerResident } from "../src/BrowserStatechartClient.js"
import {
  BrowserGeneration,
  BrowserStatechartEngine,
  runResident,
  runWithRuntime,
} from "../src/BrowserStatechartEngine.js"
import { IndexedDbStorageService } from "../src/StorageContract.js"
import {
  BrowserWireVersion,
  deriveBrowserEventPrimaryKey,
  type LockManagerLike,
  type PortMessageEvent,
  type PortLike,
  type SharedWorkerConnectEvent,
  type SharedWorkerHostLike,
  type WireRequestOp,
  type WireStreamOp,
} from "../src/WireContract.js"
import { decodeFault, decodeWireSnapshot, record } from "../src/BrowserCodec.js"
import { Engine, Identity } from "@radiantops/motive/driver"
import { engineContractSuite } from "../../motive/test/EngineContract.js"
import { makeLocks } from "./sharedWorkers.js"
import { TimerDelivery, waitFor } from "../../motive/test/contract.js"
import * as IndexedDbStorage from "../src/IndexedDbStorage.js"
import { IndexedDbInspect } from "../src/index.js"
import type { InspectRpc } from "@radiantops/motive-rpc"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import type {
  Target,
  BirthRow,
  OwnershipRow,
  HeadRow,
  MemberRow,
  StepRow,
  DutyRow,
  DutyEnqueue,
  ProviderLedgerRow,
  ProviderObligationRow,
  PublicationObligationRow,
  ParkIncidentRow,
  ParkDutyRow,
  ParkDispositionRow,
  Grant,
} from "../src/StorageContract.js"

const key = (...parts: readonly unknown[]) => JSON.stringify(parts)
const addressOf = (t: Target) => key(t.chartName, t.instanceId)
function rows<A extends Target>(table: Map<string, A>, who: Target) {
  return [...table.values()].filter((r) => addressOf(r) === addressOf(who))
}
const compare = (a: DutyRow, b: DutyRow) => a.seq - b.seq || a.actionIndex - b.actionIndex
const afterKey = (time: number, k: string, c?: readonly [number, string]) =>
  !c || time > c[0] || (time === c[0] && k > c[1])

/** One store outlives all scopes in a restart test. No native state, fibers,
 * registration objects or scheduler state cross a generation boundary. */
const decodeHead = Schema.decodeUnknownSync(InspectCodec.Head)

function makeStore(retention = 100): DatabaseService {
  const heads = new Map<string, HeadRow>()
  const members = new Map<string, MemberRow>()
  const steps = new Map<string, StepRow>()
  const births = new Map<string, BirthRow>()
  const ownership = new Map<string, OwnershipRow>()
  const duties = new Map<string, DutyRow>()
  const ledgers = new Map<string, ProviderLedgerRow>()
  const seen = new Map<string, readonly ProviderLedgerRow[]>()
  const obligations = new Map<string, ProviderObligationRow>()
  const publications = new Map<string, PublicationObligationRow>()
  const receipts = new Map<string, Engine.CommandReceipt>()
  const incidents = new Map<string, { incident: ParkIncidentRow; duties: readonly ParkDutyRow[] }>()
  const dispositions = new Map<string, ParkDispositionRow>()
  function enqueue(d: DutyEnqueue) {
    duties.set(d.id, { ...d, attempts: 0, status: "pending", claimEpoch: null })
  }
  function remove(id: string) {
    const row = duties.get(id)
    duties.delete(id)
    for (const [k, o] of obligations)
      if (o.obligationId === id && o.kind !== "Retention") obligations.delete(k)
    return row
  }
  function claimed(id: string, epoch: number, attempt: number) {
    const d = duties.get(id)
    return d &&
      d.status === "delivering" &&
      d.attempts === attempt &&
      d.claimEpoch === epoch &&
      heads.get(addressOf(d))?.epoch === epoch
      ? d
      : undefined
  }
  function release(grant: Grant, duty: Pick<DutyRow, "id" | "attempts">, nextDeliverAt?: number) {
    return Effect.sync(() => {
      const d = claimed(duty.id, grant.epoch, duty.attempts)
      if (d && addressOf(grant) === addressOf(d))
        duties.set(d.id, {
          ...d,
          status: "pending",
          nextDeliverAt: nextDeliverAt ?? d.nextDeliverAt,
          claimEpoch: null,
        })
    })
  }
  function resume(target: Target, status: "failed" | "deferred") {
    for (const duty of rows(duties, target))
      if (duty.status === status) duties.set(duty.id, { ...duty, status: "pending", claimEpoch: null })
  }
  function clearPark(head: HeadRow) {
    const image: unknown = head.seq === 0 ? { status: "unborn" } : JSON.parse(head.headJson)
    if (!record(image) || typeof image.status !== "string") throw new Error("Invalid park head")
    heads.set(addressOf(head), {
      ...head,
      status: image.status.toLowerCase(),
      resolving: null,
      incidentId: null,
    })
    resume(head, "deferred")
  }
  const payableDutyKinds = new Set([
    "Emit",
    "Release",
    "Expire",
    "Publish",
    "Acknowledge",
    "Consume",
    "Expiry",
    "Stop",
    "Abandon",
  ])
  function resumePayableFailed(target: Target) {
    for (const duty of rows(duties, target))
      if (duty.status === "failed") {
        if (payableDutyKinds.has(duty.kind)) {
          duties.set(duty.id, { ...duty, status: "pending", claimEpoch: null })
        } else {
          remove(duty.id)
        }
      }
  }
  function matches(head: HeadRow, r: ParkDispositionRow) {
    const duplicate = head.resolving === null && dispositions.has(key(addressOf(r), r.requestId))
    return (
      !duplicate &&
      addressOf(head) === addressOf(r) &&
      head.incidentId === r.incidentId &&
      (head.resolving === null || head.resolving === r.requestId)
    )
  }
  const range = (who: Target, from: number, to: number) =>
    rows(steps, who)
      .filter((s) => s.seq >= from && s.seq <= to)
      .sort((a, b) => a.seq - b.seq)
  const putDisposition = (r: ParkDispositionRow) => {
    dispositions.set(key(addressOf(r), r.requestId), r)
  }
  function fenced(t: Target, operation: string) {
    return new Engine.StorageError({
      ...t,
      operation,
      phase: "BeforeCommit",
      evidence: [{ kind: "Fail", index: 0 }],
    })
  }
  return {
    storeId: "test-store",
    database: "resident",
    namespace: "test",
    durability: "strict",
    retention,
    validate: Effect.void,
    reserve: (t) =>
      Effect.sync(() => {
        const id = addressOf(t)
        const head = heads.get(id)
        const epoch = (head?.epoch ?? 0) + 1
        heads.set(
          id,
          head
            ? { ...head, epoch }
            : {
                ...t,
                epoch,
                seq: 0,
                startId: Identity.random(),
                headJson: "",
                lineageJson: "",
                status: "",
                birthDigest: null,
                updatedAt: 0,
                incidentId: null,
                resolving: null,
                through: 0,
              },
        )
        return { ...t, epoch }
      }),
    head: (t) => Effect.sync(() => heads.get(addressOf(t))),
    headSequence: (t) => Effect.sync(() => heads.get(addressOf(t))?.seq),
    members: (t) => Effect.sync(() => rows(members, t)),
    stepsRange: (t, from, to, limit) => Effect.sync(() => range(t, from, to).slice(0, limit)),
    stepsDesc: (t, from, to, limit) => Effect.sync(() => range(t, from, to).reverse().slice(0, limit)),
    birth: (t) => Effect.sync(() => births.get(addressOf(t))),
    ownership: (t) => Effect.sync(() => ownership.get(addressOf(t))),
    providerLedgers: (t) => Effect.sync(() => rows(ledgers, t)),
    providerLedgersAt: (t, seqs) =>
      Effect.sync(() => seqs.map((seq) => seen.get(key(addressOf(t), seq)) ?? [])),
    providerLedger: (id) => Effect.sync(() => ledgers.get(id)),
    providerObligations: (id) =>
      Effect.sync(() => [...obligations.values()].filter((o) => o.providerId === id)),
    publicationObligations: (id) =>
      Effect.sync(() => [...publications.values()].filter((o) => o.providerId === id)),
    dueObligations: (now, limit) =>
      Effect.sync(() =>
        [...obligations.values()]
          .filter((o) => o.nextDeliverAt !== null && o.nextDeliverAt <= now)
          .slice(0, limit),
      ),
    lookupReceipt: (t, address, k, digest, now, sentKey) =>
      Effect.sync(() => {
        const receipt = receipts.get(key(addressOf(t), address, k))
        if (!receipt) return
        const command = { ...t, address, key: k }
        if (receipt.expiresAt !== undefined && receipt.expiresAt <= now)
          return new Engine.ReceiptExpired(command)
        if (receipt.contentDigest !== digest) return new Engine.Conflict(command)
        if (sentKey !== undefined)
          receipts.set(
            key(addressOf(t), address, sentKey),
            Engine.CommandReceipt.make({ ...receipt, key: sentKey }),
          )
        return receipt
      }),
    commitStep: (i) =>
      Effect.suspend(() => {
        const owner = addressOf(i.target)
        const head = heads.get(owner)
        const { step, consumeDuty: d, consumeTimer: timer, clearResolving: clear, receipt } = i
        // Validate the complete write set before changing a single map.
        if (
          !head ||
          head.epoch !== i.epoch ||
          head.seq !== i.previousSeq ||
          step.seq !== head.seq + 1 ||
          addressOf(step) !== owner
        )
          return Effect.fail(fenced(i.target, "HeadConflict"))
        if (d && !claimed(d.id, d.epoch, d.attempt)) return Effect.fail(fenced(i.target, "StaleClaim"))
        if (timer) {
          const row = duties.get(timer.id)
          if (timer.epoch !== i.epoch || !row || row.status !== "pending" || row.nextDeliverAt > timer.now)
            return Effect.fail(fenced(i.target, "StaleTimer"))
        }
        if (
          clear &&
          (clear.incidentId !== head.incidentId || (clear.disposition && !matches(head, clear.disposition)))
        )
          return Effect.fail(fenced(i.target, "StaleIncident"))
        if (receipt && receipts.has(key(owner, receipt.address, receipt.key)))
          return Effect.fail(fenced(i.target, "DuplicateReceipt"))
        if (d) remove(d.id)
        if (timer) remove(timer.id)
        if (clear?.clearIncident) {
          resume(i.target, "deferred")
          if (i.status === "interrupted" || i.status === "cancelled") resumePayableFailed(i.target)
        }
        heads.set(owner, {
          ...head,
          headJson: i.headJson,
          seq: step.seq,
          through: i.through,
          status: head.incidentId && !clear?.clearIncident ? "parked" : i.status,
          updatedAt: step.occurredAt,
          birthDigest: i.birthDigest ?? head.birthDigest,
          lineageJson: i.lineageJson ?? head.lineageJson,
          resolving: clear ? null : head.resolving,
          incidentId: clear?.clearIncident ? null : head.incidentId,
        })
        steps.set(key(owner, step.seq), step)
        if (step.seq > retention) steps.delete(key(owner, step.seq - retention))
        for (const r of i.removeMembers) members.delete(key(owner, r.mountId, r.memberKey))
        for (const r of i.putMembers) members.set(key(owner, r.mountId, r.memberKey), { ...i.target, ...r })
        if (receipt) {
          receipts.set(key(owner, receipt.address, receipt.key), receipt)
          if (i.sentKey !== undefined)
            receipts.set(
              key(owner, receipt.address, i.sentKey),
              Engine.CommandReceipt.make({ ...receipt, key: i.sentKey }),
            )
        }
        for (const id of i.retireDuties ?? []) {
          const d = duties.get(id)
          if (d && addressOf(d) === owner && ["Timer", "Retry", "Activity"].includes(d.kind))
            duties.delete(id)
        }
        for (const r of i.duties ?? []) enqueue(r)
        for (const r of i.births ?? []) births.set(addressOf(r), r)
        for (const r of i.ownership ?? []) ownership.set(addressOf(r), r)
        for (const t of i.closeOwnership ?? []) {
          const row = ownership.get(addressOf(t))
          if (row) ownership.set(addressOf(t), { ...row, open: false })
        }
        for (const r of i.providerLedgers ?? []) ledgers.set(r.providerId, r)
        seen.set(key(owner, step.seq), rows(ledgers, i.target))
        for (const r of i.deleteObligations ?? []) obligations.delete(key(r.providerId, r.obligationId))
        for (const r of i.putObligations ?? []) obligations.set(key(r.providerId, r.obligationId), r)
        for (const r of i.deletePublications ?? []) publications.delete(key(r.providerId, r.obligationId))
        for (const r of i.putPublications ?? []) publications.set(key(r.providerId, r.obligationId), r)
        if (clear?.disposition) putDisposition(clear.disposition)
        return Effect.void
      }),
    // No test here discards a send.
    acceptEvent: () => Effect.die(new Error("Not implemented")),
    acceptedEvents: () => Effect.succeed([]),
    dropEvent: () => Effect.void,
    claimDuties: (grant, now, limit = 64, include) =>
      Effect.sync(() => {
        const head = heads.get(addressOf(grant))
        if (head?.epoch !== grant.epoch || (head.incidentId && !head.resolving) || limit <= 0) return []
        const busy = new Set<string>(),
          ready: DutyRow[] = []
        for (const d of rows(duties, grant).sort(compare)) {
          if (d.lane !== null) {
            if (busy.has(d.lane)) continue
            busy.add(d.lane)
          }
          if (
            d.nextDeliverAt > now ||
            (include && !include(d)) ||
            (d.status !== "pending" &&
              (d.status !== "delivering" || d.claimEpoch === null || d.claimEpoch >= grant.epoch))
          )
            continue
          const claimedRow: DutyRow = {
            ...d,
            status: "delivering",
            attempts: d.attempts + 1,
            claimEpoch: grant.epoch,
          }
          duties.set(d.id, claimedRow)
          ready.push(claimedRow)
          if (ready.length >= limit) break
        }
        return ready
      }),
    completeDuty: (id, epoch, attempt, resolution) =>
      Effect.suspend(() => {
        const duty = claimed(id, epoch, attempt)
        if (!duty) return Effect.undefined
        const head = heads.get(addressOf(duty))!
        if (resolution && !matches(head, resolution)) return Effect.fail(fenced(duty, "StaleIncident"))
        remove(id)
        if (resolution) {
          putDisposition(resolution)
          clearPark(head)
        }
        return Effect.succeed(duty)
      }),
    redriveOutbox: () => Effect.die("Use IndexedDB for redrive tests"),
    releaseDuty: release,
    listDuties: (t) => Effect.sync(() => rows(duties, t).sort(compare)),
    liveInstancesWithDuties: (chartName, now, limit) =>
      Effect.sync(() => {
        const live = new Map<string, number>()
        for (const d of duties.values())
          if (
            d.chartName === chartName &&
            (d.status === "delivering" || (d.status === "pending" && d.nextDeliverAt <= now))
          )
            live.set(d.instanceId, d.nextDeliverAt)
        return [...live]
          .slice(0, limit)
          .map(([instanceId, nextDeliverAt]) => ({ instanceId, nextDeliverAt }))
      }),
    nextDutyDeadline: (name, after) =>
      Effect.sync(() => {
        let earliest: number | undefined
        for (const d of duties.values())
          if (
            d.chartName === name &&
            d.status === "pending" &&
            (after === undefined || d.nextDeliverAt > after) &&
            !heads.get(addressOf(d))?.incidentId
          )
            earliest = Math.min(earliest ?? Infinity, d.nextDeliverAt)
        return earliest
      }),
    commitPark: ({ target, epoch, incident, duties: parked, failedDuty, resolution }) =>
      Effect.suspend(() => {
        const id = addressOf(target)
        const head = heads.get(id)
        const failed = failedDuty && claimed(failedDuty.id, epoch, failedDuty.attempts)
        if (
          head?.epoch !== epoch ||
          head.seq !== incident.seq ||
          addressOf(incident) !== id ||
          parked.some((r) => addressOf(r) !== id || r.incidentId !== incident.incidentId) ||
          (failedDuty &&
            (!failed || addressOf(failed) !== id || !parked.some((r) => r.dutyId === failed.id))) ||
          (resolution && !matches(head, resolution)) ||
          (head.incidentId !== incident.incidentId && incidents.has(key(id, incident.incidentId)))
        )
          return Effect.fail(fenced(target, "StalePark"))
        if (resolution) putDisposition(resolution)
        heads.set(id, { ...head, incidentId: incident.incidentId, resolving: null, status: "parked" })
        incidents.set(key(id, incident.incidentId), { incident, duties: parked })
        for (const d of rows(duties, target))
          if (d.status === "pending" || d.status === "delivering")
            duties.set(d.id, {
              ...d,
              status: d.id === failed?.id ? "failed" : "deferred",
              claimEpoch: null,
            })
        return Effect.void
      }),
    parkIncidents: (chart, lookup) =>
      Effect.sync(() =>
        [...incidents.values()].filter(
          ({ incident: r }) =>
            r.chartName === chart &&
            (lookup
              ? addressOf(r) === addressOf(lookup.target) && r.incidentId === lookup.incidentId
              : heads.get(addressOf(r))?.incidentId === r.incidentId),
        ),
      ),
    parkDisposition: (t, id) => Effect.sync(() => dispositions.get(key(addressOf(t), id))),
    setResolving: (t, epoch, expected, requestId, clear, queued) =>
      Effect.sync(() => {
        const id = addressOf(t),
          head = heads.get(id)
        if (head?.epoch !== epoch || head.incidentId !== expected) return false
        if (clear) {
          if (queued) {
            const { disposition } = queued
            if (
              !matches(head, disposition) ||
              disposition.incidentId !== expected ||
              disposition.requestId !== requestId
            )
              return false
            putDisposition(disposition)
            clearPark(head)
            if (queued.interrupt) resumePayableFailed(t)
          } else {
            clearPark(head)
          }
          return true
        }
        if (requestId !== null && head.resolving !== null) return false
        if (queued) {
          const { disposition, dutyId } = queued
          if (
            addressOf(disposition) !== id ||
            disposition.incidentId !== expected ||
            disposition.requestId !== requestId
          )
            return false
          if (dutyId !== undefined) {
            const duty = duties.get(dutyId)
            if (duty?.status !== "failed" || addressOf(duty) !== id) return false
            duties.set(duty.id, { ...duty, status: "pending", claimEpoch: null })
          }
          putDisposition(disposition)
        } else if (requestId !== null) resume(t, "failed")
        heads.set(id, { ...head, resolving: requestId })
        return true
      }),
    inspect: {
      headCheckpoint: (t) =>
        Effect.sync(() => {
          const r = heads.get(addressOf(t))
          return r?.seq ? Option.some(decodeHead(r)) : Option.none()
        }),
      members: (t) =>
        Effect.sync(() => rows(members, t).map((row) => Schema.decodeSync(InspectCodec.Member)(row))),
      steps: (t) =>
        Effect.sync(() =>
          range(t, t.fromSeq ?? 1, t.toSeq ?? Infinity)
            .slice(0, t.limit)
            .map((row) => ({
              chartName: t.chartName,
              instanceId: t.instanceId,
              ...Schema.decodeSync(InspectCodec.Step)(row),
            })),
        ),
      outboxPending: (t) =>
        Effect.sync(() =>
          rows(duties, t)
            .sort(compare)
            .filter(
              (r) =>
                r.status !== "deferred" &&
                r.status !== "failed" &&
                (!t.after || r.seq > t.after[0] || (r.seq === t.after[0] && r.actionIndex > t.after[1])),
            )
            .slice(0, t.limit)
            .map((row) =>
              Schema.decodeUnknownSync(InspectCodec.Duty)({
                ...row,
                nextDeliverAt: row.nextDeliverAt || null,
              }),
            ),
        ),
      instancesByStatus: (t) =>
        Effect.sync(() =>
          [...heads.values()]
            .filter(
              (r) =>
                r.chartName === t.chartName &&
                r.status === t.status &&
                r.seq > 0 &&
                afterKey(r.updatedAt, r.instanceId, InspectCodec.millis(t.after)),
            )
            .sort((a, b) => a.updatedAt - b.updatedAt || a.instanceId.localeCompare(b.instanceId))
            .slice(0, t.limit)
            .map((row) => Schema.decodeUnknownSync(InspectCodec.Summary)(row)),
        ),
      parkJournal: (t) =>
        Effect.sync(() =>
          [...incidents.values()]
            .map((r) => r.incident)
            .filter(
              (r) =>
                addressOf(t) === addressOf(r) &&
                afterKey(r.occurredAt, r.incidentId, InspectCodec.millis(t.after)),
            )
            .sort((a, b) => a.occurredAt - b.occurredAt || a.incidentId.localeCompare(b.incidentId))
            .slice(0, t.limit)
            .map((row) => Schema.decodeSync(InspectCodec.ParkEntry)(row)),
        ),
    },
  }
}

for (const [name, open] of [
  ["a custom store", Effect.sync(() => makeStore())],
  [
    "IndexedDB",
    IndexedDbStorage.make({ database: "stop", namespace: "main", indexedDB: new IDBFactory() }),
  ],
] as const)
  it.effect(name + " deletes the timers, retries and activities that a step stops, and nothing else", () =>
    Effect.gen(function* () {
      const store = yield* open
      const mine = { chartName: "Desk", instanceId: "mine" }
      const theirs = { chartName: "Desk", instanceId: "theirs" }
      function commit(target: Target, seq: number, kinds: readonly string[], retireDuties?: string[]) {
        return Effect.flatMap(store.reserve(target), ({ epoch }) =>
          store.commitStep({
            target,
            epoch,
            previousSeq: seq - 1,
            status: "running",
            headJson: "{}",
            through: seq,
            step: {
              ...target,
              seq,
              occurredAt: seq,
              eventJson: "{}",
              provenanceJson: "{}",
              traceJson: "[]",
              undoJson: "[]",
            },
            putMembers: [],
            removeMembers: [],
            duties: kinds.map((kind, actionIndex) => ({
              ...target,
              id: target.instanceId + kind,
              seq,
              actionIndex,
              kind,
              source: "Step",
              destination: "",
              lane: null,
              payloadJson: "{}",
              originJson: null,
              nextDeliverAt: 0,
            })),
            ...(retireDuties && { retireDuties }),
          }),
        )
      }
      const own = ["Timer", "Retry", "Activity", "Emit", "FutureKind"]
      yield* commit(theirs, 1, ["Timer"])
      yield* commit(mine, 1, own)
      yield* commit(mine, 2, [], [...own.map((kind) => "mine" + kind), "theirsTimer", "missing"])
      const left = (target: Target) =>
        Effect.map(store.listDuties(target), (rows) => rows.map((d) => d.kind))
      expect(yield* left(mine)).toEqual(["Emit", "FutureKind"])
      expect(yield* left(theirs)).toEqual(["Timer"])
    }),
  )

engineContractSuite("browser-resident", (_, retention) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const runtime = yield* makeBrowserRuntime(makeStore(retention))
      return Context.make(Engine.StatechartEngine, runtime.driver).pipe(
        Context.add(Engine.StatechartOps, runtime.ops),
        Context.add(TimerDelivery, runtime.deliverTimer),
      )
    }),
  ),
)

const id = "draft"
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Tick = Schema.TaggedStruct("Tick", { by: Schema.Int, note: Schema.optional(Schema.String) })
class Approve
  extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
    id: Schema.NonEmptyString,
    amount: Schema.Int,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Legal = Namespace.make("Legal", [Approve])
const Editorial = Namespace.make("Editorial", [Approve])
const edits = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", { total: zero }) {
  static rules = edits(this, ({ on }) => [
    on(Tick).update(Desk, ({ target, event }) => ({ total: target.total + event.by })),
    on(Legal.Approve).update(Desk, ({ target, event }) => ({ total: target.total + event.amount })),
    on(Editorial.Approve).update(Desk, ({ target, event }) => ({
      total: target.total + event.amount * 10,
    })),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Legal, Editorial, Tick] })
const approval = { _tag: "Legal/Approve", id: "abc", amount: 2 }
const target = { chartName: desk.name, instanceId: id }
const storage = (store: DatabaseService) => Layer.succeed(IndexedDbStorageService, store)
const live = (store: DatabaseService) =>
  BrowserStatechartEngine.layer(desk.toLayer(), { beforeReady: Effect.void, receiptTtlMs: 200 }).pipe(
    Layer.provide(storage(store)),
  )

it.effect("keeps observing a View value that cannot be compared with the last one", () =>
  Effect.gen(function* () {
    const surface = View.make(desk).withView("endless", desk.select(Query.of<number>(NaN)), {
      // @effect-diagnostics-next-line schemaNumber:off
      schema: Schema.Number,
      error: Schema.Never,
    })
    const { driver: e } = yield* BrowserGeneration
    yield* e.start(desk.name, id)
    const frames = yield* e.observeView(surface, id, "endless").pipe(
      Stream.tap(() => e.send(desk.name, id, { _tag: "Tick", by: 1 })),
      Stream.take(2),
      Stream.runCollect,
    )
    expect(frames).toMatchObject([
      { position: { seq: 1 }, value: { _tag: "Some", value: NaN } },
      { position: { seq: 2 }, value: { _tag: "Some", value: NaN } },
    ])
  }).pipe(Effect.provide(live(makeStore()))),
)

it.effect("restarts with the committed head, live family members and reverse history", () =>
  Effect.gen(function* () {
    const store = makeStore()
    const Deadlines = Timer.relative("Deadline").each("Deadlines")
    const mapping = Rules.of<typeof Draft>()
    class Draft extends State.Atomic<Draft>()("Draft", { version: zero }) {
      static rules = mapping(this, ({ arm, on }) => [
        arm(Deadlines, ({ state }) => (state.version ? ["", "new"] : ["__proto__", ""])),
        on(Tick).update(Draft, ({ event }) => ({ version: event.by })),
      ])
    }
    const draft = Statechart.make(Draft, { accepts: [Tick] })
    const who = { chartName: draft.name, instanceId: id }
    const boot = BrowserStatechartEngine.layer(draft.toLayer({ timers: { Deadline: () => 500 } }), {
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage(store)))
    const old = yield* Effect.gen(function* () {
      const { driver: e, wireSnapshot } = yield* BrowserGeneration
      yield* e.start(draft.name, id)
      yield* e.send(draft.name, id, { _tag: "Tick", by: 1 })
      return {
        head: yield* wireSnapshot(who),
        steps: yield* store.inspect.steps(who),
        timeline: yield* e.timeline(draft.name, id),
      }
    }).pipe(Effect.provide(boot))
    yield* Effect.gen(function* () {
      const { driver: e, wireSnapshot } = yield* BrowserGeneration
      expect(yield* wireSnapshot(who)).toEqual(old.head)
      expect(yield* store.inspect.steps(who)).toEqual(old.steps)
      expect(yield* e.timeline(draft.name, id)).toEqual(old.timeline)
      const frame = yield* e.snapshot(draft.name, id)
      expect(frame.states[0]).toMatchObject({ version: 1 })
      expect(frame.timers.map((m) => m.key).sort((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual([
        "",
        "new",
      ])
      expect(old.timeline.entries.map((s) => s.seq)).toEqual([1, 2])
      expect(old.timeline.entries[0]?.snapshot.timers).toEqual(
        expect.arrayContaining([expect.objectContaining({ key: "__proto__" })]),
      )
      expect(yield* store.members(who)).toHaveLength(2)
    }).pipe(Effect.provide(boot))
  }),
)

it.effect("fires the original absolute deadline at 500ms after restarting at 300ms", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = makeStore()
    const Alarm = Timer.relative("Alarm")
    const clock = Rules.of<typeof ClockFace>()
    class ClockFace extends State.Compound<ClockFace>()("ClockFace") {
      static states = States.make(() => [Waiting, Rang])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = clock(this, ({ arm, on }) => [arm(Alarm), on(Alarm.Done, Rang)])
    }
    class Rang extends State.Done<Rang>()("Rang") {}
    const chart = Statechart.make(ClockFace)
    const resolved: number[] = []
    const boot = BrowserStatechartEngine.layer(
      chart.toLayer({
        timers: {
          Alarm: ({ meta }) => {
            resolved.push(meta.receivedAt)
            return 500
          },
        },
      }),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(storage(store)))
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* e.start(chart.name, id)
      yield* TestClock.adjust(200)
      expect((yield* e.snapshot(chart.name, id)).timers[0]?.deadline).toBe(500)
    }).pipe(Effect.provide(boot))
    yield* TestClock.adjust(100)
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* TestClock.adjust(199)
      expect((yield* e.snapshot(chart.name, id))._tag).toBe("Running")
      yield* TestClock.adjust(1)
      expect((yield* e.snapshot(chart.name, id))._tag).toBe("Done")
      expect(resolved).toEqual([0])
      expect((yield* e.timeline(chart.name, id)).entries.map((s) => s.occurredAt)).toEqual([0, 500])
    }).pipe(Effect.provide(boot))
  }),
)

it.effect("reclaims an interrupted Activity with its original input and idempotency key", () =>
  Effect.gen(function* () {
    const store = makeStore()
    const Write = Activity.make("Write", { input: Schema.Int, success: Schema.Int })
    const table = Rules.of<typeof Document>()
    class Document extends State.Atomic<Document>()("Document", { count: zero, answer: zero }) {
      static rules = table(this, ({ invoke, on }) => [
        invoke(Write, ({ state }) => state.count + 7),
        on(Tick).update(Document, ({ event }) => ({ count: event.by })),
        on(Write.Done).update(Document, ({ event }) => ({ answer: event.value })),
      ])
    }
    const chart = Statechart.make(Document, { accepts: [Tick] })
    const seen: { input: number; idempotencyKey: string }[] = []
    const started = yield* Deferred.make<void>()
    const boot = BrowserStatechartEngine.layer(
      chart.toLayer({
        activities: {
          Write: ({ input, idempotencyKey }) =>
            Effect.gen(function* () {
              seen.push({ input, idempotencyKey })
              yield* Deferred.succeed(started, undefined)
              if (seen.length === 1) return yield* Effect.never
              return input
            }),
        },
      }),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(storage(store)))
    const who = { chartName: chart.name, instanceId: id }
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* e.start(chart.name, id)
      yield* Deferred.await(started)
      yield* e.send(chart.name, id, { _tag: "Tick", by: 42 })
      expect((yield* store.listDuties(who))[0]).toMatchObject({ status: "delivering", attempts: 1 })
    }).pipe(Effect.provide(boot))
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const frame = yield* waitFor(e, chart.name, id, (s) => s.activities.length === 0)
      expect(frame.states[0]).toMatchObject({ count: 42, answer: 7 })
      expect(seen).toHaveLength(2)
      expect(seen[0]?.input).toBe(7)
      expect(seen[0]?.idempotencyKey.length).toBeGreaterThan(0)
      expect(seen[1]).toEqual(seen[0])
      expect(yield* store.listDuties(who)).toHaveLength(0)
    }).pipe(Effect.provide(boot))
  }),
)

it.effect("keeps receipts, conflicts and expiration across a restart and timeline pruning", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = makeStore(1)
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* e.start(desk.name, id)
      yield* e.send(desk.name, id, approval)
      yield* e.send(desk.name, id, { _tag: "Tick", by: 1, [Engine.EventPrimaryKeyTypeId]: "raw" })
      yield* TestClock.adjust(100)
    }).pipe(Effect.provide(live(store)))
    yield* Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const replay = yield* e.send(desk.name, id, approval)
      expect(Schema.is(Engine.CommandReceipt)(replay)).toBe(true)
      expect(replay).toMatchObject({ position: { seq: 2 }, expiresAt: 200 })
      expect(yield* e.send(desk.name, id, { _tag: "Tick", by: 1 }, { messageId: "raw" })).toMatchObject({
        key: "raw",
        position: { seq: 3 },
      })
      expect(yield* Effect.flip(e.send(desk.name, id, { ...approval, amount: 17 }))).toMatchObject({
        _tag: "Conflict",
      })
      yield* TestClock.adjust(100)
      expect(yield* Effect.flip(e.send(desk.name, id, approval))).toMatchObject({ _tag: "ReceiptExpired" })
      expect((yield* e.snapshot(desk.name, id)).seq).toBe(3)
    }).pipe(Effect.provide(live(store)))
  }),
)

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const FileResource = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.eraseOnAcknowledged(Schema.String),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: FileResource.Output }) })
const Erase = Schema.TaggedStruct("Erase", {})
const archives = Rules.of<typeof Archive>()
class Archive extends State.Atomic<Archive>()("Archive", { published: zero }) {
  static rules = archives(this, ({ provide, invoke, on }) => [
    provide(FileResource),
    invoke(Save),
    on(Save.Done).update(Archive, ({ event }) => ({ published: event.value.key === "saved" ? 1 : -1 })),
    on(Save.Error),
    on(Erase).acknowledge(FileResource, () => ({ key: "saved", evidence: "approved" })),
  ])
}
const archive = Statechart.make(Archive, { accepts: [Erase] })
for (const cut of ["Publish", "Acknowledge", "Expiry"]) {
  it.effect("recovers the committed resource operation after loss at " + cut, () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const store = makeStore()
      const who = { chartName: archive.name, instanceId: id }
      const blocked = yield* Deferred.make<void>()
      const settled = yield* Deferred.make<void>()
      const calls: string[] = []
      let restarted = false
      const provider = FileResource.toLayer(
        FileResource.of({
          acquire: () => Effect.succeed("value"),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
          prepare: () =>
            Effect.sync(() => {
              calls.push("prepare")
              return "saved"
            }),
          abandon: () =>
            Effect.sync(() => {
              calls.push("abandon")
            }),
          settle: (op) =>
            Effect.gen(function* () {
              calls.push(op._tag)
              if (!restarted && cut === op._tag) {
                yield* Deferred.succeed(blocked, undefined)
                return yield* Effect.never
              }
              if (op._tag === "Acknowledge" || op._tag === "Expire")
                yield* Deferred.succeed(settled, undefined)
            }),
        }),
      )
      const boot = BrowserStatechartEngine.layer(
        archive
          .toLayer({
            activities: { Save: () => Effect.succeed({ key: "private material" }) },
            timers: { Ttl: () => (restarted ? 5000 : 500) },
          })
          .pipe(Layer.provide(provider)),
        { beforeReady: Effect.void },
      ).pipe(Layer.provide(storage(store)))
      const published = (e: Engine.Driver) => waitFor(e, archive.name, id, (s) => s.activities.length === 0)
      yield* Effect.gen(function* () {
        const e = yield* Engine.StatechartEngine
        yield* e.start(archive.name, id)
        if (cut !== "Publish") {
          expect((yield* published(e)).states[0]).toMatchObject({ published: 1 })
          if (cut === "Acknowledge") yield* e.send(archive.name, id, Erase.make({}))
        }
        if (cut !== "Expiry") yield* Deferred.await(blocked)
        const snapshot = yield* e.snapshot(archive.name, id)
        if (cut === "Publish") expect(snapshot.activities[0]?.status).toBe("Publishing")
        const durable = yield* store.head(who)
        expect(durable?.headJson).not.toContain("private material")
        yield* TestClock.adjust(200)
      }).pipe(Effect.provide(boot))
      restarted = true
      yield* Effect.gen(function* () {
        const runtime = yield* BrowserGeneration
        const e = runtime.driver
        const frame = yield* published(e)
        expect(frame.states[0]).toMatchObject({ published: 1 })
        const payload = yield* runtime.wireSnapshot(who)
        const decoded = yield* decodeWireSnapshot(runtime.registry.require(archive.name), id, payload)
        expect(Object.keys(decoded.facets.providers)).toHaveLength(1)
        if (cut === "Publish") yield* e.send(archive.name, id, Erase.make({}))
        yield* TestClock.adjust(299)
        expect(calls).not.toContain("Expire")
        yield* TestClock.adjust(1)
        yield* Deferred.await(settled)
        expect(calls).toEqual(
          cut === "Expiry"
            ? ["prepare", "Publish", "Expire"]
            : cut === "Publish"
              ? ["prepare", "Publish", "Publish", "Acknowledge"]
              : ["prepare", "Publish", "Acknowledge", "Acknowledge"],
        )
        const [provider] = yield* store.providerLedgers(who)
        expect(yield* store.publicationObligations(provider!.providerId)).toEqual([])
        expect(yield* store.providerObligations(provider!.providerId)).toEqual([])
        expect(yield* store.listDuties(who)).toEqual([])
      }).pipe(Effect.provide(boot))
    }),
  )
}

const generation = "generation-one"
const protocol = { __motiveBrowser: BrowserWireVersion }
const current = { ...protocol, generation }
const hello = (clientId: string) => ({ ...protocol, kind: "Hello", clientId })
const ack = { ...current, kind: "RetireAck" }
const heartbeat = { ...current, kind: "Heartbeat", visible: true }
const snapshot = { op: "Snapshot", ...target } as const

const makePage = (autoAck = true, clientId: string = crypto.randomUUID()) =>
  Effect.gen(function* () {
    const messages = yield* Queue.unbounded<unknown>()
    const listeners = new Set<(e: PortMessageEvent) => void>()
    const errors = new Set<(e: PortMessageEvent) => void>()
    const closed = yield* Deferred.make<void>()
    const received: unknown[] = []
    const greetings: unknown[] = []
    let closes = 0
    function send(data: unknown) {
      for (const f of listeners) f({ data })
    }
    const port: PortLike = {
      addEventListener: (type, f) => {
        ;(type === "message" ? listeners : errors).add(f)
      },
      removeEventListener: (type, f) => {
        ;(type === "message" ? listeners : errors).delete(f)
      },
      close: () => {
        closes++
        Deferred.doneUnsafe(closed, Effect.void)
      },
      postMessage: (data) => {
        const clone: unknown = structuredClone(data)
        if (record(clone) && clone.kind === "Greeting") return void greetings.push(clone)
        received.push(clone)
        Queue.offerUnsafe(messages, clone)
        if (autoAck && record(data) && data.kind === "Retiring") send(ack)
      },
    }
    const next = (kind: string) =>
      Effect.gen(function* () {
        const msg = yield* Queue.take(messages)
        expect(msg).toMatchObject({ ...current, kind })
        if (!record(msg)) throw new TypeError("Missing worker message")
        return msg
      })
    let nextId = 0
    const ask = (op: WireRequestOp) => {
      const requestId = String(++nextId)
      send({ ...current, kind: "Request", requestId, op })
      return requestId
    }
    const response = (requestId: string) =>
      Effect.gen(function* () {
        const msg = yield* next("Response")
        expect(msg.requestId).toBe(requestId)
        return msg
      })
    const request = (op: WireRequestOp) =>
      Effect.gen(function* () {
        const msg = yield* response(ask(op))
        expect(msg.ok).toBe(true)
        return msg.value
      })
    const failure = (op: WireRequestOp) =>
      Effect.gen(function* () {
        const msg = yield* response(ask(op))
        expect(msg.ok).toBe(false)
        return decodeFault(msg.error)
      })
    return {
      port,
      clientId,
      send,
      received,
      greetings,
      next,
      ask,
      response,
      request,
      failure,
      closed: Deferred.await(closed),
      closes: () => closes,
      listeners: () => listeners.size + errors.size,
      stream: (streamId: string, op: WireStreamOp) =>
        send({ ...current, kind: "StreamOpen", streamId, op }),
      cancel: (streamId: string) => send({ ...current, kind: "StreamClose", streamId }),
    }
  })
type Page = Effect.Success<ReturnType<typeof makePage>>
const workerFixture = Effect.gen(function* () {
  const attached = yield* Deferred.make<void>()
  const listeners = new Set<(event: SharedWorkerConnectEvent) => void>()
  const worker: SharedWorkerHostLike = {
    addEventListener: (_, f) => {
      listeners.add(f)
      Deferred.doneUnsafe(attached, Effect.void)
    },
    removeEventListener: (_, f) => {
      listeners.delete(f)
    },
  }
  function attach(...pages: Page[]) {
    for (const f of listeners) f({ ports: pages.map((p) => p.port) })
  }
  function connect(...pages: Page[]) {
    attach(...pages)
    for (const p of pages) p.send(hello(p.clientId))
  }
  function open() {
    const { port1, port2 } = new MessageChannel()
    for (const f of listeners) f({ ports: [port1] })
    return { port: port2 }
  }
  return { worker, attached: Deferred.await(attached), attach, connect, open }
})

// Distinct chart names prevent a bare sibling from accidentally providing
// the codecs for an occurrence under test.
const DecisionSite = desk.as("Decision")
const nodeRules = Rules.of<typeof Node>()
class Node extends State.Atomic<Node>()("Node") {
  static rules = nodeRules(this, ({ spawn }) => [spawn(DecisionSite)])
}
const nodeChart = Statechart.make(Node)
const Nodes = nodeChart.each("Nodes")
const singleChart = Statechart.named(desk, "SingleDesk")
const batchChart = Statechart.named(desk, "BatchDesk")
const placedChart = Statechart.named(desk, "PlacedDesk")
const Placed = placedChart.as("Placed")
const bare = Statechart.named(desk, "BareDesk")
const ReviewDesk = singleChart.as("ReviewDesk")
const Reviewers = batchChart.batch("Reviewers")
const Panel = Component.make(() => {
  const panelRules = Rules.of<typeof Panel>()
  class Panel extends State.Atomic<Panel>()("Panel") {
    static rules = panelRules(this, ({ spawn }) => [spawn(Placed)])
  }
  return Panel
})
class LeftPanel extends Panel.as<LeftPanel>()("LeftPanel") {}
const graphRules = Rules.of<typeof Graph>()
class Graph extends State.Compound<Graph>()("Graph") {
  static states = States.make(() => [LeftPanel])
  static rules = graphRules(this, ({ spawn, on }) => [
    spawn(bare),
    spawn(ReviewDesk),
    spawn(Nodes, () => ["N-001"]),
    spawn(Reviewers, () => ["legal"]),
    on(Reviewers.Done),
  ])
}
const graphChart = Statechart.make(Graph)
for (const kind of ["bare", "as", "each", "batch", "placement", "grandchild"]) {
  it.effect("discovers child codecs on the page for " + kind, () =>
    Effect.gen(function* () {
      const host = yield* workerFixture
      const registrations = Layer.mergeAll(
        graphChart.toLayer(),
        nodeChart.toLayer(),
        desk.toLayer(),
        singleChart.toLayer(),
        batchChart.toLayer(),
        placedChart.toLayer(),
        bare.toLayer(),
      )
      const boot = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
        Layer.provide(storage(makeStore())),
      )
      yield* Effect.forkScoped(
        runResident(boot, { worker: host.worker, lockName: "graph", retireTimeoutMs: 0 }),
      )
      yield* host.attached
      const page = layerResident({ workerUrl: "/worker.js", workerName: "graph", workerFactory: host.open })
      const graph = (yield* graphChart.client.pipe(Effect.provideContext(yield* Layer.build(page))))(
        Statechart.id("graph"),
      )
      yield* graph.start()
      const read = Effect.gen(function* () {
        if (kind === "bare") return yield* graph.child(bare)
        if (kind === "as") return yield* graph.child(ReviewDesk)
        if (kind === "batch") return yield* graph.child(Reviewers, "legal")
        if (kind === "placement") return yield* graph.child(LeftPanel.children.Placed)
        const node = yield* graph.child(Nodes, "N-001")
        if (kind === "each") return node
        return yield* node.child(DecisionSite)
      })
      const client = yield* read.pipe(
        Effect.retry({ while: (e) => e._tag === "InstanceNotStarted", times: 20 }),
      )
      expect(client.id).toMatch(/^child-/)
      expect((yield* client.snapshot).states[0]).toBeInstanceOf(kind === "each" ? Node : Desk)
    }),
  )
}
const harness = Effect.gen(function* () {
  const host = yield* workerFixture
  const left = yield* makePage(),
    right = yield* makePage()
  const store = makeStore()
  const stop = yield* Deferred.make<void>()
  const ready = yield* Deferred.make<void>()
  const blocked = yield* Deferred.make<typeof BrowserGeneration.Service>()
  const beforeReady = Effect.gen(function* () {
    const runtime = yield* BrowserGeneration
    yield* Deferred.succeed(blocked, runtime)
    yield* Deferred.await(ready)
  })
  const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
    beforeReady,
    generationId: generation,
  }).pipe(Layer.provide(storage(store)))
  const fiber = yield* Effect.forkScoped(
    runResident(boot, { worker: host.worker, lockName: "desk", onRetire: Deferred.await(stop) }),
  )
  yield* host.attached
  host.connect(left, right)
  const runtime = yield* Deferred.await(blocked)
  const admit = Effect.gen(function* () {
    yield* Deferred.succeed(ready, undefined)
    return yield* Effect.forEach([left, right], (page) => page.next("Welcome"))
  })
  const retire = Effect.gen(function* () {
    yield* Deferred.succeed(stop, undefined)
    yield* Fiber.join(fiber)
    return [left.closes(), right.closes()]
  })
  return { host, left, right, store, admit, runtime, retire }
})

it.effect("queues early tabs until beforeReady and seals both declare and register", () =>
  Effect.gen(function* () {
    const { left, right, runtime, admit, retire } = yield* harness
    expect(runtime.isSealed()).toBe(false)
    yield* TestClock.adjust(1)
    for (const page of [left, right]) {
      expect(page.received).toEqual([])
      const greeting = { ...protocol, kind: "Greeting", versions: [BrowserWireVersion] }
      const lock = expect.stringMatching(/^motive-browser\/worker\//)
      expect(page.greetings.at(-1)).toEqual({ ...greeting, status: "starting", lock })
    }
    expect(yield* admit).toMatchObject([{ charts: [desk.name] }, { charts: [desk.name] }])
    expect(runtime.isSealed()).toBe(true)
    const registration = yield* desk.registration()
    for (const command of [runtime.driver.declare(desk), runtime.driver.register(registration)]) {
      const exit = yield* Effect.exit(command)
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
    }
    expect(yield* retire).toEqual([1, 1])
  }),
)

it.effect("serves a tab from another release, and closes only malformed or wrong-generation ports", () =>
  Effect.gen(function* () {
    const { left, right, admit, host, retire } = yield* harness
    yield* admit
    for (const data of ["hello", null, 0, { kind: "Request" }, { __motiveBrowser: 2, kind: "X" }])
      left.send(data)
    left.send(heartbeat)
    yield* left.next("HeartbeatAck")
    expect(left.closes()).toBe(0)
    // A later release may add kinds, fields, requests and subscriptions.
    left.send({ ...protocol, kind: "Unknown" })
    left.send({ ...heartbeat, extra: true })
    yield* left.next("HeartbeatAck")
    const unsupported = { _tag: "GenerationProtocolFailure", reason: "UnsupportedRequest" }
    for (const op of [
      { op: "NoSuchVerb" },
      { ...snapshot, op: "Send", event: approval, primaryKeyHeader: 123 },
    ]) {
      left.send({ ...current, kind: "Request", requestId: "x", op })
      expect(yield* left.response("x")).toMatchObject({ ok: false, error: unsupported })
    }
    left.send({ ...current, kind: "StreamOpen", streamId: "x", op: { op: "NoSuchStream" } })
    expect(yield* left.next("StreamEnd")).toMatchObject({ streamId: "x", error: unsupported })
    const newcomer = yield* makePage()
    host.connect(newcomer)
    yield* newcomer.next("Welcome")
    newcomer.send({ ...hello(newcomer.clientId), __motiveBrowser: BrowserWireVersion + 1, extra: true })
    yield* newcomer.next("Welcome")
    expect(newcomer.greetings.at(-1)).toMatchObject({ versions: [BrowserWireVersion], status: "ready" })
    expect(left.closes() + newcomer.closes()).toBe(0)
    for (const data of [
      { ...current, kind: "Heartbeat", visible: 1 },
      { ...current, kind: "Request", requestId: "", op: snapshot },
      { ...current, kind: "StreamOpen", streamId: "", op: { op: "Changes", ...target } },
      { ...heartbeat, generation: "old" },
      {
        ...current,
        kind: "StreamOpen",
        generation: "old",
        streamId: "x",
        op: { op: "Changes", ...target },
      },
      { ...current, kind: "StreamClose", generation: "old", streamId: "x" },
      { ...current, kind: "Request", generation: "old", requestId: "x", op: snapshot },
    ]) {
      const page = yield* makePage()
      host.connect(page)
      yield* page.next("Welcome")
      page.send(data)
      yield* page.closed
      expect(page.closes()).toBe(1)
      expect(page.listeners()).toBe(0)
      // Without a lock, this tells the tab to connect again now.
      expect(page.greetings.at(-1)).toEqual({
        ...protocol,
        kind: "Greeting",
        versions: [BrowserWireVersion],
        status: "closing",
      })
    }
    expect(yield* right.request({ op: "Start", ...target })).toMatchObject({ outcome: "Started" })
    expect(yield* right.request(snapshot)).toMatchObject({ seq: 1 })
    yield* retire
  }),
)

it.effect("rejects malformed events before admission and keeps qualified placement keys independent", () =>
  Effect.gen(function* () {
    const { left, right, admit, runtime, retire } = yield* harness
    yield* admit
    yield* left.request({ op: "Start", ...target })
    const malformed = yield* left.failure({
      op: "Send",
      ...target,
      event: { _tag: approval._tag, id: approval.id },
      primaryKeyHeader: "bogus",
    })
    expect(malformed).toBeInstanceOf(Engine.MalformedEvent)
    const invalid = yield* left.failure({ op: "Send", ...target, event: { _tag: "Legal/Approve", id: 1 } })
    expect(invalid).toEqual(new Engine.MalformedEvent({ ...target, address: "Legal/Approve", field: "id" }))
    const privateTag = yield* right.failure({ op: "Send", ...target, event: { _tag: "Private" } })
    expect(privateTag).toBeInstanceOf(Engine.EventTagMustBelongToChartAlphabet)
    expect(yield* left.request(snapshot)).toMatchObject({ seq: 1 })
    for (const [address, seq] of [
      ["Legal/Approve", 2],
      ["Editorial/Approve", 3],
    ] as const) {
      const event = { ...approval, _tag: address }
      const header = deriveBrowserEventPrimaryKey(address, approval.id)
      const requestId = left.ask({ op: "Send", ...target, event, primaryKeyHeader: header })
      const message = yield* left.next("Response")
      expect(message).toMatchObject({ requestId, ok: true, value: { kind: "Step", position: { seq } } })
      expect(yield* right.request({ op: "Send", ...target, event })).toMatchObject({
        kind: "Receipt",
        receipt: { address, key: approval.id, position: { seq } },
      })
    }
    expect((yield* runtime.driver.snapshot(desk.name, id)).states[0]).toMatchObject({ total: 22 })
    const tick = { op: "Send", ...target, event: { _tag: "Tick", by: 1 }, messageId: "raw" } as const
    expect(yield* right.request(tick)).toMatchObject({ kind: "Step", position: { seq: 4 } })
    expect(yield* left.request(tick)).toMatchObject({
      kind: "Receipt",
      receipt: { key: "raw", position: { seq: 4 } },
    })
    expect(yield* left.failure({ ...tick, event: { _tag: "Tick", by: 2 } })).toBeInstanceOf(Engine.Conflict)
    expect(yield* right.request(snapshot)).toMatchObject({ seq: 4 })
    yield* retire
  }),
)

for (const [kind, event] of [
  ["keyed", approval],
  ["unkeyed", { _tag: "Tick", by: 3 }],
] as const) {
  it.effect("refuses only the send that has a conflicting " + kind + " header", () =>
    Effect.gen(function* () {
      const { host, left, right, admit, store, retire } = yield* harness
      yield* admit
      yield* left.request({ op: "Start", ...target })
      right.stream("live", { op: "Changes", ...target })
      yield* right.next("StreamFrame")
      const send = { op: "Send", ...target, event } as const
      expect(yield* left.failure({ ...send, primaryKeyHeader: "wrong" })).toMatchObject({
        _tag: "GenerationProtocolFailure",
        reason: "ProviderIdentityHeaderViolation",
      })
      expect((yield* store.head(target))?.seq).toBe(1)
      // Both tabs, the open stream and the next send go on, and a new tab is let in.
      const newcomer = yield* makePage()
      host.connect(newcomer)
      yield* newcomer.next("Welcome")
      expect(yield* right.request(snapshot)).toMatchObject({ seq: 1 })
      expect(yield* left.request(send)).toMatchObject({ kind: "Step", position: { seq: 2 } })
      expect(yield* right.next("StreamFrame")).toMatchObject({
        streamId: "live",
        frame: { cursor: { seq: 2 } },
      })
      left.stream("later", { op: "ObserveLedger", ...target })
      expect(yield* left.next("StreamFrame")).toMatchObject({ streamId: "later" })
      yield* retire
    }),
  )
}

it.effect("serves inspection and operator requests, streams commits and cancels subscriptions", () =>
  Effect.gen(function* () {
    const { left, right, admit, retire } = yield* harness
    yield* admit
    expect(yield* left.request({ op: "InspectHeadCheckpoint", target })).toBeNull()
    yield* left.request({ op: "Start", ...target })
    right.stream("a", { op: "Changes", ...target })
    expect(yield* right.next("StreamFrame")).toMatchObject({ streamId: "a", frame: { cursor: { seq: 1 } } })
    yield* left.request({ op: "Send", ...target, event: { _tag: "Tick", by: 1 } })
    expect(yield* right.next("StreamFrame")).toMatchObject({ streamId: "a", frame: { cursor: { seq: 2 } } })
    right.cancel("a")
    right.stream("b", { op: "ObserveLedger", ...target })
    expect(yield* right.next("StreamFrame")).toMatchObject({
      streamId: "b",
      frame: { snapshot: { seq: 2 } },
    })
    right.cancel("b")
    right.send(heartbeat)
    yield* right.next("HeartbeatAck")
    expect(yield* left.request({ op: "ResourceLedger", ...target })).toMatchObject({ snapshot: { seq: 2 } })
    expect(yield* left.request({ op: "InspectHeadCheckpoint", target })).toMatchObject({
      seq: 2,
      updatedAtMs: 0,
      incidentId: null,
    })
    expect(yield* left.request({ op: "InspectMembers", target })).toEqual([])
    expect(yield* left.request({ op: "InspectSteps", target, fromSeq: 2 })).toMatchObject([
      { seq: 2, occurredAtMs: 0 },
    ])
    expect(
      yield* left.request({ op: "InspectInstancesByStatus", chartName: desk.name, status: "running" }),
    ).toMatchObject([{ seq: 2, instanceId: id }])
    expect(yield* left.request({ op: "InspectOutboxPending", target })).toEqual([])
    expect(yield* left.request({ op: "InspectParkJournal", target })).toEqual([])
    expect(yield* left.request({ op: "Timeline", ...target })).toMatchObject({
      entries: [{ seq: 1 }, { seq: 2 }],
    })
    expect(yield* left.request({ op: "ListParked", chartName: desk.name })).toEqual([])
    expect(yield* left.request({ op: "Incident", target, incidentId: "missing" })).toBeUndefined()
    expect(yield* left.request({ op: "Disposition", target, requestId: "missing" })).toBeUndefined()
    for (const op of ["RedriveParked", "InterruptParked"] as const)
      expect(
        yield* left.failure({ op, request: { target, expectedIncidentId: "missing" } }),
      ).toBeInstanceOf(Engine.ParkIncidentConflict)
    expect(yield* left.request({ op: "Interrupt", ...target })).toMatchObject({ seq: 3 })
    right.send(heartbeat)
    yield* right.next("HeartbeatAck")
    right.stream("c", { op: "Changes", ...target, after: { seq: 2 } })
    expect(yield* right.next("StreamFrame")).toMatchObject({ frame: { cursor: { seq: 3 } } })
    expect(yield* right.next("StreamEnd")).toEqual({ ...current, kind: "StreamEnd", streamId: "c" })
    yield* retire
  }),
)

for (const vanished of [true, false]) {
  it.effect("holds the Web Lock through retirement " + (vanished ? "timeout" : "acknowledgements"), () =>
    Effect.gen(function* () {
      const host = yield* workerFixture
      const left = yield* makePage(false),
        right = yield* makePage(false)
      const stop = yield* Deferred.make<void>()
      const events: string[] = []
      const locks: LockManagerLike = {
        async request(name, options, callback) {
          expect(options.mode).toBe("exclusive")
          const lock = name === "desk" ? "" : "own "
          if (lock) expect(name).toMatch(/^motive-browser\/worker\//)
          events.push(lock + "acquire")
          const result = await callback({})
          events.push(lock + "release/" + left.closes() + "/" + right.closes())
          return result
        },
      }
      const beforeReady = Effect.acquireRelease(
        Effect.sync(() => {
          events.push("ready")
        }),
        () =>
          Effect.sync(() => {
            events.push("teardown")
          }),
      )
      const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
        generationId: generation,
        beforeReady,
      }).pipe(Layer.provide(storage(makeStore())))
      const fiber = yield* Effect.forkScoped(
        runResident(boot, { worker: host.worker, locks, lockName: "desk", onRetire: Deferred.await(stop) }),
      )
      yield* host.attached
      host.connect(left, right)
      yield* left.next("Welcome")
      yield* right.next("Welcome")
      const running = ["own acquire", "acquire", "ready"]
      expect(events).toEqual(running)
      yield* Deferred.succeed(stop, undefined)
      yield* left.next("Retiring")
      yield* right.next("Retiring")
      left.send(ack)
      yield* TestClock.adjust(249)
      expect(events).toEqual(running)
      expect(left.closes()).toBe(0)
      if (vanished) yield* TestClock.adjust(1)
      else right.send(ack)
      yield* Fiber.join(fiber)
      // Tabs wait for the last of these before they connect to a new worker.
      expect(events).toEqual([...running, "teardown", "release/1/1", "own release/1/1"])
    }),
  )
}

for (const stop of ["cancel", "fail"]) {
  it.effect(
    "commits keyless abandonment when preparation must " + stop + " and retries it after restart",
    () =>
      Effect.gen(function* () {
        const Staged = Resource.make("Staged", {
          key: Schema.String,
          resource: Schema.String,
          preparationError: Schema.String,
        })
        const Stage = Activity.make("Stage", {
          success: Schema.Struct({ keys: Schema.Array(Staged.Output) }),
        })
        const rules = Rules.of<typeof Stager>()
        class Stager extends State.Atomic<Stager>()("Stager") {
          static rules = rules(this, ({ provide, invoke, on }) => [
            provide(Staged),
            invoke(Stage),
            on(Stage.Done),
            on(Stage.Error),
          ])
        }
        const chart = Statechart.make(Stager)
        const store = makeStore()
        const who = { chartName: chart.name, instanceId: id }
        const preparing = yield* Deferred.make<void>()
        const abandoning = yield* Deferred.make<void>()
        const recovered = yield* Deferred.make<void>()
        const attempts: string[] = []
        const actions: unknown[] = []
        let restarted = false
        const binding = Staged.toLayer(
          Staged.of({
            prepare: ({ material }) =>
              Effect.gen(function* () {
                attempts.push(material)
                if (attempts.length === 1) return "already-prepared"
                yield* Deferred.succeed(preparing, undefined)
                if (stop === "cancel") return yield* Effect.never
                return yield* Effect.fail("failed")
              }),
            abandon: (args) =>
              Effect.gen(function* () {
                actions.push(args)
                if (restarted) {
                  yield* Deferred.succeed(recovered, undefined)
                  return
                }
                yield* Deferred.succeed(abandoning, undefined)
                return yield* Effect.never
              }),
            settle: () => Effect.die("a discarded preparation must never publish"),
          }),
        )
        const boot = BrowserStatechartEngine.layer(
          chart
            .toLayer({ activities: { Stage: () => Effect.succeed({ keys: ["one", "two"] }) } })
            .pipe(Layer.provide(binding)),
          { beforeReady: Effect.void },
        ).pipe(Layer.provide(storage(store)))
        yield* Effect.gen(function* () {
          const e = yield* Engine.StatechartEngine
          yield* e.start(chart.name, id)
          yield* Deferred.await(preparing)
          if (stop === "cancel") yield* e.interrupt(chart.name, id)
          yield* Deferred.await(abandoning)
          const [obligation] = yield* store.listDuties(who)
          expect(obligation).toMatchObject({ kind: "Abandon", status: "delivering" })
          expect(obligation?.payloadJson).not.toContain("already-prepared")
          expect(actions[0]).toMatchObject({ path: [] })
          expect(actions[0]).not.toHaveProperty("key")
        }).pipe(Effect.provide(boot))
        restarted = true
        yield* Effect.gen(function* () {
          yield* Deferred.await(recovered)
          yield* TestClock.adjust(0)
          expect(attempts).toEqual(["one", "two"])
          expect(actions).toHaveLength(2)
          expect(actions[0]).toEqual(actions[1])
          expect(yield* store.listDuties(who)).toEqual([])
        }).pipe(Effect.provide(boot))
      }),
  )
}

it.effect(
  "a shared pool wakes a foreign consumer on a different build and preserves the queue history across rewinds",
  () =>
    Effect.gen(function* () {
      const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
      const Tenant = Pool.slot("Tenant")
      const Borrow = Activity.make("Borrow", {
        input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
        success: Schema.Void,
      })
      const use = (k: string) => () => ({ permit: Pool.acquire(k) })
      const children = Rules.of<typeof Child>()
      class Child extends State.Atomic<Child>()("Child") {
        static rules = children(this, ({ invoke, on }) => [
          invoke(Borrow, use("child")),
          on(Borrow.Done),
          on(Borrow.Error),
        ])
      }
      const child = Statechart.make(Child)
      const rules = Rules.of<typeof PoolOwner>()
      class PoolOwner extends State.Atomic<PoolOwner>()("PoolOwner") {
        static rules = rules(this, ({ provide, spawn, invoke, on }) => [
          provide(Pool, { capacity: 1 }),
          spawn(child),
          invoke(Borrow, use("local")),
          on(Borrow.Done),
          on(Borrow.Error),
          on(Tick),
        ])
      }
      const pool = Statechart.make(PoolOwner, { accepts: [Tick] })
      const external = Rules.of<typeof External>()
      class External extends State.Atomic<External>()("External") {
        static rules = external(this, ({ invoke, on }) => [
          invoke(Borrow, use("foreign")).using(Tenant),
          on(Borrow.Done),
          on(Borrow.Error),
        ])
      }
      const outside = Statechart.make(External)
      const store = makeStore()
      const runtime = yield* makeBrowserRuntime(store)
      const e = runtime.driver
      const local = yield* Deferred.make<void>(),
        release = yield* Deferred.make<void>(),
        granted = yield* Deferred.make<void>(),
        foreign = yield* Deferred.make<void>()
      const returned = yield* Deferred.make<void>()
      const acquired: string[] = [],
        released: string[] = [],
        grants: string[] = []
      const provider = Pool.toLayer(
        Pool.of({
          acquire: ({ key }) =>
            Effect.sync(() => {
              acquired.push(key)
              return key
            }),
          release: ({ value }) =>
            Effect.sync(() => {
              released.push(value)
            }),
          releaseGrant: ({ key }) =>
            Effect.gen(function* () {
              grants.push(key)
              if (grants.length === 3) yield* Deferred.succeed(returned, undefined)
            }),
        }),
      )
      const activities = {
        Borrow: Borrow.of(({ input }) =>
          input.permit === "local"
            ? Deferred.await(local)
            : input.permit === "child"
              ? Effect.andThen(Deferred.succeed(granted, undefined), Deferred.await(release))
              : Effect.andThen(Deferred.succeed(foreign, undefined), Effect.never),
        ),
      }
      const account = pool.resource(Pool)
      yield* e.register(yield* child.registration({ activities }, version(one)))
      yield* e.register(
        yield* pool
          .registration({ activities }, { access: [account.authorize({ input: () => true })] })
          .pipe(Effect.provide(provider)),
      )
      yield* e.register(
        yield* outside.registration(
          { activities },
          {
            slots: { Tenant: account.instance(Statechart.id(id)) },
            ...version(two),
          },
        ),
      )
      yield* e.start(pool.name, id)
      yield* e.observeLedger(pool.name, id).pipe(
        Stream.filter((l) => l.providers[0]?.ledger.entries.length === 2),
        Stream.runHead,
      )
      const pin = e.send(pool.name, id, { _tag: "Tick", by: 1 })
      yield* pin
      yield* e.start(outside.name, id)
      yield* pin
      const current = yield* e.resourceLedger(pool.name, id)
      expect(current.providers[0]?.ledger.entries.map((r) => [r.key, r.status])).toEqual([
        ["local", "Granted"],
        ["child", "Waiting"],
        ["foreign", "Waiting"],
      ])
      const prior = yield* e
        .changes(pool.name, id, { after: { seq: 1 } })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow))
      expect(Object.values(prior.snapshot.facets.providers)[0]?.ledger.entries.map((r) => r.key)).toEqual([
        "local",
        "child",
      ])
      expect(acquired).toEqual(["local"])
      yield* Deferred.succeed(local, undefined)
      yield* Deferred.await(granted)
      expect(acquired).toEqual(["local", "child"])
      yield* Deferred.succeed(release, undefined)
      yield* Deferred.await(foreign)
      expect(acquired).toEqual(["local", "child", "foreign"])
      yield* e.interrupt(outside.name, id)
      yield* Deferred.await(returned)
      expect((yield* e.resourceLedger(pool.name, id)).providers[0]?.ledger.entries).toEqual([])
      expect(released).toEqual(acquired)
      expect(grants).toEqual(acquired)
    }),
)

it.effect(
  "redrives an exhausted emit after restart under its original identity and checks row ownership",
  () =>
    Effect.gen(function* () {
      const Notice = Schema.TaggedStruct("Notice", {})
      const rules = Rules.of<typeof Notifier>()
      class Notifier extends State.Atomic<Notifier>()("Notifier") {
        static rules = rules(this, ({ entry }) => [entry().emit(Notice)])
      }
      const chart = Statechart.make(Notifier)
      const store = yield* IndexedDbStorage.make({
        database: "notifications",
        namespace: "main",
        indexedDB: new IDBFactory(),
      })
      const modes: string[] = []
      const who = { chartName: chart.name, instanceId: id }
      const deliveries: string[] = []
      const boot = BrowserStatechartEngine.layer(
        chart.toLayer(
          {
            emits: {
              Notice: ({ idempotencyKey, redelivery }) =>
                Effect.gen(function* () {
                  modes.push(redelivery)
                  deliveries.push(idempotencyKey)
                  if (deliveries.length < 3) return yield* Effect.die(new Error("Unavailable"))
                }),
            },
          },
          { redelivery: { maxAttempts: 2, schedule: () => 1 } },
        ),
        { beforeReady: Effect.void },
      ).pipe(Layer.provide(storage(store)))
      const failed = yield* Effect.gen(function* () {
        const e = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        yield* e.start(chart.name, id)
        const [row] = yield* store.listDuties(who).pipe(
          Effect.tap(() => TestClock.adjust(10)),
          Effect.repeat({ until: ([item]) => item?.status === "exhausted" }),
        )
        expect(row).toMatchObject({ attempts: 2, failures: 2 })
        expect(row!.lastError).not.toContain("Unavailable")
        const inspect: InspectRpc.Reader = IndexedDbInspect.portable(store.inspect)
        expect(yield* inspect.outboxPending(who)).toMatchObject([
          {
            chartName: chart.name,
            instanceId: id,
            id: row!.id,
            seq: 1,
            actionIndex: 0,
            destination: "Notice",
            failures: 2,
            attempts: 2,
            status: "exhausted",
            claimEpoch: null,
            lastError: JSON.parse(row!.lastError!),
          },
        ])
        expect(yield* inspect.headCheckpoint(who)).toMatchObject({
          chartName: chart.name,
          instanceId: id,
          seq: 1,
        })
        expect(yield* ops.listParked(chart.name)).toEqual([])
        return row!
      }).pipe(Effect.provide(boot, { local: true }))
      yield* Effect.gen(function* () {
        const e = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        yield* Effect.flip(ops.redriveOutbox(chart.name, "other", [failed.id]))
        yield* Effect.flip(ops.redriveOutbox(chart.name, id, [failed.id, "wrong"]))
        expect(yield* store.listDuties(who)).toEqual([failed])
        yield* ops.redriveOutbox(chart.name, id, [failed.id])
        yield* store.listDuties(who).pipe(
          Effect.tap(() => TestClock.adjust(10)),
          Effect.repeat({ until: (rows) => !rows.length }),
        )
        expect(modes).toEqual(["fresh", "reclaimed", "redriven"])
        expect(yield* ops.listParked(chart.name)).toEqual([])
        expect(yield* store.listDuties(who)).toEqual([])
        expect((yield* e.snapshot(chart.name, id)).seq).toBe(1)
        expect(deliveries).toHaveLength(3)
        expect(new Set(deliveries).size).toBe(1)
      }).pipe(Effect.provide(boot))
    }),
)

it.effect("a predecessor loses its write fence when a successor reserves the mailbox", () =>
  Effect.gen(function* () {
    const store = makeStore()
    const first = yield* makeBrowserRuntime(store)
    const second = yield* makeBrowserRuntime(store)
    const registration = yield* desk.registration()
    yield* first.driver.register(registration)
    yield* second.driver.register(registration)
    yield* first.driver.start(desk.name, id)
    const command = { _tag: "Tick", by: 1 }
    yield* second.driver.send(desk.name, id, command)
    const stale = yield* Effect.flip(first.driver.send(desk.name, id, command))
    expect(stale).toBeInstanceOf(Engine.RuntimeStopped)
    const frame = yield* second.driver.snapshot(desk.name, id)
    expect(frame.seq).toBe(2)
    expect(frame.states[0]).toMatchObject({ total: 1 })
  }),
)

it.effect("a tab that has not said hello learns which lock to wait for before the worker ends", () =>
  Effect.gen(function* () {
    const host = yield* workerFixture
    const locks = makeLocks()
    const stop = yield* Deferred.make<void>()
    const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
      generationId: generation,
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage(makeStore())))
    const fiber = yield* Effect.forkScoped(
      runResident(boot, {
        worker: host.worker,
        locks: locks.owner().locks,
        lockName: "desk",
        onRetire: Deferred.await(stop),
      }),
    )
    yield* host.attached
    const first = yield* makePage()
    host.connect(first)
    yield* first.next("Welcome")
    const late = yield* makePage()
    host.attach(late)
    yield* Deferred.succeed(stop, undefined)
    yield* late.next("Retiring")
    expect(late.greetings).toMatchObject([
      { status: "ready", lock: expect.stringMatching(/^motive-browser\/worker\//) },
    ])
    yield* Fiber.join(fiber)
  }),
)

it.effect("a worker that cannot watch a tab's lock drops the tab and says so", () =>
  Effect.gen(function* () {
    const { locks } = makeLocks().owner()
    const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
      generationId: generation,
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage(makeStore())))
    const host = yield* workerFixture
    yield* Effect.forkScoped(
      runResident(boot, {
        worker: host.worker,
        locks: {
          request: (name, options, callback) =>
            name === "tab" ? Promise.reject(new Error("Refused")) : locks.request(name, options, callback),
        },
        lockName: "desk",
      }),
    )
    yield* host.attached
    const page = yield* makePage()
    host.attach(page)
    page.send({ ...hello(page.clientId), lock: "tab" })
    yield* page.closed
    expect(page.greetings.at(-1)).toMatchObject({ status: "closing" })
  }),
)

const limitedWorker = Effect.fnUntraced(function* (
  override: (
    runtime: typeof BrowserGeneration.Service,
  ) => Partial<typeof BrowserGeneration.Service> = () => ({}),
) {
  const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
    generationId: generation,
    beforeReady: Effect.void,
  }).pipe(Layer.provide(storage(makeStore())))
  const host = yield* workerFixture
  const runtime = Context.get(yield* Layer.build(boot), BrowserGeneration)
  yield* runtime.driver.start(desk.name, id)
  const fiber = yield* Effect.forkScoped(
    runWithRuntime(
      { ...runtime, ...override(runtime) },
      {
        worker: host.worker,
        locks: makeLocks().owner().locks,
        lockName: "desk",
        maximumRequestsPerTab: 1,
        maximumStreamsPerTab: 1,
        inboxCapacity: 2,
      },
    ),
  )
  yield* host.attached
  const connect = Effect.fnUntraced(function* (clientId: string) {
    const page = yield* makePage(true, clientId)
    host.connect(page)
    yield* page.next("Welcome")
    return page
  })
  return { connect, open: host.open, fiber }
})

it.effect("reserves each tab's share before a burst reaches the shared inbox", () =>
  Effect.gen(function* () {
    const { connect } = yield* limitedWorker()
    const a = yield* connect("a")
    const b = yield* connect("b")
    const first = a.ask(snapshot)
    const excess = a.ask(snapshot)
    const other = b.ask(snapshot)
    b.send(heartbeat)
    expect(yield* a.response(excess)).toMatchObject({
      ok: false,
      error: { _tag: "RequestCapacityExceeded", capacity: 1 },
    })
    yield* b.next("HeartbeatAck")
    expect(yield* b.response(other)).toMatchObject({ ok: true })
    expect(yield* a.response(first)).toMatchObject({ ok: true })
    expect(a.closes() + b.closes()).toBe(0)
  }),
)

it.effect("a full inbox still accepts stream cancellation and returns refused reservations", () =>
  Effect.gen(function* () {
    const { connect } = yield* limitedWorker()
    const a = yield* connect("a")
    const b = yield* connect("b")
    const watch = { op: "Changes", ...target } as const
    a.stream("queued", watch)
    a.stream("extra", watch)
    const first = a.ask(snapshot)
    const refused = b.ask(snapshot)
    b.stream("full", watch)
    a.cancel("queued")
    expect(yield* a.next("StreamEnd")).toMatchObject({
      streamId: "extra",
      streamLimit: true,
      error: { _tag: "RequestCapacityExceeded", capacity: 1 },
    })
    expect(yield* b.response(refused)).toMatchObject({
      ok: false,
      error: { _tag: "RequestCapacityExceeded", capacity: 2 },
    })
    const full = yield* b.next("StreamEnd")
    expect(full).toMatchObject({ streamId: "full", error: { capacity: 2 } })
    expect(full).not.toHaveProperty("streamLimit")
    expect(yield* a.response(first)).toMatchObject({ ok: true })
    yield* b.request(snapshot)
    for (const page of [a, b]) {
      page.stream("queued", watch)
      yield* page.next("StreamFrame")
      page.cancel("queued")
      expect(page.closes()).toBe(0)
    }
  }),
)

it.effect("reconnecting after overflow interrupts the old tab's outstanding snapshot", () =>
  Effect.gen(function* () {
    const entered = yield* Queue.bounded<void>(1)
    let active = 0
    let peak = 0
    const { connect } = yield* limitedWorker(() => ({
      wireSnapshot: () =>
        Effect.gen(function* () {
          peak = Math.max(peak, ++active)
          yield* Queue.offer(entered, undefined)
          return yield* Effect.never
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              active--
            }),
          ),
        ),
    }))
    let page = yield* connect("tab")
    for (let i = 0; i < 3; i++) {
      page.ask(snapshot)
      yield* Queue.take(entered)
      expect(yield* page.failure(snapshot)).toMatchObject({ _tag: "RequestCapacityExceeded", capacity: 1 })
      const next = yield* connect("tab")
      yield* page.closed
      page = next
    }
    yield* TestClock.adjust(1)
    expect({ active, peak }).toEqual({ active: 0, peak: 1 })
  }),
)

it.effect("a reconnect cannot reuse a read or stream while its finalizer is running", () =>
  Effect.gen(function* () {
    const entered = yield* Queue.bounded<void>(2)
    const stopping = yield* Queue.bounded<void>(2)
    const release = yield* Deferred.make<void>()
    const hold = Effect.andThen(Queue.offer(entered, undefined), Effect.never).pipe(
      Effect.ensuring(Effect.andThen(Queue.offer(stopping, undefined), Deferred.await(release))),
    )
    let reads = 0
    let streams = 0
    const { connect } = yield* limitedWorker((runtime) => ({
      wireSnapshot: (who) => (++reads === 1 ? hold : runtime.wireSnapshot(who)),
      wireChanges: (who) => (++streams === 1 ? Stream.fromEffect(hold) : runtime.wireChanges(who)),
    }))
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const first = yield* connect("tab")
    const watch = { op: "Changes", ...target } as const
    first.ask(snapshot)
    first.stream("watch", watch)
    yield* Queue.take(entered)
    yield* Queue.take(entered)
    const second = yield* connect("tab")
    yield* Queue.take(stopping)
    yield* Queue.take(stopping)
    const refused = { _tag: "RequestCapacityExceeded", capacity: 1 }
    expect(yield* second.failure(snapshot)).toMatchObject(refused)
    const third = yield* connect("tab")
    third.stream("watch", watch)
    expect(yield* third.next("StreamEnd")).toMatchObject({ streamId: "watch", error: refused })
    expect(yield* third.failure(snapshot)).toMatchObject(refused)
    expect({ reads, streams }).toEqual({ reads: 1, streams: 1 })
    yield* Deferred.succeed(release, undefined)
    yield* TestClock.adjust(1)
    expect(yield* third.request(snapshot)).toMatchObject({ seq: 1 })
    third.stream("watch", watch)
    yield* third.next("StreamFrame")
  }),
)

it.effect("closing a stream keeps its place through cleanup and worker shutdown", () =>
  Effect.gen(function* () {
    const stopping = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const cleanup = Effect.andThen(Deferred.succeed(stopping, undefined), Deferred.await(release))
    const { connect, fiber } = yield* limitedWorker((runtime) => ({
      wireChanges: (who) => runtime.wireChanges(who).pipe(Stream.ensuring(cleanup)),
    }))
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const page = yield* connect("tab")
    const watch = { op: "Changes", ...target } as const
    page.stream("watch", watch)
    yield* page.next("StreamFrame")
    page.cancel("watch")
    page.stream("watch", watch)
    yield* Deferred.await(stopping)
    expect(yield* page.next("StreamEnd")).toMatchObject({
      streamId: "watch",
      error: { _tag: "RequestCapacityExceeded", capacity: 1 },
    })
    const replacement = yield* connect("tab")
    const shutdown = yield* Effect.forkChild(Fiber.interrupt(fiber))
    yield* replacement.closed
    yield* TestClock.adjust(1)
    expect(fiber.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(shutdown)
  }),
)

it.live("cancelled stream opens cannot fill the shared inbox before dispatch", () =>
  Effect.gen(function* () {
    // Hold the worker's dispatcher while the real ports deliver the entire burst.
    const held = new Set<() => void>()
    const normal = new Scheduler.MixedScheduler()
    let paused = false
    const scheduler = new Scheduler.MixedScheduler("async", (task) => {
      if (!paused) return normal.setImmediate(task)
      held.add(task)
      return () => held.delete(task)
    })
    const resume = Effect.sync(() => {
      paused = false
      for (const task of held) task()
      held.clear()
    })
    let started = 0
    const { open } = yield* limitedWorker((runtime) => ({
      wireChanges: (who) => {
        started++
        return runtime.wireChanges(who)
      },
    })).pipe(Effect.provideService(Scheduler.Scheduler, scheduler))
    const tab = Effect.fnUntraced(function* (clientId: string) {
      const { port } = open()
      const welcome = yield* Deferred.make<void>()
      const ack = yield* Deferred.make<void>()
      const reply = yield* Deferred.make<unknown>()
      port.onmessage = ({ data }) => {
        if (!record(data)) return
        if (data.kind === "Welcome") Deferred.doneUnsafe(welcome, Effect.void)
        if (data.kind === "HeartbeatAck") Deferred.doneUnsafe(ack, Effect.void)
        if (data.kind === "Response") Deferred.doneUnsafe(reply, Effect.succeed(data))
        if (data.kind === "Retiring") port.postMessage({ ...current, kind: "RetireAck" })
      }
      port.postMessage(hello(clientId))
      yield* Deferred.await(welcome)
      return { port, flushed: Deferred.await(ack), reply: Deferred.await(reply) }
    })
    const a = yield* tab("a")
    const b = yield* tab("b")
    yield* Effect.addFinalizer(() => resume)
    paused = true
    for (const streamId of ["one", "two"]) {
      a.port.postMessage({ ...current, kind: "StreamOpen", streamId, op: { op: "Changes", ...target } })
      a.port.postMessage({ ...current, kind: "StreamClose", streamId })
    }
    a.port.postMessage(heartbeat)
    yield* a.flushed
    b.port.postMessage({ ...current, kind: "Request", requestId: "read", op: snapshot })
    b.port.postMessage(heartbeat)
    yield* b.flushed
    yield* resume
    expect(yield* b.reply).toMatchObject({ requestId: "read", ok: true, value: { seq: 1 } })
    expect(started).toBe(0)
  }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
)

it.effect("a disconnected tab's admitted write still commits and occupies its place until then", () =>
  Effect.gen(function* () {
    const release = yield* Deferred.make<void>()
    const done = yield* Deferred.make<void>()
    const { connect } = yield* limitedWorker((runtime) => ({
      wireSend: (...args) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.fiber
          fiber.addObserver(() => Deferred.doneUnsafe(done, Effect.void))
          yield* Deferred.await(release)
          return yield* runtime.wireSend(...args)
        }),
    }))
    const before = yield* connect("tab")
    before.ask({ op: "Send", ...target, event: { _tag: "Tick", by: 1 } })
    const after = yield* connect("tab")
    yield* before.closed
    expect(yield* after.failure(snapshot)).toMatchObject({ _tag: "RequestCapacityExceeded", capacity: 1 })
    yield* Deferred.succeed(release, undefined)
    yield* Deferred.await(done)
    expect(yield* after.request(snapshot)).toMatchObject({ seq: 2 })
  }),
)

it.effect("a tab that connects again or goes away leaves no subscription behind", () =>
  Effect.gen(function* () {
    const store = makeStore()
    const locks = makeLocks()
    const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
      generationId: generation,
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage(store)))
    const host = yield* workerFixture
    const runtime = Context.get(yield* Layer.build(boot), BrowserGeneration)
    yield* Effect.forkScoped(
      runWithRuntime(runtime, { worker: host.worker, locks: locks.owner().locks, lockName: "desk" }),
    )
    yield* host.attached
    const tab = locks.owner()
    yield* Effect.promise(
      () =>
        new Promise<void>((ready) => {
          void tab.locks.request("tab", { mode: "exclusive" }, () => {
            ready()
            return new Promise(() => {})
          })
        }),
    )
    const pages: Page[] = []
    for (let i = 0; i < 2; i++) {
      const page = yield* makePage(true, "tab")
      pages.push(page)
      host.connect(page)
      page.send({ ...hello(page.clientId), lock: "tab" })
      yield* page.next("Welcome")
      yield* page.next("Welcome")
      yield* page.request({ op: "Start", ...target })
      page.stream("watch", { op: "Changes", ...target })
      yield* page.next("StreamFrame")
    }
    expect(pages.map((p) => p.closes())).toEqual([1, 0])
    tab.end()
    yield* pages[1]!.closed
    expect(pages.map((p) => p.listeners())).toEqual([0, 0])
  }),
)

it.effect("a heartbeat prompts a fresh scan on a built generation, then interruption drains its port", () =>
  Effect.gen(function* () {
    const store = makeStore()
    const initial = yield* Deferred.make<void>()
    const prompted = yield* Deferred.make<void>()
    let observed = false
    const instrumented: DatabaseService = {
      ...store,
      nextDutyDeadline: (name, after) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(observed ? prompted : initial, undefined)
          return yield* store.nextDutyDeadline(name, after)
        }),
    }
    const boot = BrowserStatechartEngine.layer(desk.toLayer(), {
      generationId: generation,
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage(instrumented)))
    const host = yield* workerFixture
    const tab = yield* makePage()
    const runtime = Context.get(yield* Layer.build(boot), BrowserGeneration)
    const fiber = yield* Effect.forkScoped(
      runWithRuntime(runtime, { worker: host.worker, lockName: "desk" }),
    )
    yield* host.attached
    host.connect(tab)
    yield* tab.next("Welcome")
    yield* Deferred.await(initial)
    observed = true
    tab.send(heartbeat)
    yield* tab.next("HeartbeatAck")
    yield* Deferred.await(prompted)
    yield* Fiber.interrupt(fiber)
    yield* tab.next("Retiring")
    expect(tab.closes()).toBe(1)
  }),
)

it("requires an open registration layer and an explicit beforeReady effect", () => {
  // @ts-expect-error A closed layer cannot install bindings into this generation.
  const closed = BrowserStatechartEngine.layer(Layer.empty, { beforeReady: Effect.void })
  // @ts-expect-error The generation owner must choose its final readiness barrier.
  const omitted = BrowserStatechartEngine.layer(desk.toLayer(), {})
  expect(Layer.isLayer(closed) && Layer.isLayer(omitted)).toBe(true)
})

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

it.effect("bounds unary reads at a future worker position while a subscription keeps waiting", () =>
  Effect.gen(function* () {
    const surface = View.make(desk).withView(
      "total",
      desk.select(
        Query.gen(function* () {
          return (yield* Desk).total
        }),
      ),
      {
        schema: Schema.Int,
        error: Schema.Never,
      },
    )
    const { driver } = yield* BrowserGeneration
    yield* driver.start(desk.name, id)
    const after = { chart: desk.name, instance: id, seq: 2 }
    const read = yield* Effect.forkScoped(driver.readView(surface, id, "total", { after }), {
      startImmediately: true,
    })
    const observed = yield* Effect.forkScoped(
      Stream.runHead(driver.observeView(surface, id, "total", { after })),
    )
    yield* TestClock.adjust(99)
    expect(read.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(1)
    expect(yield* Effect.flip(Fiber.join(read))).toMatchObject({ _tag: "PositionMismatch", floor: 2 })
    expect(observed.pollUnsafe()).toBeUndefined()
    yield* driver.send(desk.name, id, { _tag: "Tick", by: 1 })
    expect(Option.getOrThrow(yield* Fiber.join(observed)).position).toEqual(after)
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(desk.toLayer(), {
        beforeReady: Effect.void,
        readAfterTimeoutMillis: 100,
      }).pipe(Layer.provide(storage(makeStore()))),
    ),
  ),
)

it.effect("accepts an explicitly undefined optional field on a worker command", () =>
  Effect.gen(function* () {
    const { driver } = yield* BrowserGeneration
    yield* driver.start(desk.name, id)
    const result = yield* driver.send(desk.name, id, Tick.make({ by: 1, note: undefined }))
    expect(result.outcome).toBe("Handled")
  }).pipe(Effect.provide(live(makeStore()))),
)

import { expect, it } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Fiber, Option } from "effect"
import { IDBCursor, IDBFactory, IDBKeyRange } from "fake-indexeddb"
import { vi } from "vitest"
import { Engine, ResourceProtocol } from "@radiantops/motive/driver"
import * as IndexedDbDatabase from "../src/IndexedDbDatabase.js"
import { tables } from "../src/IndexedDbSchema.js"
import * as IndexedDbStore from "../src/IndexedDbStore.js"
import * as IndexedDbStorage from "../src/IndexedDbStorage.js"
import * as IndexedDbInspect from "../src/IndexedDbInspect.js"
import {
  BrowserInspect,
  IndexedDbStorageService,
  IndexedDbStoreAccessError,
  IndexedDbStoreShapeError,
  type DutyEnqueue,
  type Grant,
  type ParkIncidentRow,
  type StepCommitInput,
  type Target,
} from "../src/StorageContract.js"

const target = { chartName: "Ticket", instanceId: "42" }
const child = { chartName: "Worker", instanceId: "child-first" }
const descendant = { chartName: "Task", instanceId: "child-second" }
const database = "orders"
const namespace = "drafts"
const { SCHEMA_VERSION } = IndexedDbStore
const emptyPool = JSON.stringify({ entries: [], retention: [] })
const birth = {
  ...child,
  parentChartName: target.chartName,
  parentInstanceId: target.instanceId,
  siteId: "children",
  memberKey: null,
  generation: "g",
  attempt: 1,
  parentSeq: 1,
  inputJson: "{}",
  ancestryJson: "[]",
  delegationsJson: "[]",
  createdAt: 10,
}
const digest = "a".repeat(64)
const otherDigest = "b".repeat(64)

interface Trace {
  readonly mode: IDBTransactionMode
  readonly durability: IDBTransactionDurability
  readonly stores: string[]
  outcome: "open" | "complete" | "abort"
}

// Observe the actual connection, including whether the caller resumed before
// the transaction's terminal event. Each test owns its factory and its data.
class Factory extends IDBFactory {
  readonly trace: Trace[] = []
  override open(name: string, version?: number) {
    const request = super.open(name, version)
    request.addEventListener("success", () => {
      const db = request.result
      const transaction = db.transaction.bind(db)
      db.transaction = (names, mode, options) => {
        const tx = transaction(names, mode, options)
        const record: Trace = {
          mode: tx.mode,
          durability: tx.durability,
          stores: Array.from(tx.objectStoreNames),
          outcome: "open",
        }
        this.trace.push(record)
        tx.addEventListener("complete", () => {
          record.outcome = "complete"
        })
        tx.addEventListener("abort", () => {
          record.outcome = "abort"
        })
        return tx
      }
    })
    return request
  }
}

function config() {
  return { database, namespace, indexedDB: new Factory() }
}

function step(grant: Grant, seq: number, extra: Partial<StepCommitInput> = {}): StepCommitInput {
  const target = { chartName: grant.chartName, instanceId: grant.instanceId }
  return {
    target,
    epoch: grant.epoch,
    previousSeq: seq - 1,
    status: "running",
    headJson: JSON.stringify({ status: "Running", seq }),
    through: seq,
    step: {
      ...target,
      seq,
      occurredAt: seq * 10,
      eventJson: "{}",
      provenanceJson: '{"_tag":"ExternalAdmission","admissionId":"test"}',
      traceJson: "[]",
      undoJson: "[]",
    },
    putMembers: [
      { mountId: "editor", memberKey: JSON.stringify("one"), memberJson: JSON.stringify({ seq }) },
    ],
    removeMembers: [],
    ...extra,
  }
}

function duty(id: string, actionIndex: number, overrides: Partial<DutyEnqueue> = {}): DutyEnqueue {
  return {
    ...target,
    id,
    seq: 1,
    actionIndex,
    kind: "Emit",
    source: "Step",
    destination: "notifications",
    lane: null,
    payloadJson: "{}",
    nextDeliverAt: 0,
    ...overrides,
  }
}

function receipt(seq: number, key = "submit", expiresAt?: number) {
  return Engine.CommandReceipt.make({
    outcome: "Handled",
    address: "Draft/Save",
    key,
    contentDigest: digest,
    position: { chart: target.chartName, instance: target.instanceId, seq },
    ...(expiresAt === undefined ? {} : { expiresAt }),
  })
}

function incident(incidentId: string, seq = 1): ParkIncidentRow {
  return { ...target, incidentId, seq, occurredAt: 150, causeJson: "[]" }
}

function edge(who: Target, parent: Target) {
  return { ...who, parentChartName: parent.chartName, parentInstanceId: parent.instanceId, open: true }
}

function rawAll(handle: IndexedDbDatabase.Service, store: string) {
  return IndexedDbDatabase.transaction(
    handle,
    [store],
    "readonly",
    "strict",
    (tx) => IndexedDbDatabase.request(tx.objectStore(store).getAll()),
    (cause) => IndexedDbDatabase.accessError({ database, namespace }, "fixture", "ReadFailed", cause),
  )
}

function rawPut(handle: IndexedDbDatabase.Service, store: string, value: unknown) {
  return IndexedDbDatabase.transaction(
    handle,
    [store],
    "readwrite",
    "strict",
    function* (tx) {
      yield* IndexedDbDatabase.request(tx.objectStore(store).put(value))
    },
    (cause) => IndexedDbDatabase.accessError({ database, namespace }, "fixture", "WriteFailed", cause),
  )
}

function removeDatabase(indexedDB: IDBFactory) {
  return Effect.callback<void, IndexedDbStoreAccessError>((resume) => {
    const request = indexedDB.deleteDatabase(database)
    request.onblocked = () =>
      resume(Effect.fail(IndexedDbDatabase.accessError({ database, namespace }, "delete", "Blocked")))
    request.onerror = () =>
      resume(Effect.fail(IndexedDbDatabase.accessError({ database, namespace }, "delete", "DeleteFailed")))
    request.onsuccess = () => resume(Effect.void)
  })
}

for (const durability of ["strict", "relaxed"] as const) {
  it.effect(
    "commits once and rolls back a late unique-index failure with " + durability + " durability",
    () =>
      Effect.gen(function* () {
        const options = { ...config(), durability, retention: 1 }
        const { trace } = options.indexedDB
        yield* Effect.scoped(
          Effect.gen(function* () {
            const store = yield* IndexedDbStorage.make(options)
            const grant = yield* store.reserve(target)
            trace.length = 0
            yield* store.commitStep(
              step(grant, 1, {
                duties: [duty("first", 0)],
                lineageJson: '["root"]',
                birthDigest: digest,
              }),
            )
            expect(trace).toHaveLength(1)
            expect(trace[0]).toMatchObject({ mode: "readwrite", durability, outcome: "complete" })
            expect(trace[0]?.stores).toEqual(
              expect.arrayContaining([
                "heads",
                "steps",
                "members",
                "receipts",
                "duties",
                "births",
                "ownership",
                "provider_ledgers",
                "provider_obligations",
                "publication_obligations",
              ]),
            )
            const [claim] = yield* store.claimDuties(grant, 0)
            expect(claim?.attempts).toBe(1)
            const before = yield* store.head(target)
            for (const duplicate of [duty("second", 2, { seq: 2 }), duty("different", 1, { seq: 2 })]) {
              trace.length = 0
              const failure = yield* Effect.flip(
                store.commitStep(
                  step(grant, 2, {
                    consumeDuty: { id: "first", epoch: grant.epoch, attempt: 1 },
                    removeMembers: [{ mountId: "editor", memberKey: JSON.stringify("one") }],
                    putMembers: [{ mountId: "new", memberKey: "two", memberJson: "{}" }],
                    receipt: receipt(2),
                    duties: [duty("second", 1, { seq: 2 }), duplicate],
                    ownership: [edge(child, target)],
                  }),
                ),
              )
              expect(failure).toMatchObject({
                _tag: "StorageError",
                operation: "commitStep",
                phase: "BeforeCommit",
              })
              expect(failure.evidence).toHaveLength(1)
              expect(trace).toHaveLength(1)
              expect(trace[0]).toMatchObject({ mode: "readwrite", durability, outcome: "abort" })
              expect(yield* store.head(target)).toEqual(before)
              expect((yield* store.stepsRange(target, 1, 10)).map((row) => row.seq)).toEqual([1])
              expect(yield* store.members(target)).toEqual([{ ...target, ...step(grant, 1).putMembers[0] }])
              expect(yield* store.listDuties(target)).toEqual([claim])
              expect(yield* store.ownership(child)).toBeUndefined()
              expect(yield* store.lookupReceipt(target, "Draft/Save", "submit", digest, 0)).toBeUndefined()
            }
          }),
        )
        const reopened = yield* IndexedDbStorage.make(options)
        const [latest] = yield* reopened.stepsDesc(target, 1, 100, 1)
        expect(latest?.seq).toBe(1)
        expect(yield* reopened.head(target)).toMatchObject({
          seq: latest?.seq,
          through: 1,
          birthDigest: digest,
          lineageJson: '["root"]',
        })
      }),
  )
}

it.effect("rejects a stale epoch at the same sequence and a stale sequence in the current epoch", () =>
  Effect.gen(function* () {
    const options = config()
    const first = yield* IndexedDbStorage.make(options)
    const second = yield* IndexedDbStorage.make(options)
    const old = yield* first.reserve(target)
    yield* first.commitStep(step(old, 1))
    const grant = yield* second.reserve(target)
    expect(grant.epoch).toBe(old.epoch + 1)
    const staleEpoch = yield* Effect.exit(first.commitStep(step(old, 2)))
    expect(staleEpoch._tag).toBe("Failure")
    if (Exit.isFailure(staleEpoch)) {
      expect(Option.getOrThrow(Cause.findErrorOption(staleEpoch.cause))).toMatchObject({
        _tag: "StorageError",
        operation: "StaleEpochOrSequence",
        phase: "BeforeCommit",
        evidence: [{ kind: "Fail", index: 0 }],
      })
    }
    yield* second.commitStep(step(grant, 2))
    for (const invalid of [step(grant, 2), step(grant, 4, { previousSeq: 2 }), step(grant, 4)]) {
      expect(yield* Effect.flip(first.commitStep(invalid))).toMatchObject({
        operation: "StaleEpochOrSequence",
      })
    }
    const race = yield* Effect.all(
      [Effect.exit(first.commitStep(step(grant, 3))), Effect.exit(second.commitStep(step(grant, 3)))],
      { concurrency: "unbounded" },
    )
    expect(race.filter(Exit.isSuccess)).toHaveLength(1)
    expect((yield* first.stepsRange(target, 1, 4)).map((row) => row.seq)).toEqual([1, 2, 3])
    expect((yield* second.head(target))?.seq).toBe(3)
  }),
)

it.effect("checks child and ancestor ownership through park and closure, allowing owed cancellation", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorage.make(config())
    const root = yield* store.reserve(target)
    const worker = yield* store.reserve(child)
    const task = yield* store.reserve(descendant)
    expect(yield* Effect.flip(store.commitStep(step(worker, 1)))).toMatchObject({
      operation: "OwnershipFenceClosed",
    })
    yield* store.commitStep(step(root, 1, { births: [birth], ownership: [edge(child, target)] }))
    expect(yield* store.birth(child)).toEqual(birth)
    yield* store.commitStep(step(worker, 1, { ownership: [edge(descendant, child)] }))
    yield* store.commitStep(step(task, 1))
    yield* store.commitPark({ target, epoch: root.epoch, incident: incident("blocked"), duties: [] })
    expect(yield* Effect.flip(store.commitStep(step(task, 2)))).toMatchObject({
      operation: "OwnershipFenceClosed",
    })
    expect(yield* store.setResolving(target, root.epoch, "blocked", null, true)).toBe(true)
    yield* store.commitStep(step(root, 2, { closeOwnership: [child] }))
    expect(yield* store.ownership(child)).toEqual({ ...edge(child, target), open: false })
    for (const grant of [task, worker]) {
      expect(yield* Effect.flip(store.commitStep(step(grant, 2)))).toMatchObject({
        operation: "OwnershipFenceClosed",
      })
      yield* store.commitStep(step(grant, 2, { status: "cancelled" }))
    }
    expect((yield* store.head(child))?.status).toBe("cancelled")
  }),
)

it.effect(
  "refuses a child's first step from an input that its birth no longer holds, unless it cancels",
  () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorage.make(config())
      const root = yield* store.reserve(target)
      const worker = yield* store.reserve(child)
      yield* store.commitStep(step(root, 1, { births: [birth], ownership: [edge(child, target)] }))
      const first = step(worker, 1, { birthDigest: otherDigest })
      expect(yield* Effect.flip(store.commitStep(first))).toMatchObject({
        operation: "StaleEpochOrSequence",
      })
      // A child that never runs does not use its input.
      yield* store.commitStep({ ...first, status: "cancelled" })
      expect(yield* store.head(child)).toMatchObject({ seq: 1, status: "cancelled" })
    }),
)

it.effect(
  "a redriven machine saves a step only if each parked ancestor is redriven and none has ended",
  () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorage.make(config())
      const root = yield* store.reserve(target)
      const worker = yield* store.reserve(child)
      const task = yield* store.reserve(descendant)
      yield* store.commitStep(step(root, 1, { ownership: [edge(child, target)] }))
      yield* store.commitStep(step(worker, 1, { ownership: [edge(descendant, child)] }))
      yield* store.commitStep(step(task, 1))
      const fence = { target, sourceSeq: 1, migrationId: "next", epoch: "upgrade" }
      yield* store.migration!.reserve([fence], 10)
      for (const { epoch, ...target } of [root, worker, task])
        yield* store.commitPark({
          target,
          epoch,
          incident: { ...incident("blocked"), ...target },
          duties: [],
        })
      const redrive = (grant: Grant) => store.setResolving(grant, grant.epoch, "blocked", "retry")
      const refused = (seq: number, operation: string) =>
        Effect.map(Effect.flip(store.commitStep(step(task, seq))), (error) =>
          expect(error).toMatchObject({ operation }),
        )
      yield* redrive(root)
      yield* redrive(worker)
      // This step belongs to no redrive.
      yield* refused(2, "OwnershipFenceClosed")
      yield* redrive(task)
      yield* refused(2, "MigrationFenceActive")
      yield* store.migration!.abort("upgrade", 20)
      yield* store.commitStep(step(task, 2))
      // The root ends while its redrive is open.
      yield* store.commitStep(step(root, 2, { status: "done", closeOwnership: [child] }))
      expect(yield* store.head(target)).toMatchObject({ status: "parked", resolving: "retry" })
      yield* refused(3, "OwnershipFenceClosed")
    }),
)

for (const [size, result] of [
  ["small", "7"],
  ["large, separate", JSON.stringify("7".repeat(2000))],
] as const)
  it.effect(
    `only the exact due retention and its matching settlement can cross a closed child edge, with a ${size} result`,
    () =>
      Effect.gen(function* () {
        const store = yield* IndexedDbStorage.make(config())
        const root = yield* store.reserve(target)
        const worker = yield* store.reserve(child)
        yield* store.commitStep(step(root, 1, { ownership: [edge(child, target)] }))
        const providerId = "documents"
        const keyId = '$"v7"'
        const generation = "original"
        const head = { status: "Done", result: JSON.parse(result), providers: { [providerId]: 1 } }
        const item = { key: "v7", keyId, generation, deadline: 20, detached: true }
        const ledger = {
          capacity: null,
          next: 1,
          exclusive: false,
          classes: [],
          policy: { _tag: "fifo" },
          entries: [],
          retention: [item],
          open: false,
          profile: null,
        }
        const previous = {
          ...child,
          providerId,
          revision: 1,
          ledgerJson: JSON.stringify(ledger),
          updatedAt: 10,
        }
        const owed = {
          ...child,
          providerId,
          obligationId: keyId,
          kind: "Retention" as const,
          nextDeliverAt: 20,
          payloadJson: JSON.stringify({ generation, keyId }),
        }
        yield* store.commitStep(
          step(worker, 1, {
            status: "done",
            headJson: JSON.stringify(head),
            putMembers: [],
            providerLedgers: [previous],
            putObligations: [owed],
          }),
        )
        yield* store.commitStep(step(root, 2, { closeOwnership: [child] }))

        const next = {
          ...previous,
          revision: 2,
          updatedAt: 20,
          ledgerJson: JSON.stringify({ ...ledger, next: ledger.next + 1, retention: [] }),
        }
        const id = ResourceProtocol.commit(child, 2, 0).id
        const expire = (grant: string, order = ledger.next) => {
          const payloadJson = JSON.stringify({
            kind: "Settlement",
            provider: providerId,
            operation: {
              _tag: "Expire",
              provider: providerId,
              owner: providerId,
              key: item.key,
              order,
              keyId,
              profile: null,
              path: [],
              grant: { id: grant, arming: grant, attempt: 2 },
            },
          })
          return step(worker, 2, {
            status: "done",
            headJson: JSON.stringify({ ...head, providers: { [providerId]: 2 } }),
            step: { ...step(worker, 2).step, eventJson: '{"_tag":"Expire"}' },
            through: 1,
            putMembers: [],
            providerLedgers: [next],
            deleteObligations: [{ providerId, obligationId: keyId }],
            duties: [
              duty(id, 0, { ...child, seq: 2, kind: "Expire", destination: providerId, payloadJson }),
            ],
            putObligations: [
              {
                ...child,
                providerId,
                obligationId: id,
                kind: "Settlement",
                nextDeliverAt: null,
                payloadJson,
              },
            ],
          })
        }
        const exact = expire(generation)
        for (const invalid of [
          expire("superseded"),
          expire(generation, ledger.next + 1),
          { ...exact, step: { ...exact.step, occurredAt: 19 } },
          { ...exact, headJson: exact.headJson.replace('"result":' + result, '"result":8') },
          { ...exact, deleteObligations: [] },
          { ...exact, deleteObligations: [{ providerId, obligationId: "missing" }] },
          { ...exact, providerLedgers: [{ ...next, revision: 3 }] },
          { ...exact, providerLedgers: [{ ...next, ledgerJson: previous.ledgerJson }] },
          {
            ...exact,
            providerLedgers: [{ ...next, ledgerJson: JSON.stringify({ ...ledger, retention: [] }) }],
          },
          { ...exact, putObligations: [] },
          { ...exact, duties: [...exact.duties!, duty("extra", 1, child)] },
          { ...exact, putMembers: step(worker, 2).putMembers },
        ])
          expect(yield* Effect.flip(store.commitStep(invalid))).toMatchObject({
            operation: "OwnershipFenceClosed",
          })
        expect(yield* store.providerObligations(providerId)).toEqual([owed])
        expect(yield* store.listDuties(child)).toEqual([])
        expect((yield* store.head(child))?.seq).toBe(1)
        yield* store.commitStep(exact)
        expect(yield* store.providerObligations(providerId)).toEqual(exact.putObligations)
        expect(yield* store.listDuties(child)).toMatchObject([{ id, kind: "Expire" }])
      }),
  )

it.effect("keeps keyed replay, conflict and permanent expiry distinct after pruning and reopening", () =>
  Effect.gen(function* () {
    const options = { ...config(), retention: 0 }
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    const saved = receipt(1, "é", 50)
    yield* store.commitStep(step(grant, 1, { receipt: saved }))
    expect(yield* store.stepsRange(target, 1, 5)).toEqual([])
    expect(yield* store.lookupReceipt(target, saved.address, saved.key, digest, 49)).toEqual(saved)
    expect(yield* store.lookupReceipt(target, saved.address, "e\u0301", digest, 49)).toBeUndefined()
    expect(yield* store.lookupReceipt(target, "Other/Save", saved.key, digest, 49)).toBeUndefined()
    const conflict = yield* store.lookupReceipt(target, saved.address, saved.key, otherDigest, 49)
    expect(conflict).toBeInstanceOf(Engine.Conflict)
    expect(yield* store.lookupReceipt(target, saved.address, saved.key, otherDigest, 50)).toBeInstanceOf(
      Engine.ReceiptExpired,
    )
    const reopened = yield* IndexedDbStorage.make(options)
    expect(yield* reopened.lookupReceipt(target, saved.address, saved.key, digest, 1)).toBeInstanceOf(
      Engine.ReceiptExpired,
    )
    expect(
      yield* Effect.flip(reopened.commitStep(step(grant, 2, { receipt: receipt(2, saved.key) }))),
    ).toBeInstanceOf(Engine.StorageError)
    expect((yield* reopened.head(target))?.seq).toBe(1)
    yield* reopened.validate
  }),
)

it.effect(
  "retains the newest steps independently of members, receipts, duties and provider obligations",
  () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorage.make({ ...config(), retention: 2 })
      const grant = yield* store.reserve(target)
      const ledger = {
        ...target,
        providerId: "documents",
        revision: 1,
        ledgerJson: emptyPool,
        updatedAt: 10,
      }
      const base = { ...target, providerId: ledger.providerId, payloadJson: "{}" }
      const early = { ...base, obligationId: "a", kind: "Retention" as const, nextDeliverAt: 50 }
      const late = { ...early, obligationId: "b" }
      const idle = { ...early, obligationId: "c", nextDeliverAt: null }
      const publish = { ...base, obligationId: "publish", path: "head", keyId: "draft" }
      yield* store.commitStep(
        step(grant, 1, {
          receipt: receipt(1),
          duties: [duty("publish", 0)],
          providerLedgers: [ledger],
          putObligations: [idle, late, early],
          putPublications: [publish],
        }),
      )
      yield* store.commitStep(step(grant, 2))
      yield* store.commitStep(
        step(grant, 3, {
          removeMembers: [{ mountId: "editor", memberKey: JSON.stringify("one") }],
          putMembers: [],
        }),
      )
      expect((yield* store.stepsRange(target, 1, 10)).map((row) => row.seq)).toEqual([2, 3])
      expect((yield* store.stepsDesc(target, 1, 3, 1)).map((row) => row.seq)).toEqual([3])
      expect(yield* store.stepsRange(target, 4, 3)).toEqual([])
      expect(yield* store.members(target)).toEqual([])
      expect(yield* store.lookupReceipt(target, "Draft/Save", "submit", digest, 1000)).toEqual(receipt(1))
      expect(yield* store.listDuties(target)).toHaveLength(1)
      expect(yield* store.providerLedgers(target)).toEqual([ledger])
      expect(yield* store.providerLedger(ledger.providerId)).toEqual(ledger)
      expect(yield* store.providerObligations(ledger.providerId)).toEqual([early, late, idle])
      expect(yield* store.dueObligations(49)).toEqual([])
      expect(yield* store.dueObligations(50, 1)).toEqual([early])
      expect(yield* store.dueObligations(50)).toEqual([early, late])
      expect(yield* store.publicationObligations(ledger.providerId)).toEqual([publish])
      yield* store.validate
      yield* store.commitStep(
        step(grant, 4, {
          providerLedgers: [{ ...ledger, revision: 2 }],
          deleteObligations: [early],
          deletePublications: [publish],
        }),
      )
      expect(yield* store.dueObligations(1000)).toEqual([late])
      expect(yield* store.publicationObligations(ledger.providerId)).toEqual([])
      expect((yield* store.providerLedger(ledger.providerId))?.revision).toBe(2)
    }),
)

it.effect("refuses unavailable IndexedDB, invalid configuration and synchronous open failures", () =>
  Effect.gen(function* () {
    const options = config()
    for (const bad of [{ database: "" }, { namespace: "" }, { retention: -1 }]) {
      expect(yield* Effect.flip(IndexedDbStorage.make({ ...options, ...bad }))).toBeInstanceOf(
        IndexedDbStoreAccessError,
      )
    }
    vi.stubGlobal("indexedDB", undefined)
    try {
      expect(yield* Effect.flip(IndexedDbStorage.make({ database, namespace }))).toMatchObject({
        _tag: "IndexedDbStoreAccessError",
        reason: "IndexedDBUnavailable",
      })
      expect(yield* Effect.flip(IndexedDbStore.validateNamespace(database, namespace))).toMatchObject({
        _tag: "IndexedDbStoreAccessError",
        reason: "IndexedDBUnavailable",
      })
      vi.stubGlobal("indexedDB", {})
      expect(yield* Effect.flip(IndexedDbStorage.make({ database, namespace }))).toMatchObject({
        _tag: "IndexedDbStoreAccessError",
        reason: "IndexedDBUnavailable",
      })
    } finally {
      vi.unstubAllGlobals()
    }
    const locked = new IDBFactory()
    locked.open = () => {
      throw new DOMException("Unavailable", "SecurityError")
    }
    expect(
      yield* Effect.flip(IndexedDbStorage.make({ database, namespace, indexedDB: locked })),
    ).toMatchObject({
      _tag: "IndexedDbStoreAccessError",
      reason: "OpenFailed",
      evidence: [{ kind: "Fail", index: 0 }],
    })
    expect(
      yield* Effect.flip(IndexedDbStore.validateNamespace(database, namespace, { indexedDB: locked })),
    ).toBeInstanceOf(IndexedDbStoreAccessError)
    expect(yield* Effect.promise(() => options.indexedDB.databases())).toEqual([])
  }),
)

it.effect("fails a blocked open and aborts its late upgrade without leaking a connection", () =>
  Effect.gen(function* () {
    const options = config()
    const blocker = yield* IndexedDbDatabase.make({ ...options, version: SCHEMA_VERSION })
    blocker.db.onversionchange = null
    let upgraded = false
    try {
      const error = yield* Effect.flip(
        IndexedDbDatabase.make({
          ...options,
          version: SCHEMA_VERSION + 1,
          onUpgrade: () => {
            upgraded = true
          },
        }),
      )
      expect(error).toMatchObject({
        _tag: "IndexedDbStoreAccessError",
        operation: "open",
        reason: "Blocked",
      })
    } finally {
      blocker.close()
    }
    const probe = yield* IndexedDbDatabase.openExisting(options)
    expect(upgraded).toBe(false)
    expect(probe.db.version).toBe(SCHEMA_VERSION)
    yield* removeDatabase(options.indexedDB)
    expect(probe.closed).toBe(true)
  }),
)

it.effect(
  "closes on version change, deletion and scope release, and types failures on retired handles",
  () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      yield* store.reserve(target)
      const next = yield* IndexedDbDatabase.make({ ...options, version: SCHEMA_VERSION + 1 })
      expect(next.db.version).toBe(SCHEMA_VERSION + 1)
      expect(yield* Effect.flip(store.reserve(target))).toMatchObject({
        _tag: "StorageError",
        operation: "reserve",
        phase: "BeforeCommit",
        evidence: [{ kind: "Fail", index: 0 }],
      })
      expect(yield* Effect.flip(store.inspect.headCheckpoint(target))).toMatchObject({
        _tag: "StorageError",
        operation: "headCheckpoint",
        phase: "Read",
      })
      expect(yield* Effect.flip(IndexedDbStorage.make(options))).toBeInstanceOf(IndexedDbStoreAccessError)
      yield* removeDatabase(options.indexedDB)
      expect(next.closed).toBe(true)
      const handle = yield* IndexedDbDatabase.IndexedDbDatabase.pipe(
        Effect.provide(
          IndexedDbDatabase.layer({
            ...options,
            version: SCHEMA_VERSION,
            onUpgrade: IndexedDbStore.createStores,
          }),
        ),
      )
      expect(handle.closed).toBe(true)
      yield* removeDatabase(options.indexedDB)
    }),
)

it.effect(
  "probes an absent database without creating it and names missing stores or mismatched indexes",
  () =>
    Effect.gen(function* () {
      const options = config()
      const validate = IndexedDbStore.validateNamespace(database, namespace, options)
      expect(yield* Effect.flip(validate)).toMatchObject({
        _tag: "IndexedDbStoreShapeError",
        reason: "DatabaseMissing",
      })
      expect(yield* Effect.promise(() => options.indexedDB.databases())).toEqual([])
      yield* IndexedDbDatabase.make({ ...options, version: SCHEMA_VERSION })
      expect(yield* Effect.flip(validate)).toMatchObject({
        _tag: "IndexedDbStoreShapeError",
        store: "heads",
        reason: "MissingStore",
      })
      yield* removeDatabase(options.indexedDB)
      for (const reason of ["MissingIndex", "InvalidIndex"]) {
        yield* IndexedDbDatabase.make({
          ...options,
          version: SCHEMA_VERSION,
          onUpgrade: (db, tx) => {
            IndexedDbStore.createStores(db)
            const duties = tx.objectStore("duties")
            duties.deleteIndex("by_position")
            if (reason === "InvalidIndex") duties.createIndex("by_position", ["namespace", "seq"])
          },
        })
        expect(yield* Effect.flip(validate)).toMatchObject({
          _tag: "IndexedDbStoreShapeError",
          store: "duties",
          index: "by_position",
          reason,
        })
        yield* removeDatabase(options.indexedDB)
      }
      yield* IndexedDbDatabase.make({
        ...options,
        version: SCHEMA_VERSION,
        onUpgrade: (db) => {
          IndexedDbStore.createStores(db)
          db.deleteObjectStore("heads")
          db.createObjectStore("heads", { keyPath: ["namespace", "chartName"] })
        },
      })
      expect(yield* Effect.flip(validate)).toMatchObject({
        _tag: "IndexedDbStoreShapeError",
        store: "heads",
        reason: "InvalidPrimaryKey",
      })
    }),
)

it.effect("validates only the selected namespace and leaves corrupt neighbors unchanged", () =>
  Effect.gen(function* () {
    const options = config()
    const good = yield* IndexedDbStorage.make(options)
    const bad = yield* IndexedDbStorage.make({ ...options, namespace: "drafts-other" })
    const raw = yield* IndexedDbDatabase.openExisting(options)
    expect(Array.from(raw.db.objectStoreNames)).toEqual([...IndexedDbStore.storeNames].sort())
    expect(raw.db.objectStoreNames).toHaveLength(20)
    for (const store of [good, bad]) {
      const grant = yield* store.reserve(target)
      yield* store.commitStep(
        step(grant, 1, {
          duties: [duty("same-id", 0)],
          receipt: receipt(1),
          ownership: [edge(child, target)],
        }),
      )
      yield* store.validate
    }
    const before = yield* good.head(target)
    const other = (yield* rawAll(raw, "heads")).find((row) => row.namespace === bad.namespace)
    for (const damage of [{ seq: -1 }, { epoch: 0 }, { startId: false }]) {
      yield* rawPut(raw, "heads", { ...other, ...damage })
      const offset = options.indexedDB.trace.length
      expect((yield* Effect.exit(good.validate))._tag).toBe("Success")
      expect(options.indexedDB.trace.slice(offset)).toMatchObject([
        { mode: "readonly", outcome: "complete" },
      ])
      const error = yield* Effect.flip(bad.validate)
      expect(error).toBeInstanceOf(IndexedDbStoreShapeError)
      expect(error).toMatchObject({ store: "heads", namespace: bad.namespace, reason: "InvalidRecord" })
      expect(yield* Effect.flip(bad.head(target))).toMatchObject({ _tag: "StorageError", phase: "Read" })
      expect(yield* good.head(target)).toEqual(before)
    }
    yield* rawPut(raw, "heads", other)
    yield* rawPut(raw, "receipts", {
      ...target,
      namespace: bad.namespace,
      address: "Draft/Save",
      key: "submit",
      contentDigest: digest,
      positionSeq: null,
      expiresAt: null,
    })
    yield* good.validate
    expect(yield* Effect.flip(bad.validate)).toMatchObject({
      _tag: "IndexedDbStoreShapeError",
      store: "receipts",
    })
    expect(yield* bad.lookupReceipt(target, "Draft/Save", "submit", digest, 0)).toBeInstanceOf(
      Engine.ReceiptExpired,
    )
    yield* bad.validate
    expect(yield* good.lookupReceipt(target, "Draft/Save", "submit", digest, 0)).toEqual(receipt(1))
    yield* rawPut(raw, "ownership", { ...edge(child, target), namespace: bad.namespace, open: 1 })
    expect(yield* Effect.flip(bad.validate)).toMatchObject({ store: "ownership" })
    yield* good.validate
    expect(yield* good.ownership(child)).toEqual(edge(child, target))
    expect((yield* good.listDuties(target)).map((row) => row.id)).toEqual(["same-id"])
  }),
)

// Another tab can delete the database or upgrade it, and the browser can take it away.
for (const cause of ["deleted", "closed", "upgraded"])
  it.effect(`a store says so when its database is ${cause}`, () =>
    Effect.gen(function* () {
      const options = config()
      const opened: IDBDatabase[] = []
      const { indexedDB } = options
      const open = indexedDB.open.bind(indexedDB)
      indexedDB.open = (name, version) => {
        const request = open(name, version)
        request.addEventListener("success", () => opened.push(request.result))
        return request
      }
      const store = yield* IndexedDbStorage.make(options)
      const closed = yield* Effect.forkChild(store.closed!)
      if (cause === "deleted") indexedDB.deleteDatabase(database)
      else if (cause === "upgraded") open(database, SCHEMA_VERSION + 1)
      else for (const db of opened) db.onclose?.(new Event("close"))
      yield* Fiber.join(closed)
    }),
  )

// An earlier release drops a field that it does not know when it writes the row again.
// Once a release has this version, change the list only together with SCHEMA_VERSION.
it("a saved row gets no new field without a new database version", () => {
  const fields = Object.entries(tables).map(([name, table]) => name + ": " + table.fields.join(" "))
  expect({ version: SCHEMA_VERSION, fields }).toEqual({
    version: 9,
    fields: [
      "heads: chartName instanceId seq epoch startId status manifestDigest bodyJson fieldsJson updatedAt birthDigest incidentId resolving through",
      "head_fields: chartName instanceId digest valueJson",
      "manifests: digest manifestJson",
      "members: chartName instanceId mountId memberKey bodyJson fieldsJson",
      "member_fields: chartName instanceId mountId memberKey digest valueJson",
      "steps: chartName instanceId seq occurredAt eventJson provenanceJson traceJson rules undoJson",
      "receipts: chartName instanceId address key contentDigest positionSeq expiresAt",
      "migration_fences: chartName instanceId rootChartName rootInstanceId sourceSeq epoch migrationId status createdAt updatedAt",
      "migration_receipts: chartName instanceId epoch migrationId sourceSeq seq committedAt",
      "duties: chartName instanceId id seq actionIndex kind source destination lane payloadJson status failures confirmedPublication redriven lastError attempts claimEpoch nextDeliverAt",
      "births: chartName instanceId parentChartName parentInstanceId siteId memberKey generation attempt parentSeq inputJson ancestryJson delegationsJson createdAt",
      "ownership: chartName instanceId parentChartName parentInstanceId open",
      "provider_ledgers: chartName instanceId providerId",
      "provider_entries: chartName instanceId providerId kind id since until valueJson",
      "provider_obligations: chartName instanceId providerId obligationId payloadJson kind nextDeliverAt",
      "publication_obligations: chartName instanceId providerId obligationId payloadJson path keyId",
      "park_incidents: chartName instanceId incidentId seq occurredAt causeJson",
      "park_duties: chartName instanceId incidentId dutyId seq actionIndex dutyJson",
      "park_dispositions: chartName instanceId incidentId requestId commandJson dispositionJson",
      "meta: storeId",
    ],
  })
})

it.effect(
  "inspection rejects unknown member edits and reads fractional timer deadlines after reopening",
  () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const grant = yield* store.reserve(target)
      const next = step(grant, 1, {
        duties: [duty("timer", 0, { kind: "Timer", nextDeliverAt: 60_000.5 })],
      })
      const undoJson = JSON.stringify({
        fields: [],
        removed: [],
        replaced: [],
        changed: [{ mountId: "editor", memberKey: '"one"', fields: [{ path: ["note"], spliceV2: [1] }] }],
      })
      yield* store.commitStep({ ...next, step: { ...next.step, undoJson } })
      const { inspect } = yield* IndexedDbStorage.make(options)
      expect(yield* Effect.flip(inspect.steps(target))).toMatchObject({
        _tag: "StorageError",
        phase: "Read",
      })
      const [timer] = yield* inspect.outboxPending(target)
      expect(DateTime.toEpochMillis(Option.getOrThrow(timer!.nextDeliverAt))).toBe(60_000.5)
    }),
)

it.effect("inspection lists an event that waits for its machine, without a time", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    yield* store.commitStep(step(grant, 1, { duties: [duty("notice", 0)] }))
    for (const id of ["first", "second"])
      yield* store.acceptEvent({ target, id, payloadJson: '{"kind":"Discard"}', starts: true })
    const reopened = yield* IndexedDbStorage.make(options)
    const waits = { source: "Held", status: "pending", nextDeliverAt: Option.none() }
    expect(yield* reopened.inspect.outboxPending(target)).toMatchObject([
      { id: "notice", source: "Step" },
      { id: "first", ...waits },
      { id: "second", ...waits },
    ])
  }),
)

it.effect("keeps accepted events in order, and names what keeps a machine from taking one", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorage.make(config())
    const accept = (who: Target, id: string, starts = true) =>
      store.acceptEvent({ target: who, id, payloadJson: '{"kind":"Discard"}', starts })
    const line = Effect.map(store.acceptedEvents(target), (rows) =>
      rows.map(({ id, seq, actionIndex, status }) => [id, seq, actionIndex - 1_000_000_000, status]),
    )
    const parent = { ...target, incidentId: "stop" }

    // An event starts a machine only if its chart needs no input.
    expect(yield* accept(target, "early", false)).toEqual(new Engine.InstanceNotStarted(target))
    expect(yield* accept(target, "first")).toBeUndefined()
    const grant = yield* store.reserve(target)
    const born = { duties: [duty("notice", 0)], ownership: [edge(child, target)] }
    yield* store.commitStep(step(grant, 1, { ...born, consumeEvent: "first" }))
    expect(yield* line).toEqual([])
    for (const id of ["a", "b"]) yield* accept(target, id)
    yield* store.commitStep(step(grant, 2))
    yield* accept(target, "c")
    expect(yield* line).toEqual([
      ["a", 1, 1, "pending"],
      ["b", 1, 2, "pending"],
      ["c", 2, 3, "pending"],
    ])
    expect((yield* store.acceptedEvents(target, 2)).map(({ id }) => id)).toEqual(["a", "b"])

    // A step takes an event once, and nothing but an accepted event.
    yield* store.commitStep(step(grant, 3, { consumeEvent: "a" }))
    for (const consumeEvent of ["a", "notice"])
      expect(yield* Effect.flip(store.commitStep(step(grant, 4, { consumeEvent })))).toMatchObject({
        _tag: "StorageError",
        phase: "BeforeCommit",
      })
    expect(yield* Effect.flip(store.dropEvent({ ...grant, epoch: 9 }, "b"))).toMatchObject({
      _tag: "StorageError",
    })
    yield* store.dropEvent(grant, "b")
    expect(yield* line).toEqual([["c", 2, 3, "pending"]])

    // A child has no events of its own before its birth.
    expect(yield* accept(child, "unborn")).toEqual(new Engine.InstanceNotStarted(child))
    const own = yield* store.reserve(child)
    yield* store.commitStep(step(own, 1))
    expect(yield* accept(child, "below")).toBeUndefined()

    yield* store.commitPark({ target, epoch: grant.epoch, incident: incident("stop", 3), duties: [] })
    expect(yield* line).toEqual([["c", 2, 3, "deferred"]])
    for (const who of [target, child])
      expect(yield* accept(who, "parked")).toEqual(new Engine.InstanceParked(parent))
    // Until the redrive ends, both take events. Those of the machine itself wait for that.
    expect(yield* store.setResolving(target, grant.epoch, "stop", "retry")).toBe(true)
    for (const [who, id] of [
      [target, "d"],
      [child, "below too"],
    ] as const)
      expect(yield* accept(who, id)).toBeUndefined()
    expect(yield* line).toEqual([
      ["c", 2, 3, "deferred"],
      ["d", 3, 4, "deferred"],
    ])
    expect(yield* store.setResolving(target, grant.epoch, "stop", "retry", true)).toBe(true)
    expect((yield* line).map(([, , , status]) => status)).toEqual(["pending", "pending"])

    // The parent has let go of this child.
    yield* store.commitStep(step(grant, 4, { status: "done", closeOwnership: [child] }))
    expect(yield* accept(child, "gone")).toEqual(
      new Engine.InstanceEnded({ ...child, status: "cancelled" }),
    )
    expect(yield* accept(target, "late")).toEqual(new Engine.InstanceEnded({ ...target, status: "done" }))
  }),
)

it.effect("reads only the first of the events that wait when it looks for work", () =>
  Effect.gen(function* () {
    vi.stubGlobal("IDBKeyRange", IDBKeyRange)
    const next = vi.spyOn(IDBCursor.prototype, "continue")
    const store = yield* IndexedDbStorage.make(config())
    const accept = (id: string) =>
      store.acceptEvent({ target, id, payloadJson: '{"kind":"Discard"}', starts: true })
    const { epoch } = yield* store.reserve(target)
    const grant = { ...target, epoch }
    const later = duty("later", 0, { nextDeliverAt: 90 })
    yield* store.commitStep(step(grant, 1, { duties: [later] }))
    let rows = 0
    /** How many rows it takes to find the work of this machine, and the event that is first. */
    const look = Effect.gen(function* () {
      next.mockClear()
      const { instanceId } = target
      expect(yield* store.liveInstancesWithDuties(target.chartName, 80)).toEqual([
        { instanceId, nextDeliverAt: 0 },
      ])
      expect(yield* store.nextDutyDeadline(target.chartName, 80)).toBe(90)
      expect(yield* store.nextDutyDeadline(target.chartName, 90)).toBeUndefined()
      expect(yield* store.claimDuties(grant, 80)).toEqual([])
      expect((yield* store.listDuties(target)).map(({ id }) => id)).toEqual(["later"])
      const [first] = yield* store.acceptedEvents(target, 1)
      rows = next.mock.calls.length
      return first!.id
    })
    yield* accept("a")
    expect(yield* look).toBe("a")
    const short = rows
    for (let n = 0; n < 50; n++) yield* accept("event " + n)
    expect(yield* look).toBe("a")
    expect(rows).toBe(short)

    yield* store.dropEvent(grant, "a")
    expect(yield* look).toBe("event 0")
    expect(rows).toBe(short)
    yield* store.commitStep(step(grant, 2, { consumeEvent: "event 0" }))
    expect(yield* look).toBe("event 1")

    // The same after a redrive.
    yield* store.commitPark({ target, epoch, incident: incident("stop", 2), duties: [] })
    expect(yield* store.liveInstancesWithDuties(target.chartName, 80)).toEqual([])
    expect(yield* store.setResolving(target, epoch, "stop", "retry")).toBe(true)
    expect(yield* store.setResolving(target, epoch, "stop", "retry", true)).toBe(true)
    expect(yield* look).toBe("event 1")
    expect(rows).toBe(short)
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }),
    ),
  ),
)

it.effect("claims by due time and lane head, reclaiming attempts only for the succeeding epoch", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const first = yield* store.reserve(target)
    yield* store.commitStep(
      step(first, 1, {
        duties: [
          duty("last", 3, { lane: "email" }),
          duty("immediate", 2, { lane: "audit" }),
          duty("later", 1, { lane: "email", nextDeliverAt: 90 }),
          duty("other", 4, { nextDeliverAt: 100 }),
        ],
      }),
    )
    expect(yield* store.liveInstancesWithDuties(target.chartName, 0)).toEqual([
      { instanceId: target.instanceId, nextDeliverAt: 0 },
    ])
    expect(yield* store.nextDutyDeadline("Other")).toBeUndefined()
    expect(yield* store.nextDutyDeadline(target.chartName, 0)).toBe(90)
    expect(yield* store.nextDutyDeadline(target.chartName, 90)).toBe(100)
    expect(yield* store.nextDutyDeadline(target.chartName, 100)).toBeUndefined()
    expect(yield* store.claimDuties(first, 89)).toMatchObject([
      { id: "immediate", status: "delivering", claimEpoch: 1, attempts: 1 },
    ])
    expect(yield* store.claimDuties(first, 89)).toEqual([])
    // Filtering out the first email must not let the next email overtake it.
    expect(yield* store.claimDuties(first, 90, 64, (d) => d.id !== "later")).toEqual([])
    expect(yield* store.claimDuties(first, 90)).toMatchObject([{ id: "later", attempts: 1 }])
    expect(yield* store.nextDutyDeadline(target.chartName, 0)).toBe(100)
    const second = yield* store.reserve(target)
    expect((yield* store.listDuties(target)).slice(0, 2)).toMatchObject([
      { id: "later", status: "pending", claimEpoch: null, attempts: 1 },
      { id: "immediate", status: "pending", claimEpoch: null, attempts: 1 },
    ])
    expect(yield* Effect.flip(store.claimDuties(first, 100))).toMatchObject({
      operation: "StaleEpochOrSequence",
    })
    expect(yield* store.claimDuties(second, 100, 1)).toMatchObject([
      { id: "later", attempts: 2, claimEpoch: 2 },
    ])
    expect(yield* store.completeDuty("later", first.epoch, 1)).toBeUndefined()
    yield* store.releaseDuty(first, { id: "later", attempts: 1 })
    expect(yield* store.claimDuties(second, 100)).toMatchObject([{ id: "immediate" }, { id: "other" }])
    yield* store.releaseDuty(second, { id: "later", attempts: 2 }, 150)
    expect(yield* store.claimDuties(second, 149)).toEqual([])
    expect(yield* store.claimDuties(second, 150)).toMatchObject([{ id: "later", attempts: 3 }])
    expect(yield* store.completeDuty("later", second.epoch, 2)).toBeUndefined()
    expect((yield* store.completeDuty("later", second.epoch, 3))?.id).toBe("later")
    expect(yield* store.claimDuties(second, 150)).toMatchObject([{ id: "last", attempts: 1 }])
    expect(yield* store.listDuties(target)).toMatchObject([
      { id: "immediate", status: "delivering" },
      { id: "last", status: "delivering" },
      { id: "other", status: "delivering" },
    ])
  }),
)

it.effect(
  "consumes the exact delivery and due timer only with their decision, rolling back both on a miss",
  () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorage.make(config())
      const grant = yield* store.reserve(target)
      yield* store.commitStep(
        step(grant, 1, {
          duties: [
            duty("emit", 0),
            duty("timer", 1, { kind: "Timer", nextDeliverAt: 10 }),
            duty("retry", 2, { kind: "Retry", nextDeliverAt: 15 }),
            duty("waiting", 3, { kind: "Timer", nextDeliverAt: 20 }),
            duty("wrong-kind", 4, { nextDeliverAt: 8 }),
          ],
        }),
      )
      yield* store.claimDuties(grant, 0, 1)
      const consumeDuty = { id: "emit", epoch: grant.epoch, attempt: 1 }
      const consumeTimer = { id: "timer", epoch: grant.epoch, now: 10 }
      const before = yield* store.listDuties(target)
      for (const extra of [
        { consumeDuty: { ...consumeDuty, epoch: 0 } },
        { consumeDuty: { ...consumeDuty, attempt: 2 } },
        { consumeDuty: { ...consumeDuty, id: "absent" } },
        { consumeDuty, consumeTimer: { ...consumeTimer, now: 9 } },
        { consumeDuty, consumeTimer: { ...consumeTimer, epoch: 0 } },
        { consumeDuty, consumeTimer: { ...consumeTimer, id: "wrong-kind" } },
        { consumeDuty, consumeTimer: { ...consumeTimer, id: "waiting" } },
      ]) {
        expect(yield* Effect.flip(store.commitStep(step(grant, 2, extra)))).toMatchObject({
          operation: "StaleEpochOrSequence",
        })
        expect(yield* store.listDuties(target)).toEqual(before)
      }
      const other = yield* store.reserve({ ...target, instanceId: "other" })
      for (const extra of [{ consumeDuty }, { consumeTimer }])
        expect(yield* Effect.flip(store.commitStep(step(other, 1, extra)))).toMatchObject({
          operation: "StaleEpochOrSequence",
        })
      yield* store.commitStep(step(grant, 2, { consumeDuty, consumeTimer }))
      yield* store.commitStep(step(grant, 3, { consumeTimer: { ...consumeTimer, id: "retry", now: 15 } }))
      expect((yield* store.listDuties(target)).map((row) => row.id)).toEqual(["waiting", "wrong-kind"])
      expect(yield* Effect.flip(store.commitStep(step(grant, 4, { consumeDuty })))).toMatchObject({
        operation: "StaleEpochOrSequence",
      })
      expect((yield* store.head(target))?.seq).toBe(3)
    }),
)

it.effect("parks, records a resolution and resumes the deferred work across takeover", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    yield* store.commitStep(
      step(grant, 1, {
        duties: [
          duty("failed", 0, { kind: "Send" }),
          duty("active", 1, { kind: "Send" }),
          duty("pending", 2, { kind: "Send" }),
        ],
      }),
    )
    yield* store.claimDuties(grant, 0, 2)
    const incidentId = "first-failure"
    const parked = {
      target,
      epoch: grant.epoch,
      incident: incident(incidentId),
      failedDuty: { id: "failed", attempts: 1 },
      duties: [{ ...target, incidentId, dutyId: "failed", seq: 1, actionIndex: 0, dutyJson: "{}" }],
    }
    expect(yield* Effect.flip(store.commitPark({ ...parked, epoch: 0 }))).toMatchObject({
      operation: "StaleEpochOrSequence",
    })
    expect(
      yield* Effect.flip(store.commitPark({ ...parked, failedDuty: { id: "failed", attempts: 2 } })),
    ).toMatchObject({ operation: "StaleEpochOrSequence" })
    expect(yield* store.parkIncidents(target.chartName)).toEqual([])
    expect(yield* store.listDuties(target)).toMatchObject([
      { status: "delivering" },
      { status: "delivering" },
      { status: "pending" },
    ])
    yield* store.commitPark(parked)
    yield* store.releaseDuty(grant, parked.failedDuty)
    expect(yield* store.head(target)).toMatchObject({ status: "parked", incidentId, resolving: null })
    expect(yield* store.listDuties(target)).toMatchObject([
      { id: "failed", status: "failed", claimEpoch: null },
      { id: "active", status: "deferred", claimEpoch: null },
      { id: "pending", status: "deferred", claimEpoch: null },
    ])
    expect(yield* store.parkIncidents(target.chartName, { target, incidentId })).toEqual([
      { incident: parked.incident, duties: parked.duties },
    ])
    expect(yield* store.claimDuties(grant, 100)).toEqual([])
    const disposition = {
      ...target,
      requestId: "fix",
      incidentId,
      commandJson: "{}",
      dispositionJson: '"Queued"',
    }
    const queued = { disposition, dutyId: "failed" }
    expect(yield* store.setResolving(target, 0, incidentId, "fix", false, queued)).toBe(false)
    expect(yield* store.setResolving(target, grant.epoch, "other", "fix", false, queued)).toBe(false)
    expect(yield* store.setResolving(target, grant.epoch, incidentId, "fix", false, queued)).toBe(true)
    expect(yield* store.parkDisposition(target, "fix")).toEqual(disposition)
    expect(yield* store.claimDuties(grant, 100)).toMatchObject([{ id: "failed", attempts: 2 }])
    const consumeDuty = { id: "failed", epoch: grant.epoch, attempt: 2 }
    expect(
      yield* Effect.flip(
        store.commitStep(
          step(grant, 2, {
            consumeDuty,
            clearResolving: { incidentId: "stale", clearIncident: true },
          }),
        ),
      ),
    ).toMatchObject({ operation: "StaleEpochOrSequence" })
    const resolved = { ...disposition, dispositionJson: '"ReplayCommitted"' }
    yield* store.commitStep(
      step(grant, 2, {
        consumeDuty,
        clearResolving: { incidentId, clearIncident: true, disposition: resolved },
      }),
    )
    expect(yield* store.parkDisposition(target, "fix")).toEqual(resolved)
    expect(yield* store.parkIncidents(target.chartName)).toEqual([])
    expect(yield* store.parkIncidents(target.chartName, { target, incidentId })).toEqual([
      { incident: parked.incident, duties: parked.duties },
    ])
    expect(yield* store.head(target)).toMatchObject({
      status: "running",
      seq: 2,
      incidentId: null,
      resolving: null,
    })
    const reopened = yield* IndexedDbStorage.make(options)
    const next = yield* reopened.reserve(target)
    expect(yield* reopened.claimDuties(next, 100)).toMatchObject([
      { id: "active", attempts: 2 },
      { id: "pending", attempts: 1 },
    ])
    yield* reopened.commitPark({ target, epoch: next.epoch, incident: incident("again", 2), duties: [] })
    expect(yield* reopened.claimDuties(next, 100)).toEqual([])
    yield* reopened.validate
    expect(yield* reopened.setResolving(target, next.epoch, "again", null, true)).toBe(true)
    expect(yield* reopened.claimDuties(next, 100)).toMatchObject([{ id: "active" }, { id: "pending" }])
  }),
)

it.effect("keeps outbound releases and child stops claimable while decisions are parked", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorage.make(config())
    const grant = yield* store.reserve(target)
    const jobs = [
      duty("failed", 0, { kind: "Send" }),
      duty("begun", 1, { kind: "Stop" }),
      duty("returned", 2, { kind: "Release" }),
      duty("other", 3, { kind: "Send" }),
      duty("stop", 4, { kind: "Stop" }),
    ]
    yield* store.commitStep(step(grant, 1, { duties: jobs }))
    yield* store.claimDuties(grant, 0, 3)
    const incidentId = "held"
    yield* store.commitPark({
      target,
      epoch: grant.epoch,
      incident: incident(incidentId),
      failedDuty: { id: "failed", attempts: 1 },
      duties: [{ ...target, incidentId, dutyId: "failed", seq: 1, actionIndex: 0, dutyJson: "{}" }],
    })
    // Returning the claim leaves releaseGrant independently recoverable.
    yield* store.releaseDuty(grant, { id: "returned", attempts: 1 })
    expect(yield* store.listDuties(target)).toMatchObject([
      { id: "failed", status: "failed" },
      { id: "begun", status: "delivering", claimEpoch: grant.epoch },
      { id: "returned", status: "pending" },
      { id: "other", status: "deferred" },
      { id: "stop", status: "pending" },
    ])
    expect(yield* store.claimDuties(grant, 100)).toMatchObject([
      { id: "returned", attempts: 2 },
      { id: "stop", attempts: 1 },
    ])
    expect(yield* store.claimDuties(grant, 100)).toEqual([])
    const next = yield* store.reserve(target)
    expect(yield* store.claimDuties(next, 100)).toMatchObject([
      { id: "begun", attempts: 2 },
      { id: "returned", attempts: 3 },
      { id: "stop", attempts: 2 },
    ])
  }),
)

it.effect(
  "replays only the failed duty after reopening the store and commits its external resolution atomically",
  () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const grant = yield* store.reserve(target)
      const jobs = [duty("failed", 0, { kind: "Send" }), duty("later", 1, { kind: "Send" })]
      yield* store.commitStep(step(grant, 1, { duties: jobs }))
      yield* store.claimDuties(grant, 0, 1)
      const incidentId = "prior"
      yield* store.commitPark({
        target,
        epoch: grant.epoch,
        incident: incident(incidentId),
        failedDuty: { id: "failed", attempts: 1 },
        duties: jobs.map(({ id, seq, actionIndex }) => ({
          ...target,
          incidentId,
          dutyId: id,
          seq,
          actionIndex,
          dutyJson: "{}",
        })),
      })
      expect(yield* store.listDuties(target)).toMatchObject([
        { id: "failed", status: "failed" },
        { id: "later", status: "deferred" },
      ])
      const next = yield* IndexedDbStorage.make(options)
      const { epoch } = yield* next.reserve(target)
      const disposition = {
        ...target,
        requestId: "recover",
        incidentId,
        commandJson: "{}",
        dispositionJson: '"Queued"',
      }
      const queue = (dutyId: string) =>
        next.setResolving(target, epoch, incidentId, "recover", false, { disposition, dutyId })
      expect(yield* queue("later")).toBe(false)
      expect(yield* next.parkDisposition(target, "recover")).toBeUndefined()
      expect(yield* queue("failed")).toBe(true)
      expect(yield* next.claimDuties({ ...target, epoch }, 0)).toMatchObject([
        { id: "failed", attempts: 2 },
      ])
      const resolved = { ...disposition, dispositionJson: '"ReplayCommitted"' }
      expect(
        yield* Effect.flip(next.completeDuty("failed", epoch, 2, { ...resolved, requestId: "other" })),
      ).toMatchObject({ operation: "StaleEpochOrSequence" })
      expect(yield* next.parkDisposition(target, "recover")).toEqual(disposition)
      expect(yield* next.listDuties(target)).toMatchObject([
        { status: "delivering" },
        { status: "deferred" },
      ])
      const count = options.indexedDB.trace.length
      yield* next.completeDuty("failed", epoch, 2, resolved)
      expect(options.indexedDB.trace.slice(count)).toMatchObject([
        { mode: "readwrite", outcome: "complete" },
      ])
      expect(yield* next.parkDisposition(target, "recover")).toEqual(resolved)
      expect(yield* next.parkIncidents(target.chartName)).toEqual([])
      expect(yield* next.listDuties(target)).toMatchObject([{ id: "later", status: "pending" }])
    }),
)

it.effect("ends a redrive with the work that it names, not with other work that was still running", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorage.make(config())
    const { epoch } = yield* store.reserve(target)
    yield* store.commitStep(
      step({ ...target, epoch }, 1, {
        duties: [
          duty("failed", 0, { kind: "Send" }),
          duty("running", 1, { kind: "Release" }),
          duty("later", 2, { kind: "Send" }),
        ],
      }),
    )
    yield* store.claimDuties({ ...target, epoch }, 0, 2)
    yield* store.commitPark({
      target,
      epoch,
      incident: incident("open"),
      failedDuty: { id: "failed", attempts: 1 },
      duties: [{ ...target, incidentId: "open", dutyId: "failed", seq: 1, actionIndex: 0, dutyJson: "{}" }],
    })
    const queued: Engine.Disposition = {
      target,
      requestId: "retry",
      incidentId: "open",
      outcome: "Queued",
      seq: 1,
      pending: ["failed"],
    }
    const { requestId, incidentId } = queued
    const disposition = {
      ...target,
      requestId,
      incidentId,
      commandJson: "{}",
      dispositionJson: JSON.stringify(queued),
    }
    const asked = { disposition, dutyId: "failed" }
    expect(yield* store.setResolving(target, epoch, incidentId, requestId, false, asked)).toBe(true)
    yield* store.completeDuty("running", epoch, 1)
    expect(yield* store.head(target)).toMatchObject({ incidentId, resolving: requestId })
    expect(yield* store.parkDisposition(target, requestId)).toEqual(disposition)

    expect(yield* store.claimDuties({ ...target, epoch }, 0)).toMatchObject([{ id: "failed" }])
    yield* store.completeDuty("failed", epoch, 2)
    expect(yield* store.head(target)).toMatchObject({
      status: "running",
      incidentId: null,
      resolving: null,
    })
    const saved = yield* store.parkDisposition(target, requestId)
    expect(JSON.parse(saved!.dispositionJson)).toEqual({
      ...queued,
      outcome: "ReplayCommitted",
      pending: [],
    })
    expect(yield* store.listDuties(target)).toMatchObject([{ id: "later", status: "pending" }])
  }),
)

it.effect("an interrupt removes the failed work of its machine, but keeps what others wait for", () =>
  Effect.gen(function* () {
    const kept = ["ChildEmit", "ChildOutcome", "Wake", "Later"]
    for (const kind of ["Activity", "Timer", "Retry", "Birth", "Send", ...kept]) {
      const store = yield* IndexedDbStorage.make(config())
      const { epoch } = yield* store.reserve(target)
      yield* store.commitStep(step({ ...target, epoch }, 1, { duties: [duty("failed", 0, { kind })] }))
      yield* store.claimDuties({ ...target, epoch }, 0)
      yield* store.commitPark({
        target,
        epoch,
        incident: incident("open"),
        failedDuty: { id: "failed", attempts: 1 },
        duties: [
          { ...target, incidentId: "open", dutyId: "failed", seq: 1, actionIndex: 0, dutyJson: "{}" },
        ],
      })
      yield* store.commitStep(
        step({ ...target, epoch }, 2, {
          status: "interrupted",
          clearResolving: { incidentId: "open", clearIncident: true },
        }),
      )
      const left = (yield* store.listDuties(target)).map((row) => [row.kind, row.status])
      expect(left).toEqual(kept.includes(kind) ? [[kind, "pending"]] : [])
    }
  }),
)

it.effect("retains a terminal snapshot under the park overlay until the incident is cleared", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorage.make(config())
    const grant = yield* store.reserve(target)
    const terminal = { status: "done", headJson: '{"status":"Done"}' }
    yield* store.commitStep(step(grant, 1, { ...terminal, duties: [duty("notify", 0, { kind: "Send" })] }))
    yield* store.commitPark({ target, epoch: grant.epoch, incident: incident("terminal"), duties: [] })
    yield* store.setResolving(target, grant.epoch, "terminal", "resume")
    yield* store.commitStep(step(grant, 2, { ...terminal, clearResolving: { incidentId: "terminal" } }))
    expect(yield* store.head(target)).toMatchObject({
      status: "parked",
      incidentId: "terminal",
      resolving: null,
    })
    expect(yield* store.claimDuties(grant, 0)).toEqual([])
    expect(yield* store.setResolving(target, grant.epoch, "terminal", null, true)).toBe(true)
    expect(yield* store.head(target)).toMatchObject({ status: "done", incidentId: null, resolving: null })
    expect(yield* store.claimDuties(grant, 0)).toMatchObject([{ id: "notify" }])
  }),
)

it.effect(
  "provides inspection and storage over one scoped connection without activating absent instances",
  () =>
    Effect.gen(function* () {
      const options = config()
      const program = Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        const inspect = yield* BrowserInspect
        expect(inspect).toBe(store.inspect)
        expect(yield* inspect.headCheckpoint(target)).toEqual(Option.none())
        expect(yield* store.head(target)).toBeUndefined()
        const grant = yield* store.reserve(target)
        expect(yield* inspect.headCheckpoint(target)).toEqual(Option.none())
        expect(
          yield* inspect.instancesByStatus({ chartName: target.chartName, status: "running" }),
        ).toEqual([])
        yield* store.commitStep(step(grant, 1))
        const checkpoint = Option.getOrThrow(yield* inspect.headCheckpoint(target))
        expect(DateTime.isUtc(checkpoint.updatedAt)).toBe(true)
        expect(checkpoint.incidentId).toEqual(Option.none())
        return store
      })
      const retired = yield* program.pipe(Effect.provide(IndexedDbStorage.layer(options)))
      expect(yield* Effect.flip(retired.head(target))).toMatchObject({
        _tag: "StorageError",
        phase: "Read",
      })
    }),
)

it.effect(
  "uses read-only keyset pages with UTC timestamps, optional deadlines and equal-time tie breakers",
  () =>
    Effect.gen(function* () {
      const options = config()
      vi.stubGlobal("IDBKeyRange", IDBKeyRange)
      try {
        const store = yield* IndexedDbStorage.make({ ...options, retention: 2 })
        const grant = yield* store.reserve(target)
        yield* store.commitStep(
          step(grant, 1, {
            duties: [
              duty("removed", 0),
              duty("claimed", 1),
              duty("scheduled", 2, { nextDeliverAt: 123 }),
              duty("last", 3),
            ],
          }),
        )
        yield* store.claimDuties(grant, 0, 2)
        yield* store.completeDuty("removed", grant.epoch, 1)
        yield* store.commitStep(step(grant, 2))
        yield* store.commitStep(step(grant, 3))
        for (const instanceId of ["b", "a"]) {
          const other = yield* store.reserve({ ...target, instanceId })
          yield* store.commitStep(step(other, 1))
        }
        const reader = yield* IndexedDbDatabase.openExisting(options)
        const inspect = IndexedDbInspect.make(new IndexedDbStore.Store(reader, "strict"))
        const before = yield* store.head(target)
        const trace = options.indexedDB.trace
        trace.length = 0
        const head = Option.getOrThrow(yield* inspect.headCheckpoint(target))
        expect(DateTime.toEpochMillis(head.updatedAt)).toBe(30)
        expect(head.incidentId).toEqual(Option.none())
        expect(yield* inspect.members(target)).toEqual([
          { mountId: "editor", memberKey: "one", member: { seq: 3 } },
        ])
        const page = yield* inspect.steps({ ...target, fromSeq: 1, toSeq: 3, limit: 0 })
        expect(page.map((row) => [row.seq, DateTime.toEpochMillis(row.occurredAt)])).toEqual([[2, 20]])
        expect((yield* inspect.steps({ ...target, fromSeq: 3, toSeq: 3 })).map((row) => row.seq)).toEqual([
          3,
        ])
        const outbox = yield* inspect.outboxPending({ ...target, limit: 1 })
        expect(outbox).toMatchObject([
          { id: "claimed", status: "delivering", nextDeliverAt: Option.none() },
        ])
        const suffix = yield* inspect.outboxPending({ ...target, after: [1, 1] })
        expect(suffix.map((row) => row.id)).toEqual(["scheduled", "last"])
        expect(suffix.map((row) => Option.map(row.nextDeliverAt, DateTime.toEpochMillis))).toEqual([
          Option.some(123),
          Option.none(),
        ])
        const running = { chartName: target.chartName, status: "running" } as const
        expect(
          (yield* inspect.instancesByStatus({ ...running, limit: 1 })).map((row) => row.instanceId),
        ).toEqual(["a"])
        expect(
          (yield* inspect.instancesByStatus({ ...running, after: [DateTime.makeUnsafe(10), "a"] })).map(
            (row) => row.instanceId,
          ),
        ).toEqual(["b", "42"])
        expect(yield* inspect.parkJournal(target)).toEqual([])
        expect(trace).toHaveLength(9)
        expect(
          trace.every(
            (transaction) => transaction.mode === "readonly" && transaction.outcome === "complete",
          ),
        ).toBe(true)
        expect(yield* store.head(target)).toEqual(before)
        for (const id of ["z", "a"]) {
          yield* store.commitPark({ target, epoch: grant.epoch, incident: incident(id, 3), duties: [] })
        }
        trace.length = 0
        expect(Option.getOrThrow(yield* inspect.headCheckpoint(target)).incidentId).toEqual(
          Option.some("a"),
        )
        expect(yield* inspect.outboxPending(target)).toEqual([...outbox, ...suffix])
        const first = yield* inspect.parkJournal({ ...target, limit: 1 })
        expect(first.map((row) => [row.incidentId, DateTime.toEpochMillis(row.occurredAt)])).toEqual([
          ["a", 150],
        ])
        expect(
          (yield* inspect.parkJournal({ ...target, after: [DateTime.makeUnsafe(150), "a"] })).map(
            (row) => row.incidentId,
          ),
        ).toEqual(["z"])
        expect(trace.every((transaction) => transaction.mode === "readonly")).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
    }),
)

it.effect("caps inspection pages at one thousand and defaults to one hundred", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    const rows = Array.from({ length: 1001 }, (_, i) => duty(String(i), i))
    yield* store.commitStep(step(grant, 1, { duties: rows }))
    expect(yield* store.inspect.outboxPending(target)).toHaveLength(100)
    expect(yield* store.inspect.outboxPending({ ...target, limit: 1100 })).toHaveLength(1000)
    expect(yield* store.inspect.outboxPending({ ...target, after: [1, 999] })).toMatchObject([
      { id: "1000" },
    ])
    expect(yield* store.claimDuties(grant, 0)).toHaveLength(64)
  }),
)

it.effect(
  "rejects malformed decision data and duplicate retained positions before acknowledging a write",
  () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const grant = yield* store.reserve(target)
      yield* store.commitStep(step(grant, 1))
      const ledger = { ...target, providerId: "editor", revision: 1, updatedAt: 0, ledgerJson: emptyPool }
      const invalid = step(grant, 2, {
        duties: [duty("new", 0, { seq: 2 })],
        receipt: receipt(2),
        providerLedgers: [ledger],
        putObligations: [
          {
            ...target,
            providerId: ledger.providerId,
            obligationId: "invalid",
            kind: "Retention",
            payloadJson: "{}",
            nextDeliverAt: Infinity,
          },
        ],
      })
      expect(yield* Effect.flip(store.commitStep(invalid))).toMatchObject({
        operation: "commitStep",
        phase: "BeforeCommit",
      })
      expect(yield* store.providerLedger(ledger.providerId)).toBeUndefined()
      expect(yield* store.lookupReceipt(target, "Draft/Save", "submit", digest, 0)).toBeUndefined()
      expect(yield* store.listDuties(target)).toEqual([])
      expect((yield* store.stepsDesc(target, 1, 10)).map((row) => row.seq)).toEqual([1])
      const raw = yield* IndexedDbDatabase.openExisting(options)
      const retained = { ...step(grant, 2).step, eventJson: '"retained"' }
      yield* rawPut(raw, "steps", { ...retained, namespace })
      expect(yield* Effect.flip(store.commitStep(step(grant, 2)))).toMatchObject({
        operation: "commitStep",
      })
      expect(yield* store.stepsRange(target, 2, 2)).toEqual([retained])
      expect((yield* store.head(target))?.seq).toBe(1)
    }),
)

it.effect(
  "discovers immediate work and stale deliveries without confusing chart, instance or namespace",
  () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const raw = yield* IndexedDbDatabase.openExisting(options)
      const first = yield* store.reserve(target)
      yield* store.commitStep(step(first, 1))
      const second = yield* store.reserve(target)
      const stale = {
        ...duty("reclaim", 0),
        namespace,
        status: "delivering",
        claimEpoch: first.epoch,
        attempts: 2,
      }
      yield* rawPut(raw, "duties", stale)
      expect(yield* store.claimDuties(second, 0)).toMatchObject([
        { id: "reclaim", attempts: 3, claimEpoch: second.epoch },
      ])
      const next = { chartName: target.chartName, instanceId: "43" }
      const grant = yield* store.reserve(next)
      yield* store.commitStep(
        step(grant, 1, {
          duties: [
            duty("due", 0, { ...next, nextDeliverAt: 5 }),
            duty("earlier", 1, { ...next, nextDeliverAt: 4 }),
          ],
        }),
      )
      const elsewhere = { ...target, chartName: "Other" }
      const foreign = yield* store.reserve(elsewhere)
      yield* store.commitStep(
        step(foreign, 1, { duties: [duty("outside", 0, { ...elsewhere, nextDeliverAt: 1 })] }),
      )
      const neighbor = yield* IndexedDbStorage.make({ ...options, namespace: "a" })
      const neighborGrant = yield* neighbor.reserve(target)
      yield* neighbor.commitStep(step(neighborGrant, 1, { duties: [duty("due", 0, { nextDeliverAt: 0 })] }))
      expect(yield* store.nextDutyDeadline(target.chartName)).toBe(4)
      expect(yield* store.liveInstancesWithDuties(target.chartName, 3)).toEqual([
        { instanceId: "42", nextDeliverAt: 0 },
      ])
      expect(yield* store.liveInstancesWithDuties(target.chartName, 5, 1)).toEqual([
        { instanceId: "43", nextDeliverAt: 4 },
      ])
      expect(yield* store.liveInstancesWithDuties(target.chartName, 5)).toEqual([
        { instanceId: "43", nextDeliverAt: 4 },
        { instanceId: "42", nextDeliverAt: 0 },
      ])
      expect(yield* neighbor.liveInstancesWithDuties(target.chartName, 5)).toEqual([
        { instanceId: "42", nextDeliverAt: 0 },
      ])
      yield* rawPut(raw, "duties", { ...stale, claimEpoch: null })
      expect(yield* Effect.flip(store.validate)).toMatchObject({
        _tag: "IndexedDbStoreShapeError",
        store: "duties",
      })
      yield* neighbor.validate
    }),
)

it.effect("finds work that is due at once without reading the work that waits", () =>
  Effect.gen(function* () {
    vi.stubGlobal("IDBKeyRange", IDBKeyRange)
    const read = vi.spyOn(IDBCursor.prototype, "continue")
    try {
      const store = yield* IndexedDbStorage.make(config())
      for (let i = 0; i < 50; i++) {
        const machine = { ...target, instanceId: "waiting-" + i }
        const grant = yield* store.reserve(machine)
        yield* store.commitStep(
          step(grant, 1, { duties: [duty("timer-" + i, 0, { ...machine, nextDeliverAt: 1000 })] }),
        )
      }
      const grant = yield* store.reserve(target)
      yield* store.commitStep(step(grant, 1, { duties: [duty("now", 0)] }))
      read.mockClear()
      expect(yield* store.liveInstancesWithDuties(target.chartName, 10)).toEqual([
        { instanceId: target.instanceId, nextDeliverAt: 0 },
      ])
      expect(yield* store.nextDutyDeadline(target.chartName, 10)).toBe(1000)
      expect(read.mock.calls.length).toBeLessThan(5)
    } finally {
      read.mockRestore()
      vi.unstubAllGlobals()
    }
  }),
)

it.effect("finds out that no reservation is left without reading the old ones", () =>
  Effect.gen(function* () {
    vi.stubGlobal("IDBKeyRange", IDBKeyRange)
    const read = vi.spyOn(IDBCursor.prototype, "continue")
    try {
      const store = yield* IndexedDbStorage.make(config())
      for (let i = 0; i < 20; i++) {
        const machine = { ...target, instanceId: "upgraded-" + i }
        yield* store.commitStep(step(yield* store.reserve(machine), 1))
        const epoch = "upgrade-" + i
        yield* store.migration!.reserve(
          [{ root: machine, target: machine, sourceSeq: 1, epoch, migrationId: "new" }],
          10,
        )
        yield* store.migration!.abort(epoch, 10)
      }
      read.mockClear()
      expect(yield* store.migration!.recover(Infinity, 20)).toEqual([])
      expect(read.mock.calls.length).toBeLessThan(5)
    } finally {
      read.mockRestore()
      vi.unstubAllGlobals()
    }
  }),
)

for (const version of [1, 2, 7])
  it.effect(`refuses a version ${version} database, says what to do and leaves it unchanged`, () =>
    Effect.gen(function* () {
      const options = config()
      const old = yield* IndexedDbDatabase.make({
        ...options,
        version,
        onUpgrade: (db) => {
          IndexedDbStore.createStores(db)
          db.createObjectStore("no_longer_used", { keyPath: "id" })
        },
      })
      const stores = Array.from(old.db.objectStoreNames)
      yield* rawPut(old, "no_longer_used", { id: "one" })
      const error = yield* Effect.flip(IndexedDbStorage.make(options))
      expect(error).toBeInstanceOf(IndexedDbStoreAccessError)
      expect(error.reason).toMatch(/^UnsupportedVersion: .* Delete it or use a new database name$/)
      expect(String(error)).toBe("IndexedDbStoreAccessError: orders: " + error.reason)
      const after = yield* IndexedDbDatabase.openExisting(options)
      expect(after.db.version).toBe(version)
      expect(Array.from(after.db.objectStoreNames)).toEqual(stores)
      expect(yield* rawAll(after, "no_longer_used")).toEqual([{ id: "one" }])
      yield* IndexedDbStorage.make({ ...options, database: "orders-2" })
    }),
  )

it.effect("refuses a later build's database, says what to do and leaves it unchanged", () =>
  Effect.gen(function* () {
    const options = config()
    const later = { ...options, version: SCHEMA_VERSION + 1, onUpgrade: IndexedDbStore.createStores }
    yield* IndexedDbDatabase.make(later)
    const error = yield* Effect.flip(IndexedDbStorage.make(options))
    expect(error.reason).toMatch(/^UnsupportedVersion: .* Use that build or a new database name$/)
    expect((yield* IndexedDbDatabase.openExisting(options)).db.version).toBe(SCHEMA_VERSION + 1)
  }),
)

import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { compile, ResourceProtocol as Protocol, ResourceScheduling as Q } from "@radiantops/motive/driver"
import * as Send from "../fixtures/Send.js"
import { waitFor } from "./contract.js"
import { fairShare, simulatedFairShare } from "./fair-share.js"

fairShare(() => Engine.layerMemory)
simulatedFairShare()

function request(
  id: string,
  serviceClass?: string,
  permits = 1,
  keyId = id,
  contention: Q.Request["contention"] = "Wait",
): Q.Request {
  return {
    id,
    owner: id,
    path: [],
    key: keyId,
    keyId,
    permits,
    contention,
    ...(serviceClass && { serviceClass }),
  }
}
const held = (l: Q.Ledger) => l.entries.filter((c) => c.status === "Granted").map((c) => c.id)
it("shows the retained scheduling policy until an empty provider reopens", () => {
  const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
  class Pool extends State.Atomic<Pool>()("Pool") {
    static rules = Rules.of<typeof Pool>()(this, ({ provide }) => [provide(Seat, { exclusive: true })])
  }
  const program = compile(Statechart.make(Pool))
  const mount = program.mounts[program.providers[0]!]!
  const owner = { chartName: "Pool", instanceId: "one" }
  const id = Protocol.providerId(owner, mount)
  const open = (book: Protocol.LedgerTable) => {
    const tx = new Protocol.Transaction(program, owner, 0, { book }, () => {})
    tx.open(mount, 2, undefined)
    return tx.finish()[id]!
  }
  const provider = open({})
  expect(Protocol.retainedPolicy(program, provider)).toBeUndefined()
  const prior = Q.acquire(Q.empty(1), request("a")).ledger
  const retained = open({ [id]: { ...provider, ledger: prior } })
  expect(retained.ledger.capacity).toBe(2)
  expect(Protocol.retainedPolicy(program, retained)).toMatchObject({
    active: { exclusive: false },
    declared: { exclusive: true },
  })
  const empty = { ...retained, ledger: Q.release(retained.ledger, "a") }
  expect(Protocol.retainedPolicy(program, empty)).toBeDefined()
  const reopened = open({ [id]: empty })
  expect(reopened.ledger.next).toBe(prior.next)
  expect(reopened.ledger.exclusive).toBe(true)
  expect(Protocol.retainedPolicy(program, reopened)).toBeUndefined()
})
it("capacity zero pauses a waiter, FailFast refuses, shrinking preserves holders and oversize demand is impossible at positive capacity", () => {
  const paused = Q.empty(0)
  expect(Q.acquire(paused, request("a", undefined, 1, "x", "FailFast"))).toEqual({
    ledger: paused,
    status: "Busy",
  })
  const waiting = Q.acquire(paused, request("b", undefined, 3))
  expect(waiting.status).toBe("Waiting")
  const resumed = Q.reconcile(waiting.ledger, 3)
  expect(held(resumed)).toEqual(["b"])
  expect(held(Q.reconcile(resumed, 0))).toEqual(["b"])
  expect(Q.acquire(resumed, request("c", undefined, 4)).status).toBe("ExceedsCapacity")
  expect(Q.acquire(resumed, request("b", undefined, 3)).ledger).toBe(resumed)
  expect(() => Q.acquire(resumed, request("b", undefined, 2))).toThrow("ResourceGrantConflict")
  expect(() => Q.acquire(paused, request("bad", undefined, 0))).toThrow("PositivePermitsRequired")
})
it("exclusivity and FIFO keep a later key behind a blocked head", () => {
  let q = Q.empty(2, true)
  for (const id of ["a", "b", "c"])
    q = Q.acquire(q, request(id, undefined, 1, id === "c" ? "different" : "same")).ledger
  expect(held(q)).toEqual(["a"])
  expect(held(Q.release(q, "a"))).toEqual(["b", "c"])
  expect(Q.release(q, "unknown")).toBe(q)
})
it("strict and bounded priority enforce rank, ties and the exact overtake budget", () => {
  const order = (policy: Q.Discipline) => {
    let q = Q.empty(0, false, policy, ["fast", "slow"])
    for (const id of ["slow", "one", "two", "three"])
      q = Q.acquire(q, request(id, id === "slow" ? "slow" : "fast")).ledger
    q = Q.reconcile(q, 1)
    const result: string[] = []
    while (q.entries.length) {
      const id = held(q)[0]!
      result.push(id)
      q = Q.release(q, id)
    }
    return result
  }
  expect(order(Q.Discipline.strictPriority)).toEqual(["one", "two", "three", "slow"])
  expect(order(Q.Discipline.boundedPriority({ maximumOvertakes: 2 }))).toEqual([
    "one",
    "two",
    "slow",
    "three",
  ])
  expect(order(Q.Discipline.boundedPriority({ maximumOvertakes: 0 }))).toEqual([
    "slow",
    "one",
    "two",
    "three",
  ])
  expect(order(Q.Discipline.fifo)).toEqual(["slow", "one", "two", "three"])
})
const fair = Q.Discipline.weightedFair({ weights: { fast: 3, slow: 1 } })
it("uses holders when assigning exact virtual finishes and breaks ties by arrival", () => {
  let q = Q.empty(1, false, fair, ["fast", "slow"])
  for (const id of ["fast1", "slow1", "fast2", "fast3", "fast4", "slow2", "fast5"])
    q = Q.acquire(q, request(id, id.slice(0, 4))).ledger
  const turns: unknown[] = []
  while (q.entries.length) {
    const grant = q.entries.find((e) => e.status === "Granted")!
    turns.push([grant.id, grant.finish])
    q = Q.release(q, grant.id)
  }
  expect(turns).toEqual([
    ["fast1", [1n, 3n]],
    ["fast2", [2n, 3n]],
    ["fast3", [1n, 1n]],
    ["slow1", [4n, 3n]],
    ["fast4", [4n, 3n]],
    ["fast5", [5n, 3n]],
    ["slow2", [7n, 3n]],
  ])
  expect(Q.compare([9007199254740993n, 9007199254740992n], [1n, 1n])).toBeGreaterThan(0)
  expect(() => Q.empty(1, false, fair, ["fast"])).toThrow("ResourceWeightsMustCoverClasses")
})
it("orders grants by when they were made, so a late grant to an early request goes last", () => {
  let q = Q.empty(2, false, Q.Discipline.strictPriority, ["fast", "slow"])
  for (const id of ["one", "two"]) q = Q.acquire(q, request(id, "fast")).ledger
  q = Q.acquire(q, request("early", "slow")).ledger
  q = Q.acquire(q, request("late", "fast")).ledger
  q = Q.release(q, "one")
  expect(held(q)).toEqual(["two", "late"])
  q = Q.release(q, "two")
  expect(q.entries.map((e) => [e.id, e.order, e.status])).toEqual([
    ["late", 4, "Granted"],
    ["early", 5, "Granted"],
  ])
  expect(q.next).toBe(6)
  Q.validate(q)
  // Requests granted in the order they arrived keep the order they had.
  let line = Q.empty(1)
  for (const id of ["a", "b", "c"]) line = Q.acquire(line, request(id)).ledger
  line = Q.release(line, "a")
  expect(line.entries.map((e) => e.order)).toEqual([2, 3])
  expect(line.next).toBe(4)
})
it("starts a grant only beside the cleanup it fits, counting every earlier grant", () => {
  const owe = (id: string, permits = 1) => ({ keyId: id, permits })
  let q = Q.empty(3)
  for (const id of ["a", "b", "c"]) q = Q.acquire(q, request(id)).ledger
  q = Q.acquire(Q.release(q, "a"), request("d")).ledger
  expect(held(q)).toEqual(["b", "c", "d"])
  // The seat that is still being cleaned is taken from the latest grant only.
  expect(["b", "c", "d"].map((id) => Q.vacant(q, id, [owe("a")]))).toEqual([true, true, false])
  expect(Q.vacant(q, "d", [])).toBe(true)
  // A holder that survives a smaller capacity may start once nothing is owed.
  const smaller = Q.reconcile(q, 1)
  expect(Q.vacant(smaller, "d", [])).toBe(true)
  expect(Q.vacant(smaller, "b", [owe("a")])).toBe(false)
  expect(Q.vacant(q, "withdrawn", [owe("a")])).toBe(false)
  const keys = Q.acquire(Q.empty(Infinity, true), request("next", undefined, 1, "same")).ledger
  expect(Q.vacant(keys, "next", [owe("same")])).toBe(false)
  expect(Q.vacant(keys, "next", [owe("other", 9)])).toBe(true)
})
it("weights divide the permits among classes that keep work waiting", () => {
  let q = Q.empty(1, false, fair, ["fast", "slow"])
  for (let i = 0; i < 40; i++)
    for (const tier of ["fast", "slow"]) q = Q.acquire(q, request(tier + i, tier)).ledger
  const served = { fast: 0, slow: 0 }
  for (let i = 0; i < 40; i++) {
    const { id, serviceClass } = q.entries.find((e) => e.status === "Granted")!
    served[serviceClass === "fast" ? "fast" : "slow"]++
    q = Q.release(q, id)
  }
  expect(served).toEqual({ fast: 30, slow: 10 })
})
it("a weight-ten waiter beats an older weight-one waiter behind a third class", () => {
  const weights = { holder: 1, light: 1, heavy: 10 }
  let q = Q.empty(1, false, Q.Discipline.weightedFair({ weights }), Object.keys(weights))
  for (const tier of Object.keys(weights)) q = Q.acquire(q, request(tier, tier)).ledger
  expect(q.entries.map((e) => e.finish)).toEqual([
    [1n, 1n],
    [2n, 1n],
    [11n, 10n],
  ])
  expect(held(Q.release(q, "holder"))).toEqual(["heavy"])
})
it("withdrawal never renumbers a surviving waiter's finish", () => {
  const equal = Q.Discipline.weightedFair({ weights: { calm: 1, busy: 1 } })
  let q = Q.acquire(Q.empty(1, false, equal, ["calm", "busy"]), request("holder", "busy")).ledger
  for (let i = 0; i < 10; i++) q = Q.acquire(q, request("queued" + i, "calm")).ledger
  for (let i = 0; i < 9; i++) q = Q.release(q, "queued" + i)
  expect(q.entries[1]!.finish).toEqual([11n, 1n])
  q = Q.release(Q.acquire(q, request("next", "busy")).ledger, "holder")
  expect(held(q)).toEqual(["next"])
})
it("preserves exact finishes through resizing, release and withdrawal", () => {
  const weights: Record<string, number> = { a: 1, b: 2, c: 3 }
  const names = Object.keys(weights)
  let seed = 7
  const next = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
  let q = Q.empty(3, false, Q.Discipline.weightedFair({ weights }), names)
  const ticks = new Map<string, number>()
  let checked = 0
  for (let i = 0; i < 20000; i++) {
    const before = q
    const op = next(9)
    if (op < 4 && q.entries.length < 12) {
      const tier = names[next(3)]!
      const permits = 1 + next(3)
      const same = q.entries.filter((e) => e.serviceClass === tier)
      const time = (e: Q.Coordinate) => ticks.get(e.id)!
      const start = same.length
        ? Math.max(...same.map(time))
        : q.entries.length
          ? Math.min(...q.entries.map(time))
          : 0
      ticks.set("job" + i, start + (6 * permits) / weights[tier]!)
      q = Q.acquire(q, request("job" + i, tier, permits)).ledger
    } else if (op < 8 && q.entries.length) {
      const { id } = q.entries[next(q.entries.length)]!
      ticks.delete(id)
      q = Q.release(q, id)
    } else q = Q.reconcile(q, q.capacity ? 0 : 3)
    for (const e of q.entries) {
      const [p, d] = e.finish!
      if (6n * p !== d * BigInt(ticks.get(e.id)!)) throw new Error("Finish changed for " + e.id)
      if (e.status === "Granted" && before.entries.find((o) => o.id === e.id)?.status !== "Granted") {
        for (const waiting of q.entries.filter((w) => w.status === "Waiting"))
          if (ticks.get(e.id)! > ticks.get(waiting.id)!) throw new Error("Passed an earlier finish")
        checked++
      }
    }
  }
  expect(checked).toBeGreaterThan(1000)
})

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const childRules = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = childRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("child") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const worker = Statechart.make(Worker)
const poolRules = Rules.of<typeof PoolOwner>()
class PoolOwner extends State.Atomic<PoolOwner>()("PoolOwner") {
  static rules = poolRules(this, ({ provide, spawn, invoke, on }) => [
    provide(Pool, { capacity: 1 }),
    spawn(worker),
    invoke(Borrow, () => ({ permit: Pool.acquire("parent") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const pool = Statechart.make(PoolOwner)
it.effect(
  "sole-permit parent and child contention uses one queue and wakes the child only after release",
  () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const release = yield* Deferred.make<void>()
      const child = yield* Deferred.make<void>()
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
          release: ({ value, exit }) =>
            Effect.sync(() => {
              released.push(value + ":" + exit._tag)
            }),
          releaseGrant: ({ key, disposition }) =>
            Effect.sync(() => {
              grants.push(key + ":" + disposition)
            }),
        }),
      )
      const borrow = Borrow.of(({ input }) =>
        input.permit === "parent"
          ? Deferred.await(release)
          : Effect.andThen(Deferred.succeed(child, undefined), Effect.never),
      )
      yield* worker.register({ activities: { Borrow: borrow } })
      yield* pool.register({ activities: { Borrow: borrow } }).pipe(Effect.provide(provider))
      const handle = (yield* pool.client)(Statechart.id("pool"))
      yield* handle.start()
      const other = yield* handle.child(worker)
      yield* TestClock.adjust(0)
      const ledger = yield* e.resourceLedger(pool.name, handle.id)
      const selection = pool.resource(Pool).ledger
      const current = yield* handle.read(selection)
      expect(Option.getOrThrow(current).requests).toHaveLength(2)
      expect(yield* Stream.runHead(handle.observe(selection))).toEqual(Option.some(current))
      const entries = ledger.providers[0]!.ledger.entries
      expect(entries.map((x) => [x.key, x.status])).toEqual([
        ["parent", "Granted"],
        ["child", "Waiting"],
      ])
      expect((yield* other.snapshot).activities[0]?.status).toBe("Waiting")
      expect(acquired).toEqual(["parent"])
      yield* Deferred.succeed(release, undefined)
      yield* Deferred.await(child)
      yield* TestClock.adjust(0)
      expect(released).toEqual(["parent:Success"])
      expect(grants).toEqual(["parent:Succeeded"])
      expect(acquired).toEqual(["parent", "child"])
      expect(
        (yield* e.resourceLedger(pool.name, handle.id)).providers[0]!.ledger.entries.map((x) => x.key),
      ).toEqual(["child"])
      yield* handle.interrupt
      yield* TestClock.adjust(1)
      expect(released).toContain("child:Failure")
      expect(grants).toContain("child:Cancelled")
      expect((yield* e.resourceLedger(pool.name, handle.id)).providers[0]!.ledger.entries).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

const services = Layer.mergeAll(
  Layer.succeed(Send.DecodeRevision)((s) => Number(s)),
  Layer.succeed(Send.EncodeRevision)((n) => String(n)),
)
const edit = (id: string) => Send.staged({ editId: id, submission: "t/" + id }, "private-t/" + id)
it.effect(
  "Send publishes the key and authorizes erasure of A in the same commit that starts B, while A settlement is blocked",
  () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const unblock = yield* Deferred.make<void>()
      const prepared = yield* Deferred.make<void>()
      const erasing = yield* Deferred.make<void>()
      const confirm = yield* Deferred.make<void>()
      const second = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const erasedB = yield* Deferred.make<void>()
      const operations: string[] = []
      const eraseEvidence: Array<readonly [string, number, unknown]> = []
      const material: string[] = []
      const submission = Send.Submission.toLayer(
        Send.Submission.of({
          acquire: ({ key }) => Effect.succeed({ text: "private-" + key }),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
          settle: ({ key, commit, evidence }) =>
            Effect.gen(function* () {
              eraseEvidence.push([key, commit.seq, evidence])
              operations.push("erase " + key)
              if (key === "t/A") {
                yield* Deferred.succeed(erasing, undefined)
                yield* Deferred.await(confirm)
              }
              operations.push("erased " + key)
              if (key === "t/B") yield* Deferred.succeed(erasedB, undefined)
            }),
        }),
      )
      const transcript = Send.Transcript.toLayer(
        Send.Transcript.of({
          prepare: ({ material: m }) =>
            Effect.gen(function* () {
              material.push(m.append)
              if (m.base === 0) {
                yield* Deferred.succeed(prepared, undefined)
                yield* Deferred.await(unblock)
              } else {
                yield* Deferred.succeed(second, undefined)
                yield* Deferred.await(finish)
              }
              return m.base + 1
            }),
          abandon: () => Effect.die("committed output must not be abandoned"),
          settle: ({ key }) =>
            Effect.sync(() => {
              operations.push("publish " + key)
            }),
        }),
      )
      yield* Send.AuditChart.register({ activities: { Scan: () => Effect.void } })
      yield* Send.SendChart.register({
        activities: { Write: Send.write },
        timers: { Deadline: ({ input }) => input.milliseconds },
        retries: { Backoff: ({ input }) => ({ times: input.limit }) },
      }).pipe(Effect.provide(Layer.mergeAll(submission, transcript, services)))
      const handle = (yield* Send.SendChart.client)(Statechart.id("send"))
      yield* handle.start({ thread: "t", head: 0 }).pipe(Effect.provide(services))
      const original = yield* handle.send.Submit(edit("A"))
      expect(original).toMatchObject({ _tag: "Handled", position: { seq: 2 } })
      yield* Deferred.await(prepared)
      yield* handle.send.Submit(edit("B"))
      expect(Option.getOrThrow((yield* handle.snapshot).at(Send.Send)).queue.map((m) => m.editId)).toEqual([
        "A",
        "B",
      ])
      yield* Deferred.succeed(unblock, undefined)
      yield* Deferred.await(erasing)
      yield* Deferred.await(second)
      expect(operations).toEqual(["publish 1", "erase t/A"])
      expect(material).toEqual(["private-t/A", "private-t/B"])
      const during = yield* handle.snapshot
      const replayed = yield* Send.submit(handle, edit("A"))
      expect(replayed.reply).toEqual(original)
      expect(replayed.retire(edit("A"))).toBeUndefined()
      const draft = edit("B")
      expect(replayed.retire(draft)).toBe(draft)
      const changed = Send.staged(edit("A").edit, "different bytes under the same key")
      expect(replayed.retire(changed)).toBe(changed)
      expect((yield* Effect.flip(handle.send.Submit(changed)))._tag).toBe("Conflict")
      expect((yield* handle.snapshot).seq).toBe(during.seq)
      expect(during.states).toMatchObject([
        { head: 1, queue: [edit("B").edit] },
        { pending: edit("B").edit },
      ])
      expect(eraseEvidence).toEqual([
        [
          "t/A",
          during.activities[0]!.revision,
          expect.objectContaining({ editId: "A", messageId: expect.any(String) }),
        ],
      ])
      expect(during.activities[0]!.input).toMatchObject({ base: 1, editId: "B" })
      yield* Deferred.succeed(finish, undefined)
      const ready = yield* waitFor(e, Send.SendChart.name, handle.id, (s) =>
        s.configuration.includes("Ready"),
      )
      expect(ready.states[0]).toMatchObject({ head: 2, queue: [] })
      yield* Deferred.await(erasedB)
      yield* Deferred.succeed(confirm, undefined)
      yield* TestClock.adjust(1)
      expect(operations).toEqual([
        "publish 1",
        "erase t/A",
        "publish 2",
        "erase t/B",
        "erased t/B",
        "erased t/A",
      ])
      expect(yield* handle.send.Submit(edit("A"))).toEqual(original)
      yield* TestClock.adjust(99)
      expect((yield* Effect.flip(handle.send.Submit(edit("A"))))._tag).toBe("ReceiptExpired")
      expect((yield* handle.snapshot).seq).toBe(ready.seq)
      expect(material).toEqual(["private-t/A", "private-t/B"])
      const diary = yield* handle.timeline()
      expect(JSON.stringify(diary)).not.toContain("private-")
      expect(
        (yield* e.resourceLedger(Send.SendChart.name, handle.id)).providers.every(
          (p) => !p.ledger.entries.length,
        ),
      ).toBe(true)
    }).pipe(Effect.provide(Engine.layerMemoryWith({ receiptLifetimeMillis: 100 }))),
)

it("refuses a pool whose scheduling this release does not know", () => {
  const ledger = Q.empty(1)
  const later = { ...ledger, policy: { _tag: "deadlineFirst" } } as unknown as Q.Ledger
  expect(() => Q.validate(later)).toThrow("ResourceSchedulingPolicyUnknown (deadlineFirst)")
})

it("checks the distinct waiting authorities in a nested Activity input", () => {
  const A = Resource.make("A", { key: Schema.String, resource: Schema.String })
  const B = Resource.make("B", { key: Schema.String, resource: Schema.String })
  const wait = A.Input.pipe(Resource.wait)
  const one = Activity.make("One", {
    input: Schema.Struct({ first: wait, second: wait }),
    success: Schema.Void,
  })
  expect(one.name).toBe("One")
  const input = Schema.Struct({ first: wait, second: Schema.Array(B.Input.pipe(Resource.wait)) })
  // @ts-expect-error Two distinct waiting Resources cannot share an Activity.
  expect(() => Activity.make("Two", { input, success: Schema.Void })).toThrow(
    "MultipleWaitingResourceAuthorities",
  )
})

it("keeps a deletion watermark and ignores repeated or out-of-order settlements", () => {
  let reads = 0
  const load = () => ++reads
  const put = Resource.orderedSettlement(undefined, { _tag: "Publish", order: 2 }, load)
  expect(put).toEqual({ _tag: "Published", order: 2, value: 1 })
  expect(Resource.orderedSettlement(put, { _tag: "Publish", order: 2 }, load)).toBe(put)
  const deleted = Resource.orderedSettlement(put, { _tag: "Expire", order: 5 }, load)
  expect(deleted).toEqual({ _tag: "Deleted", order: 5 })
  expect(Resource.orderedSettlement(deleted, { _tag: "Publish", order: 3 }, load)).toBe(deleted)
  const again = Resource.orderedSettlement(deleted, { _tag: "Publish", order: 7 }, load)
  expect(again).toEqual({ _tag: "Published", order: 7, value: 2 })
  expect(Resource.orderedSettlement(again, { _tag: "Acknowledge", order: 6 }, load)).toBe(again)
})

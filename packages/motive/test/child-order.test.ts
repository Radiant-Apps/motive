import { expect, it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import { Retry, Rules, State, Statechart, States, StatechartEngine as Engine } from "@radiantops/motive"
import { Checkpoint, Delivery, Kernel, Snapshot, compile } from "@radiantops/motive/driver"
import { waitFor } from "./contract.js"

const Projected = Schema.TaggedStruct("Projected", { value: Schema.Int })
const Finish = Schema.TaggedStruct("Finish", {})
const Fail = Schema.TaggedStruct("Fail", {})
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Active, Done, Failed])
}
class Active extends State.Atomic<Active>()("Active") {
  static rules = workerRules(this, ({ entry, on }) => [
    entry().emit(Projected, () => ({ value: 1 })),
    on(Finish, Done).emit(Projected, () => ({ value: 2 })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Done extends State.Done<Done>()("Done") {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
const worker = Statechart.make(Worker, { accepts: [Finish, Fail] })
const Jobs = worker.each("Jobs")
const Again = Retry.make("Again", { version: "r1" })
const rules = Rules.of<typeof Parent>()
class Parent extends State.Atomic<Parent>()("Parent", {
  seen: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Jobs, () => ["alpha"]).retry(Again),
    on(Jobs.emits.Projected).update(Parent, ({ state, event }) => ({
      seen: [...state.seen, event.payload.event.value],
    })),
    on(Jobs.MemberDone),
    on(Jobs.MemberError),
  ])
}
const parent = Statechart.make(Parent)
const program = compile(parent)
const birth = Kernel.boot(program).snapshot
const first = birth.children[0]!
const mount = program.mounts[first.mount]!
const emit = (n: number, member = first) => ({
  ...member,
  _tag: "ChildEmit" as const,
  address: "Projected",
  n,
  event: Projected.make({ value: n }),
})
const finish = (through: number) => ({
  ...first,
  _tag: "ChildOutcome" as const,
  through,
  exit: Exit.succeed(undefined),
})
const header: Delivery.Header = {
  mountId: mount.id,
  key: "alpha",
  packet: { _tag: "ChildEmit", ref: first.ref, attempt: 1, address: "Projected", n: 1 },
}

it("holds an early result until all subscribed child emits commit in order and counts each once", () => {
  for (const late of [emit(2), finish(2)]) {
    const gap = Kernel.step(program, birth, late)
    expect(gap.outcome).toBe("Gap")
    expect(gap.committed).toBe(false)
    expect(gap.snapshot).toBe(birth)
  }
  const one = Kernel.step(program, birth, emit(1))
  expect(Kernel.memberDeltas(one, birth, emit(1))).toMatchObject([
    { mountId: mount.id, key: "alpha", before: { childThrough: 0 }, after: { childThrough: 1 } },
  ])
  const head = one.snapshot
  Snapshot.validate(program, head)
  expect(Kernel.step(program, head, emit(1))).toMatchObject({ committed: false, outcome: "Duplicate" })
  expect(Kernel.step(program, head, finish(0))).toMatchObject({ committed: false, outcome: "Stale" })
  expect(Kernel.step(program, head, finish(2))).toMatchObject({ committed: false, outcome: "Gap" })
  const two = Kernel.step(program, head, emit(2)).snapshot
  const done = Kernel.step(program, two, finish(2)).snapshot
  Snapshot.validate(program, done)
  expect(done.states[0]).toMatchObject({ seen: [1, 2] })
  expect(done.seq).toBe(4)
  expect(done.children[0]).toMatchObject({ status: "Settled", childThrough: 2 })
  expect(Delivery.resolve(done, header)).toBeUndefined()
  expect(Kernel.step(program, done, emit(3)).committed).toBe(false)
})

it("starts a new emission prefix on retry and refuses a late packet from the prior attempt", () => {
  const retry = {
    ...first,
    _tag: "ChildRetry" as const,
    through: 1,
    journal: {
      policy: "Again",
      version: "r1",
      firstFailure: "retry",
      evaluations: [{ at: 1, error: "retry" }],
      deadline: 3,
    },
  }
  expect(Kernel.step(program, birth, retry).outcome).toBe("Gap")
  const one = Kernel.step(program, birth, emit(1)).snapshot
  const waiting = Kernel.step(program, one, retry).snapshot
  Snapshot.validate(program, waiting)
  expect(waiting.children[0]).toMatchObject({ status: "Retrying", childThrough: 1 })
  const next = Kernel.step(program, waiting, { ...first, _tag: "Retry" }, { now: 3 }).snapshot
  Snapshot.validate(program, next)
  const second = next.children[0]!
  expect(second).toMatchObject({ attempt: 2, childThrough: 0 })
  expect(Delivery.resolve(next, header)).toBeUndefined()
  expect(Kernel.step(program, next, emit(2)).outcome).toBe("Stale")
  const delivered = Kernel.step(program, next, emit(1, second)).snapshot
  expect(delivered.states[0]).toMatchObject({ seen: [1, 1] })
})

it("resolves header identity by mount, member, kind, ref and attempt, and rejects corrupt counts", () => {
  const codec = Schema.fromJsonString(Delivery.Header)
  const decode = Schema.decodeSync(codec)
  const parsed = decode(Schema.encodeSync(codec)(header))
  expect(Delivery.resolve(birth, parsed)).toBe(first)
  expect(Delivery.resolve(birth, { ...parsed, mountId: "removed" })).toBeUndefined()
  expect(Delivery.resolve(birth, { ...parsed, key: "beta" })).toBeUndefined()
  expect(Delivery.resolve(birth, { ...parsed, packet: { ...parsed.packet, ref: "stale" } })).toBeUndefined()
  const occurrence = { ref: first.ref, attempt: 1 }
  expect(Delivery.resolve(birth, { ...parsed, packet: { ...occurrence, _tag: "Timer" } })).toBeUndefined()
  for (const packet of [
    { ...header.packet, n: 0 },
    { ...occurrence, _tag: "ChildOutcome" },
    { ...occurrence, _tag: "Begin", delivery: 2 },
    { ...occurrence, _tag: "Published", confirmation: { provider: "db", path: ["output", 0] } },
  ])
    expect(() => decode(JSON.stringify({ ...header, packet }))).toThrow(Schema.SchemaError)
  for (const childThrough of [1, -1, NaN]) {
    expect(() => Checkpoint.work(birth, mount, { ...first, childThrough }, {})).toThrow(
      "InvalidMemberPhase",
    )
  }
})

it.effect(
  "delivers the failed child prefix, retries from one, and settles after the final projection",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* worker.register()
      yield* parent.register({ retries: { Again: () => ({ times: 1 }) } })
      const client = (yield* parent.client)(Statechart.id("ordered"))
      yield* client.start()
      const initial = yield* waitFor(
        engine,
        parent.name,
        client.id,
        (s) => s.children[0]?.childThrough === 1,
      )
      const original = yield* client.child(Jobs, "alpha", initial)
      yield* original.send.Fail()
      const replacement = yield* waitFor(
        engine,
        parent.name,
        client.id,
        (s) => s.children[0]?.attempt === 2 && s.children[0].childThrough === 1,
      )
      const next = yield* client.child(Jobs, "alpha", replacement)
      expect(next.id).not.toBe(original.id)
      yield* next.send.Finish()
      const settled = yield* waitFor(
        engine,
        parent.name,
        client.id,
        (s) => s.children[0]?.status === "Settled",
      )
      expect(settled.children[0]).toMatchObject({ attempt: 2, childThrough: 2 })
      expect(settled.states[0]).toMatchObject({ seen: [1, 1, 2] })
      Snapshot.validate(program, settled)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

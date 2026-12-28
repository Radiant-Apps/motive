import { expect, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import {
  Activity,
  check,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
} from "@radiantops/motive"
import { waitFor } from "./contract.js"

class SetCount extends Schema.TaggedClass<SetCount, { readonly brand: unique symbol }>()("SetCount", {
  n: Schema.FiniteFromString,
}) {
  double() {
    return this.n * 2
  }
}
const Clear = Schema.TaggedStruct("Clear", {})
const App = Namespace.make(["App", "Counter"], Schema.Union([SetCount, Clear]))
const Other = Namespace.make("Other", [SetCount])
const Extra = Schema.TaggedUnion({ Increment: {}, Decrement: {} })
const rules = Rules.of<typeof Counter>()
class Counter extends State.Atomic<Counter>()("Counter", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(App).update(Counter, ({ event }) => ({ count: event._tag === "SetCount" ? event.double() : 0 })),
    on(Other).update(Counter, ({ event }) => ({ count: event.n })),
    on(Extra).update(Counter, ({ target, event }) => ({
      count: target.count + (event._tag === "Increment" ? 1 : -1),
    })),
  ])
}
const counter = Statechart.make(Counter, { accepts: [App, [Schema.Never, [Other]], Extra] })
it("preserves the original instance and both qualified addresses in each codec direction", () => {
  const value = Schema.decodeSync(App)({ _tag: "App/Counter/SetCount", n: "21" })
  expect(value).toBeInstanceOf(SetCount)
  if (value._tag !== "SetCount") throw new Error("wrong case")
  expect(value.double()).toBe(42)
  expect(Schema.encodeSync(Other)(value)).toEqual({ _tag: "Other/SetCount", n: "21" })
  expect(Schema.encodeSync(App)(value)).toEqual({ _tag: "App/Counter/SetCount", n: "21" })
  expect(App[Namespace.TypeId].members).toEqual([App.SetCount, App.Clear])
  const prepared = Namespace.prepare(Other.SetCount, value)
  expect(Namespace.isPrepared(prepared)).toBe(true)
  expect(Namespace.isPrepared({ ...prepared })).toBe(false)
  expect(() => Namespace.make("done.bad", [Clear])).toThrow("ReservedEventPrefix")
})
it.effect("keeps nested send addresses distinct and validates the bare payload on the wire", () =>
  Effect.gen(function* () {
    const e = yield* Engine.StatechartEngine
    expect(check(counter).manifest.accepts).toEqual([
      "App/Counter/Clear",
      "App/Counter/SetCount",
      "Decrement",
      "Increment",
      "Other/SetCount",
    ])
    yield* counter.register()
    const c = (yield* counter.client)(Statechart.id("counter"))
    yield* c.start()
    const read = Effect.map(c.snapshot, (s) => Option.getOrThrow(s.at(Counter)).count)
    yield* c.send.App.Counter.SetCount({ n: 7 })
    expect(yield* read).toBe(14)
    yield* c.send.Other.SetCount({ n: 7 })
    expect(yield* read).toBe(7)
    yield* c.send.Increment()
    expect(yield* read).toBe(8)
    yield* c.send.App.Counter.Clear()
    expect(yield* read).toBe(0)
    expect((yield* Effect.flip(e.send(counter.name, c.id, { _tag: "SetCount", n: "7" })))._tag).toBe(
      "EventTagMustBelongToChartAlphabet",
    )
    expect((yield* Effect.flip(e.send(counter.name, c.id, { _tag: "Other/SetCount", n: 7 })))._tag).toBe(
      "MalformedEvent",
    )
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("carries a nested address from an authored parent send to a mounted child", () =>
  Effect.gen(function* () {
    const e = yield* Engine.StatechartEngine
    const rules = Rules.of<typeof Parent>()
    class Parent extends State.Atomic<Parent>()("Parent") {
      static rules = rules(this, ({ spawn, entry }) => [
        spawn(counter),
        entry().send(counter.events.App.Counter.SetCount, () => ({ n: 8 })),
      ])
    }
    const parent = Statechart.make(Parent)
    yield* counter.register()
    yield* parent.register()
    const c = (yield* parent.client)(Statechart.id("parent"))
    yield* c.start()
    const child = yield* c.child(counter)
    const s = yield* waitFor(e, counter.name, child.id, (s) => s.seq === 2)
    expect(Option.getOrThrow(s.at(Counter)).count).toBe(16)
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("uses qualified Activity sends as private sources for a namespace listener", () =>
  Effect.gen(function* () {
    const Worker = Activity.make("Worker", { success: Schema.Never, sends: [App.Clear, App.SetCount] })
    const rules = Rules.of<typeof Host>()
    class Host extends State.Atomic<Host>()("Host", { value: Schema.optionalKey(Schema.Int) }) {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Worker),
        on(App).update(Host, ({ event }) => ({ value: event._tag === "Clear" ? 0 : event.double() })),
      ])
    }
    const chart = Statechart.make(Host)
    expect(chart.accepts).toEqual([])
    const e = yield* Engine.StatechartEngine
    yield* chart.register({
      activities: {
        Worker: ({ send }) =>
          Effect.gen(function* () {
            yield* send(Namespace.prepare(App.SetCount, new SetCount({ n: 42 })))
            return yield* Effect.never
          }),
      },
    })
    const c = (yield* chart.client)(Statechart.id("private"))
    yield* c.start()
    const s = yield* waitFor(e, chart.name, c.id, (s) => Option.getOrThrow(s.at(Host)).value !== undefined)
    expect(Option.getOrThrow(s.at(Host)).value).toBe(84)
    expect((yield* Effect.flip(e.send(chart.name, c.id, { _tag: "App/Counter/Clear" })))._tag).toBe(
      "EventTagMustBelongToChartAlphabet",
    )
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const A = Schema.TaggedStruct("A", {})
const B = Schema.TaggedStruct("B", { n: Schema.Int })
const C = Schema.TaggedStruct("C", { n: Schema.Int })
const all = Schema.Union([A, B, C])
it("excludes guarded siblings from a union complement even when their guard declines", () => {
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Empty, Done])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {
    static rules = rules(this, ({ on }) => [
      on(A).when(() => false),
      on(all, Done).except([A], ({ event }) => event.n),
    ])
  }
  class Done extends State.Done<Done>()("Done", Schema.Int) {}
  const chart = Statechart.make(Root, { accepts: all })
  const sim = Effect.runSync(Simulator.make(chart))
  expect(Result.getOrThrow(sim.send(A.make({}))).snapshot).toBe(sim.snapshot)
  expect(Result.getOrThrow(sim.send(B.make({ n: 3 }))).snapshot.value).toBe(3)
  expect(Result.getOrThrow(sim.send(C.make({ n: 4 }))).snapshot.value).toBe(4)
})
it("checks exclusions against siblings and the chart-wide alphabet", () => {
  const rules = Rules.of<typeof OtherRoot>()
  class OtherRoot extends State.Atomic<OtherRoot>()("OtherRoot") {
    static rules = rules(this, ({ on }) => [on(A), on(B), on(all).except([A])])
  }
  expect(() => {
    Statechart.make(OtherRoot, { accepts: all })
  }).toThrow("UnionExclusionsMustMatchSiblings")
  const extra = Rules.of<typeof Wider>()
  class Wider extends State.Atomic<Wider>()("Wider") {
    static rules = extra(this, ({ on }) => [on(A), on(all).except([A]), on(Clear)])
  }
  expect(() => {
    Statechart.make(Wider, { accepts: [all, Clear] })
  }).toThrow("UnionMustCoverAlphabet")
})

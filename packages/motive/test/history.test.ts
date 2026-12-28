import { expect, it } from "vitest"
import { Effect, Option, Schema } from "effect"
import { check, HistoryDefault, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Kernel } from "@radiantops/motive/driver"
const Open = Schema.TaggedStruct("Open", {})
const Close = Schema.TaggedStruct("Close", {})
const Opened = Schema.TaggedStruct("Opened", { count: Schema.Finite })
const Timeout = Timer.relative("Timeout")
const rules = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Away, Home])
  static rules = rules(this, ({ arm, on }) => [arm(Timeout), on(Timeout.Done)])
}
class Away extends State.Atomic<Away>()("Away") {
  static rules = rules(this, ({ on }) => [on(Open, Last)])
}
class Home extends State.Compound<Home>()("Home") {
  static states = States.make(() => [Initial, Editing, Last])
  static rules = rules(this, ({ on }) => [on(Close, Away)])
}
class Initial extends State.Atomic<Initial>()("Initial") {}
class Editing extends State.Atomic<Editing>()("Editing", { text: Schema.String }) {
  static rules = rules(this, ({ entry }) => [
    entry().update(Editing, ({ target }) => ({ text: target.text + "!" })),
  ])
}
class Last extends State.DeepHistory()("Last") {
  static default = HistoryDefault.make(
    this,
    () => Editing,
    ({ meta }) => ({ text: "start-" + meta.seq }),
  )
    .update(Root, ({ target }) => ({ count: target.count + 1 }))
    .emit(
      Opened,
      Query.gen(function* () {
        return { count: (yield* Root).count }
      }),
    )
    .cancel(Timeout)
    .restart(Timeout)
}
const chart = Statechart.make(Root, { accepts: [Open, Close] })

it("orders fallback actions after owner entry and skips them on deep restoration", () => {
  const p = check(chart)
  const s = Kernel.boot(p)
  const open = Kernel.step(p, s.snapshot, { _tag: "Event", event: Open.make({}) })
  const emits = open.plan.filter((x) => x._tag === "Emit")
  expect(emits).toMatchObject([{ event: { _tag: "Opened", count: 1 }, origin: { phase: "history" } }])
  const event: Statechart.EmitOf<typeof chart> = Opened.make({ count: 1 })
  expect(emits[0]!.event).toEqual(event)
  expect(Option.getOrThrow(open.snapshot.at(Editing)).text).toBe("start-2!")
  expect(open.snapshot.timers[0]!.ref).not.toBe(s.snapshot.timers[0]!.ref)
  const closed = Kernel.step(p, open.snapshot, { _tag: "Event", event: Close.make({}) })
  const restored = Kernel.step(p, closed.snapshot, { _tag: "Event", event: Open.make({}) })
  expect(Option.getOrThrow(restored.snapshot.at(Editing)).text).toBe("start-2!!")
  expect(restored.snapshot.timers[0]!.ref).toBe(open.snapshot.timers[0]!.ref)
  expect(Option.getOrThrow(restored.snapshot.at(Root)).count).toBe(1)
  expect(restored.plan.some((x) => x._tag === "Emit")).toBe(false)
  expect(HistoryDefault.isHistoryDefault({ ...Last.default })).toBe(false)
})

it("rejects declarations on non-bookmarks and copied defaults", () => {
  class Bad extends State.Atomic<Bad>()("Bad") {
    static default = Last.default
  }
  expect(() => {
    Statechart.make(Bad)
  }).toThrow("OnlyHistoryCanDeclareDefault")
  class BadHistory extends State.DeepHistory()("BadHistory") {
    static default = { ...Last.default }
  }
  class Host extends State.Compound<Host>()("Host") {
    static states = States.make(() => [Initial, BadHistory])
  }
  expect(() => {
    Statechart.make(Host)
  }).toThrow("HistoryNeedsDefault")
})

const Forward = Schema.TaggedStruct("Forward", {})
const Deep = Schema.TaggedStruct("Deep", {})
const Shallow = Schema.TaggedStruct("Shallow", {})
const both = Rules.of<typeof Tree>()
class Tree extends State.Compound<Tree>()("Tree") {
  static states = States.make(() => [Pair, Hidden])
}
class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [A, B, D, S])
  static rules = both(this, ({ on }) => [on(Close, Hidden)])
}
class A extends State.Compound<A>()("A") {
  static states = States.make(() => [A0, A1])
}
class A0 extends State.Atomic<A0>()("A0") {
  static rules = both(this, ({ on }) => [on(Forward, A1)])
}
class A1 extends State.Atomic<A1>()("A1") {}
class B extends State.Compound<B>()("B") {
  static states = States.make(() => [B0, B1])
}
class B0 extends State.Atomic<B0>()("B0") {
  static rules = both(this, ({ on }) => [on(Forward, B1)])
}
class B1 extends State.Atomic<B1>()("B1") {}
class D extends State.DeepHistory()("D") {
  static default = HistoryDefault.make(this, () => B0)
}
class S extends State.ShallowHistory()("S") {
  static default = HistoryDefault.make(this, () => A0)
}
class Hidden extends State.Atomic<Hidden>()("Hidden") {
  static rules = both(this, ({ on }) => [on(Deep, D), on(Shallow, S)])
}
it("restores both parallel regions deeply or their direct roots shallowly", () => {
  const p = check(Statechart.make(Tree, { accepts: [Forward, Close, Deep, Shallow] }))
  const before = Kernel.boot(p).snapshot
  const moved = Kernel.step(p, before, { _tag: "Event", event: Forward.make({}) }).snapshot
  const paused = Kernel.step(p, moved, { _tag: "Event", event: Close.make({}) }).snapshot
  expect(moved.configuration).toEqual(["", "Pair", "Pair.A", "Pair.A.A1", "Pair.B", "Pair.B.B1"])
  expect(Kernel.step(p, paused, { _tag: "Event", event: Deep.make({}) }).snapshot.configuration).toEqual(
    moved.configuration,
  )
  expect(Kernel.step(p, paused, { _tag: "Event", event: Shallow.make({}) }).snapshot.configuration).toEqual(
    before.configuration,
  )
})

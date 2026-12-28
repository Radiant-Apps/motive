import { Effect, Option, Result, Schema } from "effect"
import { expect, it } from "vitest"
import {
  check,
  Component,
  Guard,
  Namespace,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { compile, Kernel } from "@radiantops/motive/driver"

const Reset = Schema.TaggedStruct("Reset", {})
const reset = Reset.make({})
const ok = Result.getOrThrow
const fresh = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("fresh")))

it("distinguishes a missing, departing and freshly installed parallel peer", () => {
  const rules = Rules.of<typeof Both>()
  class Both extends State.Parallel<Both>()("Both") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Atomic<Left>()("Left", { mark: fresh }) {
    static rules = rules(this, ({ entry, on }) => [
      entry().update(
        Left,
        Query.map(Query.option(Right), (right) => ({
          mark: Option.isSome(right) ? right.value.mark : "none",
        })),
      ),
      on(Reset, Both),
    ])
  }
  class Right extends State.Atomic<Right>()("Right", { mark: fresh }) {
    static rules = rules(this, ({ exit }) => [exit().update(Right, () => ({ mark: "departing" }))])
  }
  const chart = Statechart.make(Both, { accepts: [Reset] })
  const read = chart.select(
    Query.gen(function* () {
      return [(yield* Left).mark, (yield* Right).mark]
    }),
  )
  const s = Effect.runSync(Simulator.make(chart))
  expect(Selection.option(read, s.snapshot)).toEqual(Option.some(["none", "fresh"]))
  expect(Selection.option(read, ok(s.send(reset)).snapshot)).toEqual(Option.some(["departing", "fresh"]))
})

it("requires a strict peer during entry to have entered already", () => {
  const rules = Rules.of<typeof Both>()
  class Both extends State.Parallel<Both>()("Both") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Atomic<Left>()("Left", { mark: fresh }) {
    static rules = rules(this, ({ entry }) => [
      entry().update(
        Left,
        Query.gen(function* () {
          return { mark: (yield* Right).mark + "!" }
        }),
      ),
    ])
  }
  class Right extends State.Atomic<Right>()("Right", { mark: fresh }) {}
  class Reverse extends State.Parallel<Reverse>()("Reverse") {
    static states = States.make(() => [Right, Left])
  }
  const unsafe = check(Statechart.make(Both))
  expect(() => Kernel.boot(unsafe)).toThrow("StrictReadRequiresActiveState")
  const ready = Kernel.boot(check(Statechart.make(Reverse))).snapshot
  expect(Option.getOrThrow(ready.at(Left)).mark).toBe("fresh!")
})

const Review = Component.make(({ namespace }) => {
  const events = namespace(
    Schema.Union([Reset, Schema.TaggedStruct("Reopen", {}), Schema.TaggedStruct("Approve", {})]),
  )
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [
      on(events.Reset, Waiting).reenter(),
      on(events.Reopen, Review),
      on(events.Approve, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved") {}
  return Review
})
class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Legal, Editorial])
}
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Pair])
  static rules = deskRules(this, ({ on }) => [on(State.done(Pair))])
}
it("resets one placement for a leaf reentry and both for an enclosing compound target", () => {
  const desk = Statechart.make(Desk, {
    accepts: [
      Legal.events.Reset,
      Legal.events.Reopen,
      Legal.events.Approve,
      Editorial.events.Reset,
      Editorial.events.Reopen,
      Editorial.events.Approve,
    ],
  })
  const s = Effect.runSync(Simulator.make(desk))
  const approved = ok(
    s.send(Namespace.prepare(Editorial.events.Approve, Editorial.events.Approve.schema.make({}))),
  )
  const local = ok(approved.send(Namespace.prepare(Legal.events.Reset, reset)))
  expect(local.snapshot.configuration).toEqual([
    "",
    "Pair",
    "Pair.Legal",
    "Pair.Legal.Waiting",
    "Pair.Editorial",
    "Pair.Editorial.Approved",
  ])
  const enclosing = ok(
    approved.send(Namespace.prepare(Legal.events.Reopen, Legal.events.Reopen.schema.make({}))),
  )
  expect(enclosing.snapshot.configuration).toEqual(s.snapshot.configuration)
})

it("strips a hidden excess result field while preserving the declared result", () => {
  const value = { assignee: "Sam", summary: "done", extra: true }
  const projected: { assignee: string; summary: string } = value
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Open, Closed])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ on }) => [on(Reset, Closed, () => projected)])
  }
  class Closed extends State.Done<Closed>()(
    "Closed",
    Schema.Struct({ assignee: Schema.String, summary: Schema.String }),
  ) {}
  const sim = Effect.runSync(Simulator.make(Statechart.make(Root, { accepts: [Reset] })))
  expect(ok(sim.send(reset)).snapshot.value).toStrictEqual({ assignee: "Sam", summary: "done" })
  expect(value.extra).toBe(true)
})

it("retains root presence after interrupt while a child family becomes absent", () => {
  class Kid extends State.Atomic<Kid>()("Kid") {}
  const kids = Statechart.make(Kid).each("Kids")
  const rules = Rules.of<typeof Home>()
  class Home extends State.Atomic<Home>()("Home") {
    static rules = rules(this, ({ spawn }) => [spawn(kids, () => ["alpha"])])
  }
  const chart = Statechart.make(Home)
  const strict = chart.select(Query.each(kids))
  const optional = chart.select(Query.option(kids))
  const sim = Effect.runSync(Simulator.make(chart))
  expect(Object.keys(Option.getOrThrow(Selection.option(strict, sim.snapshot)))).toEqual(["alpha"])
  const stopped = ok(sim.interrupt()).snapshot
  expect(() => Selection.option(strict, stopped)).toThrow("StrictEachReadRequiresMountedSite")
  expect(Selection.option(optional, stopped)).toEqual(Option.some(Option.none()))
})

it("runs always before raised events, with the departed state absent at dispatch", () => {
  const Ping = Schema.TaggedStruct("Ping", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [One, Two, Three, Done])
  }
  class One extends State.Atomic<One>()("One") {
    static rules = rules(this, ({ exit, on }) => [exit().raise(Ping), on(Reset, Two)])
  }
  class Two extends State.Atomic<Two>()("Two") {
    static rules = rules(this, ({ always, on }) => [always(Three), on(Ping, One)])
  }
  class Three extends State.Atomic<Three>()("Three") {
    static rules = rules(this, ({ on }) => [on(Ping, Done).when(Guard.inactive(One))])
  }
  class Done extends State.Done<Done>()("Done") {}
  const p = compile(Statechart.make(Root, { accepts: [Reset] }))
  const d = Kernel.step(p, Kernel.boot(p).snapshot, { _tag: "Event", event: reset }, { trace: true })
  expect(d.snapshot._tag).toBe("Done")
  expect(d.microsteps).toBe(3)
  expect(d.trace?.length).toBe(4)
})

it("lets the earlier region win overlap and a later descendant displace an ancestor", () => {
  const Next = Schema.TaggedStruct("Next", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Both, First, Second])
  }
  class Both extends State.Parallel<Both>()("Both") {
    static states = States.make(() => [Left, Right])
    static rules = rules(this, ({ on }) => [on(Next, First)])
  }
  class Left extends State.Atomic<Left>()("Left") {
    static rules = rules(this, ({ on }) => [on(Reset, First)])
  }
  class Right extends State.Atomic<Right>()("Right") {
    static rules = rules(this, ({ on }) => [on(Reset, Second), on(Next, Second)])
  }
  class First extends State.Atomic<First>()("First") {}
  class Second extends State.Atomic<Second>()("Second") {}
  const s = Effect.runSync(Simulator.make(Statechart.make(Root, { accepts: [Reset, Next] })))
  expect(ok(s.send(reset)).snapshot.configuration).toEqual(["", "First"])
  expect(ok(s.send(Next.make({}))).snapshot.configuration).toEqual(["", "Second"])
})

it("counts initial entry toward 256 decisions and does not publish a 257th", () => {
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root", { remaining: Schema.Int }) {
    static rules = rules(this, ({ always }) => [
      always(Root)
        .when(({ state }) => state.remaining > 0)
        .update(Root, ({ target }) => ({ remaining: target.remaining - 1 })),
    ])
  }
  const program = check(
    Statechart.make(Root, { input: Schema.Int, init: ({ input }) => [new Root({ remaining: input })] }),
  )
  expect(Kernel.boot(program, 255, { trace: true }).trace).toHaveLength(256)
  expect(() => Kernel.boot(program, 256)).toThrow(/MicrostepLimitExceeded.*Root.*256/)
})

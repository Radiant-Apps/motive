import { expect, it } from "@effect/vitest"
import { Cause, Effect, Option, Result, Schema } from "effect"
import {
  Activity,
  Guard,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"
import { Kernel, compile } from "@radiantops/motive/driver"
import { waitFor } from "./contract.js"

const Go = Schema.TaggedStruct("Go", {})
const Letter = Schema.TaggedStruct("Letter", { text: Schema.String })
const Break = Activity.make("Break", { success: Schema.Never })
const rules = Rules.of<typeof Regions>()
class Regions extends State.Parallel<Regions>()("Regions", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ on }) => [
    on(Go)
      .update(Regions, ({ target }) => ({ text: target.text + "P" }))
      .emit(Letter, ({ state }) => ({ text: state.text })),
    on(State.defect(Regions)).update(Regions, ({ target }) => ({ text: target.text + "scope" })),
  ])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Break),
    on(Go)
      .update(Regions, ({ target }) => ({ text: target.text + "L" }))
      .emit(Letter, () => ({ text: "L" })),
    on(Break.Defect).update(Regions, ({ target }) => ({ text: target.text + "exact" })),
  ])
}
class Right extends State.Atomic<Right>()("Right") {}
const regions = Statechart.make(Regions, { accepts: [Go] })
it("K1 keeps noncommuting updates, notifications and trace in selecting-leaf order", () => {
  const program = compile(regions)
  const decision = Kernel.step(
    program,
    Kernel.boot(program).snapshot,
    { _tag: "Event", event: Go.make({}) },
    { trace: true },
  )
  expect(decision.snapshot.states[0]).toMatchObject({ text: "LP" })
  expect(decision.plan.flatMap((p) => (p._tag === "Emit" ? [p.event] : []))).toEqual([
    Letter.make({ text: "L" }),
    Letter.make({ text: "LP" }),
  ])
  expect(decision.trace![0]!.winners.map(({ source }) => source)).toEqual([1, 0])
})
it.effect("K2 a peer reaching the parent cannot also supervise a handled defect", () =>
  Effect.gen(function* () {
    const sim = yield* Simulator.make(regions, {})
    expect(Result.getOrThrow(sim.reject(Break, Cause.die("broken"))).snapshot.states[0]).toMatchObject({
      text: "exact",
    })
    yield* regions.register({ activities: { Break: () => Effect.die("broken") } })
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(regions.name, "example")
    const head = yield* waitFor(engine, regions.name, "example", (s) => s.seq > 1)
    expect(head.states[0]).toMatchObject({ text: "exact" })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

for (const replaced of [false, true]) {
  it("delivers an old completion only for its original lifetime, reenter=" + replaced, () => {
    const r = Rules.of<typeof Outer>()
    class Outer extends State.Compound<Outer>()("Outer") {
      static states = States.make(() => [Inner, Received])
      static rules = r(this, ({ on }) => [on(State.done(Inner), Received)])
    }
    class Inner extends State.Compound<Inner>()("Inner") {
      static states = States.make(() => [One, Two])
      static rules = r(this, ({ always }) => {
        const change = always(Two).when(Guard.done(Inner))
        return [replaced ? change.reenter() : change]
      })
    }
    class One extends State.Done<One>()("One") {}
    class Two extends State.Atomic<Two>()("Two") {}
    class Received extends State.Atomic<Received>()("Received") {}
    const d = Kernel.boot(compile(Statechart.make(Outer)))
    expect(d.snapshot.configuration).toEqual(replaced ? ["", "Inner", "Inner.Two"] : ["", "Received"])
  })
}

for (const first of [false, true]) {
  it("M6 captures a common initial family view, follower first=" + first, () => {
    const Ticks = Timer.relative("Tick").each("Ticks")
    const Counts = Activity.make("Count", { input: Schema.Int, success: Schema.Never }).each("Counts")
    const r = Rules.of<typeof Roster>()
    class Roster extends State.Atomic<Roster>()("Roster") {
      static rules = r(this, ({ arm, invoke }) => {
        const ticks = arm(Ticks, () => ["k"])
        const counts = invoke(
          Counts,
          Query.gen(function* () {
            return { fixed: Object.keys(yield* Ticks).length }
          }),
        )
        return first ? [counts, ticks] : [ticks, counts]
      })
    }
    const d = Kernel.boot(compile(Statechart.make(Roster)))
    expect(d.snapshot.timers).toHaveLength(1)
    expect(d.snapshot.activities[0]!.input).toBe(0)
  })
}

it("M7 invokes the actual class for fresh lifetimes, transitions and patches", () => {
  let entries = 0
  const r = Rules.of<typeof Flow>()
  class Flow extends State.Compound<Flow>()("Flow") {
    static states = States.make(() => [Open, Rich])
  }
  class Open extends State.Atomic<Open>()("Open") {
    readonly index = ++entries
    static rules = r(this, ({ on }) => [on(Go, Rich, () => ({ name: "A" }))])
  }
  class Rich extends State.Atomic<Rich>()("Rich", { name: Schema.NonEmptyString }) {
    readonly #prefix = "private:"
    readonly label = this.#prefix + this.name
    readonly fromConstructor = this.name
    describe() {
      return this.#prefix + this.fromConstructor
    }
    static rules = r(this, ({ on }) => [on(Go).update(Rich, () => ({ name: "B" }))])
  }
  const program = compile(Statechart.make(Flow, { accepts: [Go] }))
  expect(entries).toBe(0)
  const start = Kernel.boot(program).snapshot
  expect(Option.getOrThrow(start.at(Open)).index).toBe(1)
  expect(Option.getOrThrow(Kernel.boot(program).snapshot.at(Open)).index).toBe(2)
  const go = { _tag: "Event", event: Go.make({}) } as const
  const a = Kernel.step(program, start, go).snapshot
  const b = Kernel.step(program, a, go).snapshot
  for (const [head, name] of [
    [a, "A"],
    [b, "B"],
  ] as const) {
    const data = Option.getOrThrow(head.at(Rich))
    expect(data).toBeInstanceOf(Rich)
    expect(data.label).toBe("private:" + name)
    expect(data.describe()).toBe(data.label)
  }
})

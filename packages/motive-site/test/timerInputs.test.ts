import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime, Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Bench } from "../src/demos/timerInputs/model.js"

it("arms a defaulted scalar with an explicit numeric producer", () => {
  const T = Timer.relative("Delay", {
    input: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1200))),
  })
  const rules = Rules.of<typeof Waiting>()
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(T, () => 1200), on(T.Done)])
  }
  const chart = Statechart.make(Waiting)
  const run = Effect.runSync(Simulator.make(chart, { timers: { Delay: ({ input }) => input } }))
  expect(run.snapshot.timers[0]).toMatchObject({ input: 1200, deadline: 1200 })
})

it("allows an inputless binding to vary by instance and converts numeric NaN to zero", () => {
  const T = Timer.relative("Delay")
  const rules = Rules.of<typeof Waiting>()
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(T), on(T.Done)])
  }
  const chart = Statechart.make(Waiting)
  const run = (name: string) =>
    Effect.runSync(
      Simulator.make(chart, {
        name,
        startAt: DateTime.makeUnsafe(400),
        timers: {
          Delay: ({ input, meta }) => {
            expect(input).toBeUndefined()
            return meta.instanceId === "fixed" ? 1600 : Number.NaN
          },
        },
      }),
    )
  expect(run("fixed").snapshot.timers[0]?.deadline).toBe(2000)
  expect(run("immediate").snapshot.timers[0]?.deadline).toBe(400)
})

it.each(["relative", "absolute"] as const)("changes and restarts a %s timer in one step", (mode) => {
  const bench = new Bench(mode)
  bench.dispatch("advance")
  bench.dispatch("both")
  expect(bench.read()).toMatchObject({
    current: 2400,
    captured: 2400,
    deadline: mode === "relative" ? 2800 : 2400,
    seq: 2,
  })
  expect(bench.comparison?.before.captured).toBe(1200)
  bench.dispatch("preset:3600")
  expect(bench.comparison).toBeUndefined()
  bench.dispatch("both")
  expect(bench.read()).toMatchObject({ current: 600, captured: 600, seq: 4 })
})

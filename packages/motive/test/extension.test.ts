import { assemble } from "../src/Statechart.js"
import { expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { expectTypeOf } from "expect-type"
import {
  Activity,
  Component,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
} from "@radiantops/motive"

const Tick = Schema.TaggedStruct("Tick", {})
class Log extends Context.Service<Log, string[]>()("Log") {}
function own(name: string) {
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const log = yield* Log
      log.push("start " + name)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          log.push("close " + name)
        }),
      )
    }),
  )
}
const rules = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root") {
  static states = States.make(() => [Nested])
  static rules = rules(this, ({ extend }) => [
    extend(
      Rules.extension("Observer", ({ on }) => ({
        edges: [on(Tick)],
        exports: { [Component.RuntimeLayerTypeId]: own("root") },
      })),
    ),
  ])
}
class Nested extends State.Atomic<Nested>()("Nested") {
  static rules = rules(this, ({ extend }) => [
    extend(
      Rules.extension("Observer", ({ on }) => ({
        edges: [on(Tick)],
        exports: { [Component.RuntimeLayerTypeId]: own("nested") },
      })),
    ),
  ])
}
const chart = Statechart.make(Root, { accepts: Tick })
it.effect("acquires root then nested extension Layers once at registration, closing inside out", () =>
  Effect.gen(function* () {
    const log: string[] = []
    const live = chart.toLayer().pipe(Layer.provideMerge(Engine.layerMemory))
    expectTypeOf<Layer.Services<typeof live>>().toEqualTypeOf<Log>()
    yield* Effect.scoped(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(chart.name, "one")
        yield* engine.start(chart.name, "two")
        expect(log).toEqual(["start root", "start nested"])
      }),
    ).pipe(Effect.provide(live), Effect.provideService(Log, log))
    expect(log).toEqual(["start root", "start nested", "close nested", "close root"])
  }),
)

it("refuses invalid runtime Layer exports at the named extension", () => {
  const use = Rules.of<typeof Broken>()
  class Broken extends State.Atomic<Broken>()("Broken") {
    static rules = use(this, ({ extend }) => [
      extend(
        Rules.extension("Router", ({ on }) => ({
          edges: [on(Tick)],
          exports: { [Component.RuntimeLayerTypeId]: {} },
        })),
      ),
    ])
  }
  expect(() => {
    Statechart.make(Broken, { accepts: Tick })
  }).toThrow("ExtensionRequiresRuntimeLayer (Router)")
})

it("distinguishes unobserved Activity sends from unobserved raises", () => {
  const Watch = Activity.make("Watch", { sends: [Tick], success: Schema.Never })
  const a = Rules.of<typeof WithoutListener>()
  class WithoutListener extends State.Atomic<WithoutListener>()("WithoutListener") {
    static rules = a(this, ({ invoke }) => [invoke(Watch)])
  }
  const b = Rules.of<typeof Orphan>()
  class Orphan extends State.Atomic<Orphan>()("Orphan") {
    static rules = b(this, ({ entry }) => [entry().raise(Tick)])
  }
  expect(() => assemble(WithoutListener, [])).toThrow("ActivitySendNeedsListener (Tick)")
  expect(() => assemble(Orphan, [])).toThrow("RaisedEventNeedsListener (Tick)")
})

it("a copied completion or scope cannot claim a state channel", () => {
  class Final extends State.Done<Final>()("Final") {}
  class Active extends State.Compound<Active>()("Active") {
    static states = States.make(() => [Final])
  }
  const done = State.done(Active),
    scope = State.defect(Active)
  expect(State.isCompletion(done)).toBe(true)
  expect(State.isDefectScope(scope)).toBe(true)
  expect(State.isCompletion({ ...done })).toBe(false)
  expect(State.isDefectScope({ ...scope })).toBe(false)
  const use = Rules.of<typeof Owner>()
  class Owner extends State.Compound<Owner>()("Owner") {
    static states = States.make(() => [Active])
    static rules = use(this, ({ on }) => [on({ ...done })])
  }
  expect(() => assemble(Owner, [])).toThrow("InvalidStateCompletion")
})

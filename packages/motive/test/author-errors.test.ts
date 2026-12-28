import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Activity, Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { authorErrors, boom, journal, only } from "./author-errors.js"

authorErrors("memory", () => StatechartEngine.layerMemory)

const Work = Activity.make("Work", { success: Schema.Void })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Work), on(Work.Done)])
}
const desk = Statechart.make(Desk)

it.live("memory: bindings that throw an error that cannot be read are refused and logged", () => {
  const log = journal()
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  const activities = {
    get Work(): () => Effect.Effect<void> {
      throw proxy
    },
  }
  return Effect.gen(function* () {
    const refused = yield* Effect.flip(desk.register({ activities }))
    expect(refused).toMatchObject({ _tag: "InvalidRegistrable", reason: "InvalidBindings" })
    expect(log.entries.filter((entry) => entry.level === "ERROR")).toHaveLength(1)
  }).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(log.logger))))
})
it.live("memory: bindings that throw when a machine starts are logged", () => {
  const log = journal()
  return Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    yield* desk.register(Effect.sync(() => boom("activation-secret")))
    const refused = yield* Effect.flip(engine.start(desk.name, "a"))
    expect(refused).toMatchObject({ _tag: "InvalidRegistrable", reason: "ActivationFailed" })
    expect(JSON.stringify(refused)).not.toContain("secret")
    expect((yield* only(log, "activation-secret")).annotations).toMatchObject({
      chartName: "Desk",
      instanceId: "a",
    })
  }).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(log.logger))))
})

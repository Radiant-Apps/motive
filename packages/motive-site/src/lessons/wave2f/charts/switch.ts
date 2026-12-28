import { StatechartEngine, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})
const rules = Rules.of<typeof Switch>()
export class Switch extends State.Compound<Switch>()("Switch") {
  static states = States.make(() => [Off, On])
}
export class Off extends State.Atomic<Off>()("Off") {
  static rules = rules(this, ({ on }) => [on(Toggle, On)])
}
export class On extends State.Atomic<On>()("On") {
  static rules = rules(this, ({ on }) => [on(Toggle, Off)])
}
const isOn = Query.map(Query.option(On), Option.isSome)
export const SwitchChart = Statechart.make(Switch, { accepts: [Toggle] })
export const lit = SwitchChart.at(Switch).select(isOn)
export const surface = View.make(SwitchChart)
  .withView("lit", lit, { schema: Schema.Boolean, error: Schema.Never })
  .withSend(Toggle)
const memory = Layer.provideMerge(StatechartEngine.layerMemory)
export const live = SwitchChart.toLayer().pipe(memory)
export const connect = Effect.gen(function* () {
  const engine = yield* StatechartEngine.StatechartEngine
  const id = Statechart.id("porch")
  const client = (yield* SwitchChart.client)(id)
  yield* client.start()
  const view = View.bind(surface, engine, id)
  return { client, view, ledger: engine.resourceLedger(SwitchChart.name, id) }
})

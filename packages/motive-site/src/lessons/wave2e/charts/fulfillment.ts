import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Pick = Schema.TaggedStruct("Pick", {})
export const Label = Schema.TaggedStruct("Label", {})
export const Check = Activity.make("Check", { success: Schema.Void })
const rules = Rules.of<typeof Fulfillment>()

export class Fulfillment extends State.Compound<Fulfillment>()("Fulfillment") {
  static states = States.make(() => [Processing])
}
export class Processing extends State.Atomic<Processing>()("Processing", {
  units: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
}) {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().emit(Pick).emit(Label),
    invoke(Check),
    on(Check.Done),
  ])
}
export const FulfillmentChart = Statechart.make(Fulfillment)
export const target = { chartName: FulfillmentChart.name, instanceId: "42" }

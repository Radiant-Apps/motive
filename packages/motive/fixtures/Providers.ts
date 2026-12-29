import { Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Hold = Resource.make("Hold", { key: Schema.String, resource: Schema.Int })
const Reserve = Hold.as("Reserve")
const rules = Rules.of<typeof Stock>()
export class Stock extends State.Atomic<Stock>()("Stock") {
  static rules = rules(this, ({ provide }) => [provide(Hold), provide(Reserve)])
}
const chart = Statechart.make(Stock)
export const primary = chart.resource(Hold)
export const reserve = chart.resource(Reserve)

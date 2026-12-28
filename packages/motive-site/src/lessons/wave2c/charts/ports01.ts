import { Port, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.String }),
  audit: Port.emit({ receipt: Schema.String }),
})

const rules = Rules.of<typeof Order>()
export class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Gateway.authorize),
    on(Gateway.authorize.Done).emit(Gateway.audit, ({ event }) => ({ receipt: event.value })),
  ])
}
export const OrderChart = Statechart.make(Order)

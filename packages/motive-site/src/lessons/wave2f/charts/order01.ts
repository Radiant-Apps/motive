import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", {})

const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Reviewing, Confirmed])
}

export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on }) => [on(ConfirmOrder, Confirmed)])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder] })

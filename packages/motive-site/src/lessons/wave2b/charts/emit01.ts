import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", { orderId: Schema.String })
export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}

export const OrderChart = Statechart.make(Order, { accepts: Approve })

import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const OrderEvent = Schema.TaggedUnion({
  OpenDoor: {},
  CloseDoor: {},
  Pay: {},
  Refund: {},
  Reset: {},
})
const { OpenDoor, CloseDoor, Pay, Refund, Reset } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Parallel<Order>()("Order") {
  static states = States.make(() => [Door, Payment])
}
export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed), on(Reset, Closed)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Unpaid, Paid])
}
export class Unpaid extends State.Atomic<Unpaid>()("Unpaid") {
  static rules = rules(this, ({ on }) => [on(Pay, Paid)])
}
export class Paid extends State.Atomic<Paid>()("Paid") {
  static rules = rules(this, ({ on }) => [on(Refund, Unpaid), on(Reset, Unpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })

export const regions = OrderChart.at(Order).select(Query.substates(Order))
export const door = OrderChart.at(Door).select(Query.substate(Door))
export const payment = OrderChart.at(Payment).select(Query.substate(Payment))

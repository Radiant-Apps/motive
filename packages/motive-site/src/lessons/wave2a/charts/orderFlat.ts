import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const OrderEvent = Schema.TaggedUnion({ OpenDoor: {}, CloseDoor: {}, Pay: {}, Refund: {} })
const { OpenDoor, CloseDoor, Pay, Refund } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [ClosedUnpaid, OpenUnpaid, ClosedPaid, OpenPaid])
}
export class ClosedUnpaid extends State.Atomic<ClosedUnpaid>()("ClosedUnpaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenUnpaid), on(Pay, ClosedPaid)])
}
export class OpenUnpaid extends State.Atomic<OpenUnpaid>()("OpenUnpaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedUnpaid), on(Pay, OpenPaid)])
}
export class ClosedPaid extends State.Atomic<ClosedPaid>()("ClosedPaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenPaid), on(Refund, ClosedUnpaid)])
}
export class OpenPaid extends State.Atomic<OpenPaid>()("OpenPaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedPaid), on(Refund, OpenUnpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })

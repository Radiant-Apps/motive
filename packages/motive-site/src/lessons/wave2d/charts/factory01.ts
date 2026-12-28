import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

const Approval = Component.make(() => {
  const rules = Rules.of<typeof Approval>()
  class Approval extends State.Compound<Approval>()("Approval") {
    static states = States.make(() => [Pending, Approved])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = rules(this, ({ on }) => [on(Approve, Approved)])
  }

  class Approved extends State.Atomic<Approved>()("Approved") {}
  return Approval
})
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [OrderApproval])
}
class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
export const chart = Statechart.make(Order, { accepts: [Approve] })

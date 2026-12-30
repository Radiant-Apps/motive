import { Component, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const Assign = Schema.TaggedStruct("Assign", { reviewer: Schema.NonEmptyString })
export const ApprovalReceipt = Schema.Struct({
  reviewer: Schema.optionalKey(Schema.NonEmptyString),
})

const Approval = Component.make(() => {
  const rules = Rules.of<typeof Approval>()
  const captureReceipt = Query.gen(function* () {
    const { reviewer } = yield* Approval
    return reviewer === undefined ? {} : { reviewer }
  })

  class Approval extends State.Compound<Approval>()("Approval", ApprovalReceipt) {
    static states = States.make(() => [Pending, Escalated, Approved])
    static rules = rules(this, ({ on }) => [
      on(Assign).update(Approval, ({ event }) => ({ reviewer: event.reviewer })),
    ])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
  }
  class Escalated extends State.Atomic<Escalated>()("Escalated") {
    static rules = rules(this, ({ on }) => [on(Confirm, Approved, captureReceipt)])
  }
  class Approved extends State.Done<Approved>()("Approved", ApprovalReceipt) {}
  return Approval
})

const host = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [OrderApproval, Fulfilled])
  static rules = host(this, ({ on }) => [
    on(State.done(OrderApproval), Fulfilled, ({ event }) => event.value),
  ])
}
class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
class Fulfilled extends State.Done<Fulfilled>()("Fulfilled", ApprovalReceipt) {}

export const escalatedOrder = Statechart.make(Order, { accepts: [Approve, Confirm, Assign] })

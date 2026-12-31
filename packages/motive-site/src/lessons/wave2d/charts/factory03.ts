import { Component, type StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { type Effect, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Assign = Schema.TaggedStruct("Assign", { reviewer: Schema.String })
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.String),
    }) {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.String),
    }) {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

type ApprovalChart = Statechart.AnyStatechart & {
  register(): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
}
export function assemble(value: unknown): ApprovalChart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)
    const host = Rules.of<typeof Order>()
    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {
      static rules = host(this, ({ on }) => [
        on(Assign).update(OrderApproval, ({ event }) => ({ reviewer: event.reviewer })),
      ])
    }
    return Statechart.make(Order, { accepts: [Approve, Assign] })
  }
  const Approval = approval(mode)
  const host = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {
    static rules = host(this, ({ on }) => [
      on(Assign).update(OrderApproval, ({ event }) => ({ reviewer: event.reviewer })),
    ])
  }
  return Statechart.make(Order, { accepts: [Approve, Confirm, Assign] })
}
export const chart = assemble("escalated")

export default chart

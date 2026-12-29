import { Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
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
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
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

export function assemble(value: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    return Statechart.make(Order, { accepts: [Approve] })
  }
  const Approval = approval(mode)

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
export const chart = assemble("standard")
export const manifest = compile(chart).manifest
export const representation = Migration.canonical(manifest)

export const successor = assemble("escalated")
export const next = Migration.versioned(compile(successor).manifest, {
  release: "2",
  build: "review",
})

export default chart

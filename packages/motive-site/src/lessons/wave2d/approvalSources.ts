// Generated from demos/approval by wave2d.test.ts --update.
export const factorySource = `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Confirm = Schema.TaggedStruct("Confirm", {})

export const ApprovalMode = Schema.Literals(["standard", "escalated"])
export type ApprovalMode = typeof ApprovalMode.Type

function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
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
    class Approved extends State.Done<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

export function assembleOrder(rawMode: unknown): Statechart.AnyStatechart {
  // Reject unknown modes before building any component or state machine.
  const mode = Schema.decodeUnknownSync(ApprovalMode)(rawMode)

  if (mode === "standard") {
    const Approval = approval(mode)
    const host = Rules.of<typeof Order>()

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval, Fulfilled])
      static rules = host(this, ({ on }) => [on(State.done(OrderApproval), Fulfilled)])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    class Fulfilled extends State.Done<Fulfilled>()("Fulfilled") {}

    // OrderApproval.Escalated is a compile-time error in this branch.
    return Statechart.make(Order, { accepts: [Approve] })
  }

  const Approval = approval(mode)
  const host = Rules.of<typeof Order>()

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval, Fulfilled])
    static rules = host(this, ({ on }) => [on(State.done(OrderApproval), Fulfilled)])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  class Fulfilled extends State.Done<Fulfilled>()("Fulfilled") {}

  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
`
export const runtimeSource = `import {
  Component,
  Query,
  Rules,
  type StatechartEngine,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { type Effect, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const Assign = Schema.TaggedStruct("Assign", {
  reviewer: Schema.NonEmptyString,
})

export const ApprovalMode = Schema.Literals(["standard", "escalated"])
export type ApprovalMode = typeof ApprovalMode.Type

export const ApprovalReceipt = Schema.Struct({
  reviewer: Schema.optionalKey(Schema.NonEmptyString),
})

function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()

    const captureReceipt = Query.gen(function* () {
      const { reviewer } = yield* Approval
      return reviewer === undefined ? {} : { reviewer }
    })

    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.NonEmptyString),
    }) {
      static states = States.make(() => [Pending, Approved])
      static rules = rules(this, ({ on }) => [
        on(Assign).update(Approval, ({ event }) => ({ reviewer: event.reviewer })),
      ])
    }

    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved, captureReceipt)])
    }

    class Approved extends State.Done<Approved>()("Approved", ApprovalReceipt) {}
    return Approval
  })
}

function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()

    const captureReceipt = Query.gen(function* () {
      const { reviewer } = yield* Approval
      return reviewer === undefined ? {} : { reviewer }
    })

    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.NonEmptyString),
    }) {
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
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

type OrderChart = Statechart.AnyStatechart & {
  register(): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
}

export function assembleOrder(rawMode: unknown): OrderChart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(rawMode)

  if (mode === "standard") {
    const Approval = approval(mode)
    const host = Rules.of<typeof Order>()

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval, Fulfilled])
      static rules = host(this, ({ on }) => [
        on(State.done(OrderApproval), Fulfilled, ({ event }) => event.value),
      ])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    class Fulfilled extends State.Done<Fulfilled>()("Fulfilled", ApprovalReceipt) {}

    return Statechart.make(Order, { accepts: [Approve, Assign] })
  }

  const Approval = approval(mode)
  const host = Rules.of<typeof Order>()

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval, Fulfilled])
    static rules = host(this, ({ on }) => [
      on(State.done(OrderApproval), Fulfilled, ({ event }) => event.value),
    ])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  class Fulfilled extends State.Done<Fulfilled>()("Fulfilled", ApprovalReceipt) {}

  return Statechart.make(Order, { accepts: [Approve, Confirm, Assign] })
}
`

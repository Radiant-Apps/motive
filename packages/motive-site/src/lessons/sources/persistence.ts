// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  approval: `import {
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Effect, PrimaryKey, Result, Schema } from "effect"

export class Approve extends Schema.TaggedClass<
  Approve,
  { readonly brand: unique symbol }
>()("Approve", {
  approvalId: Schema.NonEmptyString,
  approver: Schema.NonEmptyString,
}) {
  [PrimaryKey.symbol]() {
    return this.approvalId
  }
}

export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", {
  orderId: Schema.String,
  approvalId: Schema.NonEmptyString,
  approver: Schema.NonEmptyString,
})

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}

export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [
    on(Approve, Approved, ({ event }) => ({
      approvalId: event.approvalId,
      approver: event.approver,
    })).emit(ReceiptRequested, ({ meta, event }) => ({
      orderId: meta.instanceId,
      approvalId: event.approvalId,
      approver: event.approver,
    })),
  ])
}

export class Approved extends State.Atomic<Approved>()("Approved", {
  approvalId: Schema.NonEmptyString,
  approver: Schema.NonEmptyString,
}) {}

export const OrderChart = Statechart.make(Order, {
  accepts: [Approve],
})

export const selectApproval = OrderChart.at(Approved).select(
  Query.gen(function* () {
    const approved = yield* Approved
    return {
      approvalId: approved.approvalId,
      approver: approved.approver,
    }
  }),
)

export const command = new Approve({
  approvalId: "appr-order-42-v1",
  approver: "Ada Chen",
})

export const recoverApproval = (committed: boolean, event = command) =>
  Effect.gen(function* () {
    const before = yield* Simulator.make(OrderChart, { name: "order-42" })
    const proposal = Result.getOrThrow(before.send(event))
    const surviving = committed ? proposal : before
    const recovered = yield* Simulator.fromSnapshot(
      OrderChart,
      surviving.snapshot,
    )
    return {
      snapshot: recovered.snapshot,
      proposedSeq: proposal.snapshot.seq,
      recoveredSeq: recovered.snapshot.seq,
      approved: recovered.snapshot.at(Approved),
      plannedOutbox: surviving.trace.flatMap(
        (entry) =>
          entry.step?.plan.flatMap((item) =>
            item._tag === "Emit" ? [item.address] : [],
          ) ?? [],
      ),
    }
  })`,
}

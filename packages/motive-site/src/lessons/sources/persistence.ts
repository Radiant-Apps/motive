// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  approval: `import {
  Rules,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", {
  orderId: Schema.String,
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [
    on(Approve, Approved).emit(ReceiptRequested, ({ meta }) => ({
      orderId: meta.instanceId,
    })),
  ])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}

export const OrderChart = Statechart.make(Order, { accepts: [Approve] })

export const draft = Simulator.make(OrderChart, { name: "order-42" })

// Model the transaction by choosing which immutable checkpoint survived.
// The simulator emits the intent. No database or receiver runs here.
export const recover = (commit: boolean) =>
  Effect.gen(function* () {
    const before = yield* draft
    const proposal = Result.getOrThrow(before.send(Approve.make({})))
    const checkpoint = commit ? proposal : before
    const recovered = yield* Simulator.fromSnapshot(
      OrderChart,
      checkpoint.snapshot,
    )
    return {
      snapshot: recovered.snapshot,
      trace: checkpoint.trace,
      proposal: proposal.snapshot,
      outbox: checkpoint.trace.flatMap(
        (row) =>
          row.step?.plan.flatMap((plan) =>
            plan._tag === "Emit" ? [plan.address] : [],
          ) ?? [],
      ),
    }
  })`,
}

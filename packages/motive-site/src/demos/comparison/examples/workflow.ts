import { Effect, Schema } from "effect"
import { Activity, DurableDeferred, Workflow } from "effect/workflow"

export const Fulfill = Workflow.make("Fulfill", {
  payload: { orderId: Schema.String },
  idempotencyKey: ({ orderId }) => orderId,
  error: Schema.String,
})
export const proceed = DurableDeferred.make("AfterCharge")

export function fulfillment(trace: string[], fail: boolean, replay: boolean) {
  const charge = Activity.make({
    name: "ChargeCard",
    success: Schema.String,
    execute: Effect.sync(() => {
      trace.push("ChargeCard")
      return "charge-42"
    }),
  })
  const reserve = Activity.make({
    name: "ReserveInventory",
    error: Schema.String,
    execute: Effect.gen(function* () {
      trace.push(fail ? "ReserveInventory · failed" : "ReserveInventory")
      if (fail) return yield* Effect.fail("Sold out")
    }),
  })
  const notify = Activity.make({
    name: "Notify",
    execute: Effect.sync(() => {
      trace.push("Notify")
    }),
  })
  const refund = (id: string) =>
    Effect.sync(() => {
      trace.push("Refund " + id)
    })
  return Fulfill.toLayer(() =>
    Effect.gen(function* () {
      const before = trace.length
      yield* Workflow.withCompensation(charge, refund)
      if (replay) {
        if (trace.length === before) trace.push("ChargeCard · memoized")
        yield* DurableDeferred.await(proceed)
      }
      yield* reserve
      yield* notify
    }),
  )
}

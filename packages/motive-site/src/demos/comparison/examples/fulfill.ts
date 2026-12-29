import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Deferred, Effect, Schema } from "effect"

const ChargeCard = Activity.make("ChargeCard", { success: Schema.String })
const ReserveInventory = Activity.make("ReserveInventory", {
  success: Schema.Void,
  error: Schema.String,
})
const Notify = Activity.make("Notify", { success: Schema.Void })
const Refund = Activity.make("Refund", { input: Schema.String, success: Schema.Void })
const rules = Rules.of<typeof Order>()

class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [
    Charging,
    Reserving,
    Notifying,
    Compensating,
    Done,
    Refunded,
  ])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard),
    on(ChargeCard.Done, Reserving, ({ event }) => ({ chargeId: event.value })),
  ])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving", {
  chargeId: Schema.String,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReserveInventory),
    on(ReserveInventory.Done, Notifying),
    on(ReserveInventory.Error, Compensating, ({ state }) => ({
      chargeId: state.chargeId,
    })),
  ])
}
class Notifying extends State.Atomic<Notifying>()("Notifying") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Notify),
    on(Notify.Done, Done),
  ])
}
class Compensating extends State.Atomic<Compensating>()("Compensating", {
  chargeId: Schema.String,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund, ({ state }) => state.chargeId),
    on(Refund.Done, Refunded),
  ])
}
class Done extends State.Done<Done>()("Done") {}
class Refunded extends State.Done<Refunded>()("Refunded") {}

export const OrderChart = Statechart.make(Order)

export function orderLayer(
  trace: string[],
  fail: boolean,
  resume?: Deferred.Deferred<void>,
) {
  return OrderChart.toLayer({
    activities: {
      ChargeCard: () =>
        Effect.sync(() => {
          trace.push("ChargeCard")
          return "charge-42"
        }),
      ReserveInventory: () =>
        Effect.gen(function* () {
          if (resume) yield* Deferred.await(resume)
          trace.push(fail ? "ReserveInventory · failed" : "ReserveInventory")
          if (fail) return yield* Effect.fail("Sold out")
        }),
      Notify: () =>
        Effect.sync(() => {
          trace.push("Notify")
        }),
      Refund: ({ input }) =>
        Effect.sync(() => {
          trace.push("Refund " + input)
        }),
    },
  })
}

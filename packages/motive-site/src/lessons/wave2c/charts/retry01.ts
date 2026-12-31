import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ChargeCard = Activity.make("ChargeCard", { success: Schema.String, error: Schema.String })

const rules = Rules.of<typeof Payment>()
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid, Declined])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
  ])
}
export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: Schema.String }) {}

export const PaymentChart = Statechart.make(Payment)

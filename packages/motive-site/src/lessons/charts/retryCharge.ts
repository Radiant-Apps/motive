import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const RetryCharge = Schema.TaggedStruct("RetryCharge", {})
export const ChargeCard = Activity.make("ChargeCard", {
  input: Schema.Struct({ orderId: Schema.String, cents: Schema.Int }),
  success: Schema.Struct({ receiptId: Schema.String }),
  error: Schema.TaggedStruct("CardDeclined", { reason: Schema.String }),
})

const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Charged, Declined, Cancelled])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard, () => ({ orderId: "ord-42", cents: 4900 })),
    on(RetryCharge, Charging).reenter(),
    on(Cancel, Cancelled),
    on(ChargeCard.Done, Charged, ({ event }) => ({ receiptId: event.value.receiptId })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ reason: event.error.reason })),
  ])
}

export class Charged extends State.Atomic<Charged>()("Charged", { receiptId: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { reason: Schema.String }) {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const PaymentChart = Statechart.make(Payment, { accepts: [Cancel, RetryCharge] })

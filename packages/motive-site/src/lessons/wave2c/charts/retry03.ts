import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChargeCard = Activity.make("ChargeCard", { success: Schema.String, error: Schema.String })
export const RetryOnce = Retry.make("RetryOnce")
const rules = Rules.of<typeof Payment>()
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid, Declined, Halted])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(RetryOnce),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
    on(ChargeCard.Defect, Halted),
  ])
}
export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: Schema.String }) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const PaymentChart = Statechart.make(Payment)
export const retryOnce = () => ({ times: 1 })
export const paymentBindings = (record: (attempt: number, key: string) => void) => ({
  activities: {
    ChargeCard: ChargeCard.of(({ idempotencyKey }) =>
      Effect.gen(function* () {
        const attempt = yield* Runtime.CurrentAttempt
        record(attempt, idempotencyKey)
        return yield* Effect.fail(attempt === 1 ? "busy" : "card declined")
      }),
    ),
  },
  retries: { RetryOnce: retryOnce },
})

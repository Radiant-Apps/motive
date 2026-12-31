import { Activity, Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const AddItem = Schema.TaggedStruct("AddItem", { amountCents: Schema.Int })
export const Submit = Schema.TaggedStruct("Submit", { paymentMethodId: Schema.NonEmptyString })
export const SwitchCard = Schema.TaggedStruct("SwitchCard", { paymentMethodId: Schema.NonEmptyString })
export const Cancel = Schema.TaggedStruct("Cancel", { reason: Schema.NonEmptyString })
export class PaymentDeclined extends Schema.TaggedError<
  PaymentDeclined,
  { readonly brand: unique symbol }
>()("PaymentDeclined", {
  reason: Schema.NonEmptyString,
  retryable: Schema.Boolean,
}) {}
export const PaidReceipt = Schema.TaggedStruct("Paid", {
  receiptId: Schema.NonEmptyString,
})
export const CancelledReceipt = Schema.TaggedStruct("Cancelled", {
  reason: Schema.NonEmptyString,
})
export const ChargeCard = Activity.make("ChargeCard", {
  input: Schema.Struct({
    orderId: Schema.NonEmptyString,
    totalCents: Schema.Int,
    paymentMethodId: Schema.NonEmptyString,
  }),
  success: Schema.Struct({ receiptId: Schema.NonEmptyString }),
  error: PaymentDeclined,
})
export const ChargeRetry = Retry.make("ChargeRetry")
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Open, Charging, Paid, Cancelled, Failed])
  static rules = rules(this, ({ on }) => [
    on(Cancel, Cancelled, ({ event }) => CancelledReceipt.make({ reason: event.reason })),
  ])
}
export class Open extends State.Atomic<Open>()("Open", {
  totalCents: Schema.Int,
  itemCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(Open, ({ target, event }) => ({
      totalCents: target.totalCents + event.amountCents,
      itemCount: target.itemCount + 1,
    })),
    on(Submit, Charging, ({ state, event }) => ({
      totalCents: state.totalCents,
      paymentMethodId: event.paymentMethodId,
    })).when(({ state }) => state.totalCents > 0),
  ])
}
export class Charging extends State.Atomic<Charging>()("Charging", {
  totalCents: Schema.Int,
  paymentMethodId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ChargeCard,
      Query.gen(function* () {
        const { orderId } = yield* Order
        const { totalCents, paymentMethodId } = yield* Charging
        return { orderId, totalCents, paymentMethodId }
      }),
    ).retry(ChargeRetry),
    on(ChargeCard.Done, Paid, ({ event }) => PaidReceipt.make({ receiptId: event.value.receiptId })),
    on(ChargeCard.Error, Failed, ({ event }) => event.error),
    on(SwitchCard, Charging, ({ state, event }) => ({
      totalCents: state.totalCents,
      paymentMethodId: event.paymentMethodId,
    })).reenter(),
  ])
}
export class Paid extends State.Done<Paid>()("Paid", PaidReceipt) {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled", CancelledReceipt) {}
export class Failed extends State.Error<Failed>()("Failed", PaymentDeclined) {}

export const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  accepts: [AddItem, Submit, SwitchCard, Cancel],
  init: ({ input }) => [new Order({ orderId: input.orderId }), new Open({ totalCents: 0, itemCount: 0 })],
})

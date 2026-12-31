import { Activity, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", { paymentId: Schema.NonEmptyString })
export const ChargeOverdue = Schema.TaggedStruct("ChargeOverdue", { paymentId: Schema.NonEmptyString })
export const Charge = Activity.make("Charge", {
  input: Schema.Struct({ paymentId: Schema.NonEmptyString, amount: Schema.NonEmptyString }),
  success: Schema.Void,
})
export const Deadline = Timer.relative("Deadline")
const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment", {
  paymentId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Pending, Charging, Settled])
}
export class Pending extends State.Atomic<Pending>()("Pending", {
  amount: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Approve, Charging, ({ state }) => ({ amount: state.amount })).when(
      Query.gen(function* () {
        return (yield* Query.event(Approve)).paymentId === (yield* Payment).paymentId
      }),
    ),
  ])
}
export class Charging extends State.Atomic<Charging>()("Charging", {
  amount: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, invoke, on }) => [
    arm(Deadline),
    on(Deadline.Done).emit(
      ChargeOverdue,
      Query.gen(function* () {
        return { paymentId: (yield* Payment).paymentId }
      }),
    ),
    invoke(
      Charge,
      Query.gen(function* () {
        return { paymentId: (yield* Payment).paymentId, amount: (yield* Charging).amount }
      }),
    ),
    on(Charge.Done, Settled),
  ])
}
export class Settled extends State.Done<Settled>()("Settled") {}

export const PaymentChart = Statechart.make(Payment, {
  input: Schema.Struct({ paymentId: Schema.NonEmptyString, amount: Schema.NonEmptyString }),
  accepts: [Approve],
  init: ({ input }) => [new Payment({ paymentId: input.paymentId }), new Pending({ amount: input.amount })],
})

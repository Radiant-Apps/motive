import {
  Activity,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Predicate, Schema } from "effect"

export const SubmitOrder = Schema.TaggedStruct("SubmitOrder", {
  orderId: Schema.NonEmptyString,
  cents: Schema.Int,
})
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const RetryCharge = Schema.TaggedStruct("RetryCharge", {})
export const CardDeclined = Schema.TaggedStruct("CardDeclined", {
  reason: Schema.String,
})

export const ChargeCard = Activity.make("ChargeCard", {
  input: Schema.Struct({ orderId: Schema.String, cents: Schema.Int }),
  success: Schema.Struct({ receiptId: Schema.String }),
  error: CardDeclined,
})

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [
    Draft,
    Charging,
    Charged,
    Declined,
    Cancelled,
    Failed,
  ])
}

export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(SubmitOrder, Charging, ({ event }) => ({
      orderId: event.orderId,
      cents: event.cents,
    })),
  ])
}

export class Charging extends State.Atomic<Charging>()("Charging", {
  orderId: Schema.String,
  cents: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard, ({ state }) => ({
      orderId: state.orderId,
      cents: state.cents,
    })),
    on(ChargeCard.Done, Charged, ({ event }) => ({
      receiptId: event.value.receiptId,
    })),
    on(ChargeCard.Error, Declined, ({ event }) => ({
      reason: event.error.reason,
    })),
    on(ChargeCard.Defect, Failed, ({ event }) => ({
      interrupted: Predicate.isTagged(
        event.defect,
        "ActivityInterruptedWithoutCancellation",
      ),
    })),
    on(Cancel, Cancelled),
    on(RetryCharge, Charging, ({ state }) => ({
      orderId: state.orderId,
      cents: state.cents,
    })).reenter(),
  ])
}

export class Charged extends State.Atomic<Charged>()("Charged", {
  receiptId: Schema.String,
}) {}

export class Declined extends State.Atomic<Declined>()("Declined", {
  reason: Schema.String,
}) {}

export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {
  static rules = rules(this, ({ on }) => [
    on(SubmitOrder, Charging, ({ event }) => ({
      orderId: event.orderId,
      cents: event.cents,
    })),
  ])
}

export class Failed extends State.Atomic<Failed>()("Failed", {
  interrupted: Schema.Boolean,
}) {}

export const OrderChart = Statechart.make(Order, {
  accepts: [SubmitOrder, Cancel, RetryCharge],
})

// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  chargeGateway: `import { StatechartEngine } from "@radiantops/motive"
import { Context, Effect, Layer } from "effect"
import { CardDeclined, OrderChart } from "./orderChart.js"

export class PaymentGateway extends Context.Service<
  PaymentGateway,
  {
    readonly charge: (args: {
      readonly orderId: string
      readonly cents: number
      readonly idempotencyKey: string
    }) => Effect.Effect<{ readonly receiptId: string }, typeof CardDeclined.Type>
  }
>()("PaymentGateway") {}

export const OrderLive = OrderChart.toLayer({
  activities: {
    ChargeCard: ({ input, idempotencyKey }) =>
      Effect.gen(function* () {
        const gateway = yield* PaymentGateway
        return yield* gateway.charge({
          orderId: input.orderId,
          cents: input.cents,
          idempotencyKey,
        })
      }),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`,
  chargeSimulation: `import { Simulator } from "@radiantops/motive"
import { Cause, Effect, Result } from "effect"
import {
  Cancel,
  CardDeclined,
  ChargeCard,
  OrderChart,
  SubmitOrder,
} from "./orderChart.js"

const booted = Effect.runSync(Simulator.make(OrderChart))
const charging = Result.getOrThrow(
  booted.send(SubmitOrder.make({ orderId: "ord-42", cents: 4900 })),
)

// Branch 1. The payment succeeds.
export const paid = Result.getOrThrow(
  charging.resolve(ChargeCard, { receiptId: "rcpt-9" }),
)

// Branch 2. The card is declined.
export const declined = Result.getOrThrow(
  charging.reject(
    ChargeCard,
    Cause.fail(CardDeclined.make({ reason: "insufficient funds" })),
  ),
)

// Branch 3. The customer cancels before the reply arrives.
const cancelled = Result.getOrThrow(charging.send(Cancel.make({})))
export const late = Result.getOrThrow(
  cancelled.resolve(ChargeCard, { receiptId: "rcpt-stale" }),
)
// late.trace.at(-1)?.outcome === "Stale"`,
  orderChart: `import {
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
})`,
  retryCharge: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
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

export const PaymentChart = Statechart.make(Payment, { accepts: [Cancel, RetryCharge] })`,
  watchBuild: `import { Activity } from "@radiantops/motive"
import { Schema } from "effect"

export const Progress = Schema.TaggedStruct("Progress", { percent: Schema.Int })

export const WatchBuild = Activity.make("WatchBuild", {
  input: Schema.Struct({ buildId: Schema.String }),
  success: Schema.Never,
  sends: [Progress],
})`,
}

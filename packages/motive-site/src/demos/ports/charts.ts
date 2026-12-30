import { type Activity, Port, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const PaymentDeclined = Schema.TaggedStruct("PaymentDeclined", {
  reason: Schema.String,
})

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({
    input: Schema.Struct({ amountCents: Schema.Int }),
    success: Schema.Struct({ authId: Schema.String }),
    error: PaymentDeclined,
  }),
  audit: Port.emit({
    stage: Schema.Literals(["issued", "accepted", "declined"]),
    detail: Schema.String,
  }),
})

const rules = Rules.of<typeof Order>()

export class Order extends State.Atomic<Order>()("Order", {
  amountCents: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Gateway.authorize, ({ state }) => ({ amountCents: state.amountCents })),
    on(Gateway.authorize.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Gateway.authorize.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
  ])
}

export const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ amountCents: Schema.Int }),
  init: ({ input }) => [new Order(input)],
})

export const Deposit = Gateway.authorize.as("Deposit")
export const Balance = Gateway.authorize.as("Balance")

const splitRules = Rules.of<typeof SplitOrder>()

export class SplitOrder extends State.Atomic<SplitOrder>()("SplitOrder", {
  depositCents: Schema.Int,
  balanceCents: Schema.Int,
}) {
  static rules = splitRules(this, ({ invoke, on }) => [
    invoke(Deposit, ({ state }) => ({ amountCents: state.depositCents })),
    invoke(Balance, ({ state }) => ({ amountCents: state.balanceCents })),
    on(Deposit.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Deposit.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
    on(Balance.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Balance.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
  ])
}

export const SplitOrderChart = Statechart.make(SplitOrder, {
  input: Schema.Struct({ depositCents: Schema.Int, balanceCents: Schema.Int }),
  init: ({ input }) => [new SplitOrder(input)],
})

export function handlers(
  prefix: string,
  record: (event: Pick<typeof Gateway.audit.Type, "stage" | "detail">) => Effect.Effect<void>,
) {
  return Gateway.of({
    authorize: ({ input, address, emit }: Activity.Arguments<typeof Gateway.authorize.spec>) =>
      Effect.gen(function* () {
        const authId = `${prefix}-${address.occurrence}-${input.amountCents}`
        yield* emit(Gateway.audit, { stage: "issued", detail: authId })
        return { authId }
      }),
    audit: ({ event }) => record(event),
  })
}

import { type StatechartEngine, type Activity, Port, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.String }),
  audit: Port.emit({ receipt: Schema.String }),
})
export const Deposit = Gateway.authorize.as("Deposit")
export const Balance = Gateway.authorize.as("Balance")
const rules = Rules.of<typeof Order>()
export class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deposit),
    invoke(Balance),
    on(Deposit.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
    on(Balance.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
  ])
}
export const OrderChart = Statechart.make(Order)
export function handlers(prefix: string, record: (receipt: string) => void) {
  return Gateway.of({
    authorize: ({ address, emit }: Activity.Arguments<typeof Gateway.authorize.spec>) =>
      Effect.gen(function* () {
        const receipt = prefix + "-" + address.occurrence
        yield* emit(Gateway.audit, { receipt: "issued " + receipt })
        return receipt
      }),
    audit: ({ event }) => Effect.sync(() => record(event.receipt)),
  })
}
export function fixedGateway(record: (receipt: string) => void) {
  const { authorize, audit } = handlers("demo", record)
  return Gateway.toLayer(Gateway.of({ authorize, audit }))
}
export function perOrderGateway(record: (receipt: string) => void) {
  return Gateway.toLayer(
    Effect.gen(function* () {
      const order = yield* Statechart.CurrentInstance
      return handlers(order.instanceId, record)
    }),
  )
}
export const registerOrder = (
  record: (receipt: string) => void,
): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine> =>
  OrderChart.register().pipe(Effect.provide(perOrderGateway(record)))

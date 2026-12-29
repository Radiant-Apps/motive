import { StatechartEngine } from "@radiantops/motive"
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
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

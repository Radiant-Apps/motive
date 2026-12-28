import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Layer, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", { orderId: Schema.String })
export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [
    on(Approve, Approved).emit(ReceiptRequested, ({ event }) => ({ orderId: event.orderId })),
  ])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}

export const OrderChart = Statechart.make(Order, { accepts: Approve })

export interface Delivery {
  readonly event: typeof ReceiptRequested.Type
  readonly idempotencyKey: string
  readonly redelivery: "fresh" | "reclaimed" | "redriven"
}

export function receiptDesk() {
  const receipts = new Map<string, string>()
  const calls: Delivery[] = []
  function receive(delivery: Delivery) {
    return Effect.sync(() => {
      calls.push(delivery)
      if (!receipts.has(delivery.idempotencyKey))
        receipts.set(delivery.idempotencyKey, delivery.event.orderId)
    })
  }
  return { receipts, calls, receive }
}

export function approve(orderId: string, bound: boolean) {
  return Effect.gen(function* () {
    const desk = receiptDesk()
    const delivered = yield* Deferred.make<void>()
    const registration = bound
      ? OrderChart.toLayer({
          emits: {
            ReceiptRequested: ({ event, idempotencyKey, redelivery }) =>
              desk
                .receive({ event, idempotencyKey, redelivery })
                .pipe(Effect.andThen(Deferred.succeed(delivered, undefined))),
          },
        })
      : OrderChart.toLayer()
    const live = registration.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
    const snapshot = yield* Effect.gen(function* () {
      const order = (yield* OrderChart.client)(Statechart.id(orderId))
      yield* order.start()
      yield* order.send.Approve({ orderId })
      if (bound) yield* Deferred.await(delivered)
      return yield* order.snapshot
    }).pipe(Effect.provide(live), Effect.scoped)
    return { desk, snapshot }
  })
}

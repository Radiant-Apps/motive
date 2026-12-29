import { Query, Rules, State, States, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { Deferred, Effect, Logger, Option, Schedule, Schema } from "effect"
import { CarrierDeclined, label, orderFields, ShipmentChart, Shipping } from "./charts.js"

const OrderConfirmed = Schema.TaggedStruct("OrderConfirmed", orderFields)
class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  reason: Schema.NonEmptyString,
  incidentId: Schema.NonEmptyString,
}) {}
class ReadyToShip extends State.Done<ReadyToShip>()("ReadyToShip", label) {}

function orderChart(supervised: boolean) {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order", orderFields) {
    static states = States.make(() => [Fulfilling, ReadyToShip, NeedsReview])
  }
  class Fulfilling extends State.Atomic<Fulfilling>()("Fulfilling") {
    static rules = rules(this, ({ entry, spawn, on }) => {
      const shipping = [
        entry().emit(
          OrderConfirmed,
          Query.gen(function* () {
            return { orderId: (yield* Order).orderId }
          }),
        ),
        spawn(Shipping),
        on(Shipping.Done, ReadyToShip, ({ event }) => event.value),
        on(Shipping.Error, NeedsReview, ({ event }) => ({
          reason: event.error.reason,
          incidentId: "none",
        })),
      ] as const
      return supervised
        ? ([
            ...shipping,
            on(Shipping.Defect, NeedsReview, ({ event }) => ({
              reason: "Escalated (" + event.incident.origin + ")",
              incidentId: event.incident.incidentId,
            })),
          ] as const)
        : shipping
    })
  }
  return Statechart.make(Order, {
    input: Schema.Struct(orderFields),
    init: ({ input }) => [new Order(input)],
  })
}
const OrderSupervisedChart = orderChart(true)
const OrderUnsupervisedChart = orderChart(false)

const configuration = Schema.decodeUnknownSync(Schema.NonEmptyArray(Schema.String))

export interface Supervision {
  readonly supervised: boolean
  readonly order: string
  readonly seq: number
  readonly shipment: string
  readonly status: string
  readonly outbox: "Pending" | "Delivered" | "Exhausted"
  readonly parked: readonly Engine.Incident[]
  readonly review?: { readonly incidentId: string; readonly reason: string }
}

export function initialSupervision(supervised: boolean): Supervision {
  return {
    supervised,
    order: "Fulfilling",
    seq: 1,
    shipment: "Labeling",
    status: "Running",
    outbox: "Pending",
    parked: [],
  }
}

export const openSupervision = (supervised: boolean) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const chart = supervised ? OrderSupervisedChart : OrderUnsupervisedChart
    const result = yield* Deferred.make<never, CarrierDeclined>()
    const webhook = yield* Deferred.make<boolean>()
    const delivered = yield* Deferred.make<"Delivered" | "Exhausted">()
    // Memory has no stored outbox rows. Observe its actual exhaustion report,
    // rather than equating a handler failure with a spent delivery budget.
    const logger = Logger.make(({ message }) => {
      if (Array.isArray(message) && message.includes("Outbound delivery exhausted"))
        Deferred.doneUnsafe(delivered, Effect.succeed("Exhausted"))
    })
    const { client, child } = yield* Effect.gen(function* () {
      yield* ShipmentChart.register({ activities: { BuyLabel: () => Deferred.await(result) } })
      yield* chart.register(
        {
          emits: {
            OrderConfirmed: () =>
              Effect.gen(function* () {
                if (yield* Deferred.await(webhook)) return yield* Effect.die(new Error("OrderConfirmed"))
                yield* Deferred.succeed(delivered, "Delivered")
              }),
          },
        },
        { redelivery: { maxAttempts: 1 } },
      )
      const client = (yield* chart.client)(Statechart.id("order-42"))
      yield* client.start({ orderId: "order-42" })
      const child = yield* client.child(Shipping)
      return { client, child }
    }).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])))
    return (action: string) =>
      Effect.gen(function* () {
        const attempted = action === "decline" || action === "die" || action === "emit"
        if (attempted) yield* Deferred.succeed(webhook, action === "emit")
        const outbox = attempted ? yield* Deferred.await(delivered) : "Pending"
        if (action === "decline")
          yield* Deferred.fail(result, new CarrierDeclined({ reason: "Address rejected" }))
        if (action === "die") yield* Deferred.die(result, new TypeError("undefined rate table"))
        // Both diaries stay readable when the root fence prevents snapshot reads.
        const { order, parked } = yield* Effect.repeat(
          Effect.gen(function* () {
            const order = (yield* client.timeline()).entries.at(-1)!
            const parked = yield* ops.listParked(chart.name)
            return { order, parked }
          }),
          {
            until: ({ order, parked }) =>
              (action !== "die" && action !== "decline") || order.seq > 1 || parked.length > 0,
            schedule: Schedule.spaced("1 millis"),
          },
        )
        const shipment = (yield* child.timeline()).entries.at(-1)!
        const review = parked.length
          ? undefined
          : Option.getOrUndefined((yield* client.snapshot).at(NeedsReview))
        return {
          supervised,
          outbox,
          parked,
          seq: order.seq,
          order: configuration(order.snapshot.configuration).at(-1)!,
          shipment: configuration(shipment.snapshot.configuration).at(-1)!,
          status: String(shipment.snapshot._tag),
          ...(review && { review }),
        } satisfies Supervision
      })
  })

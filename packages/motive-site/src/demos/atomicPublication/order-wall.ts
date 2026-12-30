import { Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Rush = Schema.TaggedStruct("Rush", {})
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })
const ReviewExited = Schema.TaggedStruct("ReviewExited", { orderId: Schema.String })
const OrderConfirmed = Schema.TaggedStruct("OrderConfirmed", { orderId: Schema.String })
const DispatchDeadline = Timer.relative("DispatchDeadline")
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
  audit: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Checks, Confirmed])
}

class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Reviewing, Stock])
}

class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ exit, on }) => [
    exit()
      .update(Order, ({ target }) => ({ audit: [...target.audit, "exit"] }))
      .emit(
        ReviewExited,
        Query.gen(function* () {
          return { orderId: (yield* Order).orderId }
        }),
      ),
    on(Rush, Confirmed),
    on(ConfirmOrder, Confirmed)
      .update(Order, ({ event, target }) => ({
        orderId: Schema.decodeSync(Schema.NonEmptyString)(event.orderId),
        audit: [...target.audit, "transition"],
      }))
      .emit(OrderConfirmed, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export class Stock extends State.Atomic<Stock>()("Stock", {
  held: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(Rush).update(Stock, () => ({ held: true }))])
}

class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Order, ({ target }) => ({ audit: [...target.audit, "entry"] })),
    arm(DispatchDeadline),
    on(DispatchDeadline.Done),
  ])
}

export const OrderWallChart = Statechart.make(Order, { accepts: [ConfirmOrder, Rush] })

import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })
export const Rush = Schema.TaggedStruct("Rush", {})
const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
  audit: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Checks, Confirmed])
}
export class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Reviewing, Stock])
}
export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on, exit }) => [
    exit().update(Order, ({ target }) => ({ audit: [...target.audit, "exit"] })),
    on(Rush, Confirmed),
    on(ConfirmOrder, Confirmed).update(Order, ({ event, target }) => ({
      orderId: event.orderId,
      audit: [...target.audit, "transition"],
    })),
  ])
}
export class Stock extends State.Atomic<Stock>()("Stock", {
  held: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(Rush).update(Stock, () => ({ held: true }))])
}
export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {
  static rules = rules(this, ({ entry }) => [
    entry().update(Order, ({ target }) => ({ audit: [...target.audit, "entry"] })),
  ])
}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder, Rush] })

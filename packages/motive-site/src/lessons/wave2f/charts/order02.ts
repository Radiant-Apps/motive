import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
}) {
  static states = States.make(() => [Reviewing, Confirmed])
}

export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on }) => [
    on(ConfirmOrder, Confirmed).update(Order, ({ event }) => ({
      orderId: event.orderId,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder] })

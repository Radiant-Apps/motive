import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Events = Schema.TaggedUnion({ Collect: {}, Settle: {}, Decline: {} })
const { Collect, Settle, Decline } = Events.cases
const results = Schema.Struct({
  Door: Schema.Exit(Schema.Void, Schema.Never, Schema.Defect()),
  Payment: Schema.Exit(Schema.Void, Schema.String, Schema.Defect()),
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Completed, NeedsReview])
  static rules = rules(this, ({ on }) => [
    on(State.done(Fulfilling), ({ match }) =>
      match
        .when(
          [
            [Door, Collected],
            [Payment, Settled],
          ],
          (then) => then(Completed, ({ event }) => event.value),
        )
        .orElse((then) => then(NeedsReview, ({ event }) => event.value)),
    ),
  ])
}
class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Door, Payment])
}
class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Waiting, Collected])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(Collect, Collected)])
}
class Collected extends State.Done<Collected>()("Collected") {}
class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Pending, Settled, Declined])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [
    on(Settle, Settled),
    on(Decline, Declined, () => "card_declined"),
  ])
}
class Settled extends State.Done<Settled>()("Settled") {}
class Declined extends State.Error<Declined>()("Declined", Schema.String) {}
export class Completed extends State.Done<Completed>()("Completed", results) {}
export class NeedsReview extends State.Done<NeedsReview>()("NeedsReview", results) {}

export const OrderChart = Statechart.make(Order, { accepts: Events })

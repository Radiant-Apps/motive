import { Activity, Guard, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Cancel = Schema.TaggedStruct("Cancel", {})
const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
const Refund = Activity.make("Refund", {
  success: Schema.Void,
  error: Schema.Literal("Unavailable"),
})
const rules = Rules.of<typeof Order>()

class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled])
}
class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Shipped),
    on(Cancel, Refunding).when(Guard.active(Paid)),
    on(Cancel, Cancelled),
  ])
}
class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
class Paid extends State.Done<Paid>()("Paid") {}
class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
class Reserved extends State.Done<Reserved>()("Reserved") {}
class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {
  static rules = rules(this, ({ always }) => [always(Refunding).when(Guard.active(Paid))])
}
class Refunding extends State.Atomic<Refunding>()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund),
    on(Refund.Done, Cancelled),
    on(Refund.Error, Refunding).reenter(),
  ])
}
class Shipped extends State.Done<Shipped>()("Shipped") {}
class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order, { accepts: [Cancel] })

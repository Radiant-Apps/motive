import { Activity, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Shipped, Cancelled])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [on(State.done(this), Shipped)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order)

// List every way each Activity can end. No handler runs.
export const model = {
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
  },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.explore(OrderChart, model)

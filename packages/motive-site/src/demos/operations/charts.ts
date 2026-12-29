import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

export const OrderConfirmed = Schema.TaggedStruct("OrderConfirmed", {})
const ReleaseHold = Schema.TaggedStruct("ReleaseHold", {})
class SubmitOrder
  extends Schema.TaggedClass<SubmitOrder, { readonly brand: unique symbol }>()("SubmitOrder", {
    orderId: Schema.NonEmptyString,
    total: Schema.Int,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.orderId
  }
}

const VerifyCustoms = Activity.make("VerifyCustoms", { success: Schema.Void })
const fulfill = Rules.of<typeof Fulfillment>()
class Fulfillment extends State.Compound<Fulfillment>()("Fulfillment") {
  static states = States.make(() => [Processing, ReadyToShip])
}
class Processing extends State.Atomic<Processing>()("Processing") {
  static rules = fulfill(this, ({ entry, invoke, on }) => [
    entry().emit(OrderConfirmed),
    invoke(VerifyCustoms),
    on(VerifyCustoms.Done, ReadyToShip),
  ])
}
class ReadyToShip extends State.Atomic<ReadyToShip>()("ReadyToShip") {}
export const FulfillmentChart = Statechart.make(Fulfillment)

const HoldExpiry = Timer.relative("HoldExpiry")
const hold = Rules.of<typeof HoldOrder>()
class HoldOrder extends State.Compound<HoldOrder>()("HoldOrder") {
  static states = States.make(() => [Holding, Released, Expired])
}
class Holding extends State.Atomic<Holding>()("Holding") {
  static rules = hold(this, ({ arm, on }) => [
    arm(HoldExpiry),
    on(ReleaseHold, Released),
    on(HoldExpiry.Done, Expired),
  ])
}
class Released extends State.Atomic<Released>()("Released") {}
class Expired extends State.Atomic<Expired>()("Expired") {}
export const HoldOrderChart = Statechart.make(HoldOrder, { accepts: [ReleaseHold] })

const submit = Rules.of<typeof OrderSubmit>()
class OrderSubmit extends State.Atomic<OrderSubmit>()("OrderSubmit") {
  static rules = submit(this, ({ on }) => [on(SubmitOrder)])
}
export const OrderSubmitChart = Statechart.make(OrderSubmit, { accepts: [SubmitOrder] })

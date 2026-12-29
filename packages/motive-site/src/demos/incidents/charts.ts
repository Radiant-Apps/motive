import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export class CarrierDeclined extends Schema.TaggedError<
  CarrierDeclined,
  { readonly brand: unique symbol }
>()("CarrierDeclined", {
  reason: Schema.NonEmptyString,
}) {}
export const label = Schema.Struct({ trackingCode: Schema.NonEmptyString })
const BuyLabel = Activity.make("BuyLabel", { success: label, error: CarrierDeclined })
const shipmentRules = Rules.of<typeof Shipment>()
class Shipment extends State.Compound<Shipment>()("Shipment") {
  static states = States.make(() => [Labeling, Labeled, LabelFailed])
}
class Labeling extends State.Atomic<Labeling>()("Labeling") {
  static rules = shipmentRules(this, ({ invoke, on }) => [
    invoke(BuyLabel),
    on(BuyLabel.Done, Labeled, ({ event }) => event.value),
    on(BuyLabel.Error, LabelFailed, ({ event }) => event.error),
  ])
}
class Labeled extends State.Done<Labeled>()("Labeled", label) {}
class LabelFailed extends State.Error<LabelFailed>()("LabelFailed", CarrierDeclined) {}
export const ShipmentChart = Statechart.make(Shipment)
export const Shipping = ShipmentChart.as("Shipping")

export const orderFields = { orderId: Schema.NonEmptyString }

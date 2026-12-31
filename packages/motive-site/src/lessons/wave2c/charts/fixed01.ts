import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DeliverPackage = Activity.make("DeliverPackage", {
  input: Schema.String,
  success: Schema.Void,
})
export const Alpha = DeliverPackage.as("Alpha")
export const Beta = DeliverPackage.as("Beta")
export const Gamma = DeliverPackage.as("Gamma")

const rules = Rules.of<typeof Shipping>()
export class Shipping extends State.Atomic<Shipping>()("Shipping") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Alpha, () => "alpha"),
    invoke(Beta, () => "beta"),
    invoke(Gamma, () => "gamma"),
    on(Alpha.Done),
    on(Beta.Done),
    on(Gamma.Done),
  ])
}
export const ShippingChart = Statechart.make(Shipping)

import type { Explorable } from "../../contracts.js"
import { OrderLifecyclePlate } from "./OrderLifecyclePlate.js"
import { SimulatorForkPlate } from "./SimulatorForkPlate.js"

export const orderLifecyclePlate: Explorable = {
  _tag: "Explorable",
  title: "One Order, from cart to outcome",
  outcome:
    "An `Order` starts in `Open` with `totalCents: 0`, where `Submit` is refused until `AddItem` updates the cart in place. Passing the guard enters `Charging` and starts `ChargeCard`. `SwitchCard` re-enters `Charging` to cancel the old attempt and start a fresh one, while `ChargeCard.Done`, `Cancel`, and `ChargeCard.Error` each settle into their own terminal state.",
  render: (h, key) => OrderLifecyclePlate(h, { key, props: { title: orderLifecyclePlate.title } }),
}

export const simulatorForkPlate: Explorable = {
  _tag: "Explorable",
  title: "One committed Charging snapshot, two simulated branches",
  outcome:
    "From one immutable `Charging` snapshot at `#3`, `sim.resolve(ChargeCard, ...)` branches to a `Done` snapshot in `Paid` while `sim.reject(ChargeCard, ...)` branches to an `Error` snapshot in `Failed`. Neither path calls a payment gateway or binds an Effect `Layer`.",
  render: (h, key) =>
    SimulatorForkPlate(h, {
      key,
      props: { label: simulatorForkPlate.outcome.replaceAll("`", "") },
    }),
}

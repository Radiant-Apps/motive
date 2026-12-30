import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Begin, fields } from "./checkout.js"

const rules = Rules.of<typeof Checkout>()

class Checkout extends State.Compound<Checkout>()("Checkout", fields) {
  static states = States.make(() => [Idle, Preparing, Validating])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Begin, Preparing).update(Checkout, ({ event }) => ({
      totalCents: event.totalCents,
      addressVerified: event.addressVerified,
    })),
  ])
}
class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ always, entry }) => [
    entry().update(Checkout, () => ({ prepared: true })),
    always(Validating),
  ])
}
class Validating extends State.Atomic<Validating>()("Validating") {
  static rules = rules(this, ({ always }) => [always(Preparing)])
}

export const CyclicCheckoutChart = Statechart.make(Checkout, { accepts: Begin })

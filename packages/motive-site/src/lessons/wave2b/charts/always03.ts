import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Idle, Preparing, Validating, Ready])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ always }) => [always(Validating)])
}
export class Validating extends State.Atomic<Validating>()("Validating") {
  static rules = rules(this, ({ always }) => [always(Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Begin })

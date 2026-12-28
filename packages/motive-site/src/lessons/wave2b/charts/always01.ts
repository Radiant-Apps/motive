import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Continue = Schema.TaggedStruct("Continue", {})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Idle, Preparing, Ready])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ on }) => [on(Continue, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: [Begin, Continue] })

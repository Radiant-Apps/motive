import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Pay = Schema.TaggedStruct("Pay", {})
export const Stamp = Component.make(() => {
  class Stamp extends State.Atomic<Stamp>()("Stamp") {}
  return Stamp
})
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Pending, Paid])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Pay, Paid)])
}
class Paid extends State.Atomic<Paid>()("Paid") {}
export const chart = Statechart.make(Invoice, { accepts: [Pay] })

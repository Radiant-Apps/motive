import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})
export const Restart = Schema.TaggedStruct("Restart", {})

export const Render = Activity.make("Render", { success: Schema.Never })
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Billing])
}
export class Billing extends State.Compound<Billing>()("Billing") {
  static states = States.make(() => [Rendering])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Render),
    on(Render.Defect),
    on(Refresh),
    on(Restart, Rendering).reenter(),
  ])
}

export const InvoiceChart = Statechart.make(Invoice, { accepts: [Refresh, Restart] })

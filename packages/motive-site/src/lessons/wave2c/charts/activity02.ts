import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})
export const Restart = Schema.TaggedStruct("Restart", {})
export const Recalculate = Schema.TaggedStruct("Recalculate", { divisor: Schema.Int })
export const Render = Activity.make("Render", { success: Schema.Never })
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Billing, Halted])
}
export class Billing extends State.Compound<Billing>()("Billing") {
  static states = States.make(() => [Rendering])
  static rules = rules(this, ({ on }) => [on(Render.Defect, Halted)])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Render),
    on(Recalculate, Halted, ({ event }) => {
      if (!event.divisor) throw new Error("Broken formula")
      return {}
    }),
    on(Refresh),
    on(Restart, Rendering).reenter(),
  ])
}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const InvoiceChart = Statechart.make(Invoice, { accepts: [Refresh, Restart, Recalculate] })

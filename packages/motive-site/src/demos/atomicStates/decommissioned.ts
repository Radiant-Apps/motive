import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Stop, Proceed, aspects, input } from "./signal.js"

const Decommission = Schema.TaggedStruct("Decommission", {})
const rules = Rules.of<typeof Signal>()
class Signal extends State.Compound<Signal>()("Signal", input) {
  static states = States.make(() => [Stop, Proceed, Decommissioned])
  static rules = rules(this, ({ on }) => [
    on(Decommission, Decommissioned, () => ({ retiredBy: "Dispatch" })),
  ])
}
class Decommissioned extends State.Done<Decommissioned>()(
  "Decommissioned",
  Schema.Struct({ retiredBy: Schema.NonEmptyString }),
) {}
export const SignalChart = Statechart.make(Signal, {
  input,
  accepts: [...aspects, Decommission],
  init: ({ input }) => [new Signal(input)],
})

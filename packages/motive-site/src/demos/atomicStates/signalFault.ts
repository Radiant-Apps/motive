import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Stop, Proceed, aspects, input } from "./signal.js"

const TripFault = Schema.TaggedStruct("TripFault", {})
const rules = Rules.of<typeof Signal>()
class Signal extends State.Compound<Signal>()("Signal", input) {
  static states = States.make(() => [Stop, Proceed, SignalFault])
  static rules = rules(this, ({ on }) => [on(TripFault, SignalFault, () => ({ code: "E-14" }))])
}
class SignalFault extends State.Error<SignalFault>()(
  "SignalFault",
  Schema.Struct({ code: Schema.NonEmptyString }),
) {}
export const SignalChart = Statechart.make(Signal, {
  input,
  accepts: [...aspects, TripFault],
  init: ({ input }) => [new Signal(input)],
})

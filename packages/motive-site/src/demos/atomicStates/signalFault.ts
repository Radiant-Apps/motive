import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Stop, Proceed, Enter, accepts, input } from "./signal.js"

const rules = Rules.of<typeof Signal>()
class Signal extends State.Compound<Signal>()("Signal", input) {
  static states = States.make(() => [Stop, Proceed, SignalFault])
  static rules = rules(this, ({ on }) => [on(Enter, SignalFault, () => ({ code: "E-14" }))])
}
class SignalFault extends State.Error<SignalFault>()(
  "SignalFault",
  Schema.Struct({ code: Schema.NonEmptyString }),
) {}
export const SignalChart = Statechart.make(Signal, {
  input,
  accepts,
  init: ({ input }) => [new Signal(input)],
})

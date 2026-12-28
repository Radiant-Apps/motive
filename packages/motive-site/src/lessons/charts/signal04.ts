import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ClearSignal = Schema.TaggedStruct("ClearSignal", {})
export const StopSignal = Schema.TaggedStruct("StopSignal", {})
const rules = Rules.of<typeof Signal>()

export class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [Stop, Proceed])
}
export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [on(ClearSignal, Proceed)])
}
export class Proceed extends State.Atomic<Proceed>()("Proceed") {
  static rules = rules(this, ({ on }) => [on(StopSignal, Stop)])
}

export const SignalChart = Statechart.make(Signal, { accepts: [ClearSignal, StopSignal] })

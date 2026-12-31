import { State, Statechart, States } from "@radiantops/motive"

export class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [Stop, Proceed])
}
export class Stop extends State.Atomic<Stop>()("Stop") {}
export class Proceed extends State.Atomic<Proceed>()("Proceed") {}

export const SignalChart = Statechart.make(Signal)

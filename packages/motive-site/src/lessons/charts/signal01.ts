import { State, Statechart } from "@radiantops/motive"

// The root is also the only leaf.
export class Signal extends State.Atomic<Signal>()("Signal") {}

export const SignalChart = Statechart.make(Signal)

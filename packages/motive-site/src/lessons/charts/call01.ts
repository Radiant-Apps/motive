import { State, Statechart } from "@radiantops/motive"

// The root is also the only leaf.
export class Call extends State.Atomic<Call>()("Call") {}

export const CallChart = Statechart.make(Call)

import { State, Statechart } from "@radiantops/motive"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

// The panel assembles this single declaration for inspection.
export const ShedChart = Statechart.make(Bikeshed)

import { State, Statechart } from "@radiantops/motive"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

// An empty list means callers cannot send commands yet.
export const ShedChart = Statechart.make(Bikeshed, { accepts: [] })

import { Activity, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"
export const Lookup = Activity.make("Lookup", { success: Schema.String })
export const Deadline = Timer.relative("Deadline")
const rules = Rules.of<typeof Search>()
export class Search extends State.Compound<Search>()("Search") {
  static states = States.make(() => [Waiting, Found, Expired])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ invoke, arm, on }) => [
    invoke(Lookup),
    arm(Deadline),
    on(Lookup.Done, Found, ({ event }) => ({ name: event.value })),
    on(Deadline.Done, Expired),
  ])
}
export class Found extends State.Atomic<Found>()("Found", { name: Schema.String }) {}
export class Expired extends State.Atomic<Expired>()("Expired") {}
export const SearchChart = Statechart.make(Search)
const timers = { Deadline: 1000 }
export const start = Simulator.make(SearchChart, { timers })
export const fork = (run: Simulator.Simulator<typeof SearchChart>) =>
  Simulator.fromSnapshot(SearchChart, run.snapshot, { timers, startAt: run.now })

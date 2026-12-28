import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Watching>()
export class Watching extends State.Atomic<Watching>()("Watching") {
  static rules = rules(this, ({ invoke }) => [invoke(Watchers, () => ({ guide: "guide-v1.md" }))])
}
export const WorkspaceChart = Statechart.make(Watching)

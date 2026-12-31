import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Publish = Activity.make("Publish", { success: Schema.String, error: Schema.String })

const rules = Rules.of<typeof Release>()
export class Release extends State.Compound<Release>()("Release") {
  static states = States.make(() => [Publishing, Live, NeedsChanges, Blocked])
}
export class Publishing extends State.Atomic<Publishing>()("Publishing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Publish),
    on(Publish.Done, Live),
    on(Publish.Error, ({ match }) =>
      match
        .when(
          ({ event }) => event.error === "typo",
          (then) => then(NeedsChanges),
        )
        .orElse((then) => then(Blocked)),
    ),
  ])
}
export class Live extends State.Atomic<Live>()("Live") {}
export class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}

export const ReleaseChart = Statechart.make(Release)

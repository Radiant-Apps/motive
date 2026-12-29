import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Schema } from "effect"

const Attempt = Activity.make("Attempt", { success: Schema.Never, error: Schema.String })

/** Each revision has the same source, event, and single descendant target. */
export function recovery(mode: "retain" | "reenter" | "escalate") {
  const rules = Rules.of<typeof Recovery>()
  class Recovery extends State.Compound<Recovery>()("Recovery") {
    static states = States.make(() => [Pending, Retrying])
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Attempt),
      on(Attempt.Error, ({ match }) =>
        match
          .when(
            ({ event }) => event.error === "busy",
            (then) => (mode === "reenter" ? then(Retrying).reenter() : then(Retrying)),
          )
          .orElse((then) => (mode === "escalate" ? then.escalate() : then())),
      ),
    ])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {}
  class Retrying extends State.Atomic<Retrying>()("Retrying") {}
  return ReadModel.projectStatechart(Statechart.make(Recovery))
}

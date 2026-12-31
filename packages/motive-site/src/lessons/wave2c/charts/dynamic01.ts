import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const OpenDocuments = Schema.TaggedStruct("OpenDocuments", { keys: Schema.Array(Schema.String) })
export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.batch("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  desired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => new Map(state.desired.map((key) => [key, key + ".md"]))),
    on(OpenDocuments).update(Watching, ({ event }) => ({ desired: event.keys })),
    on(Watchers.Done),
  ])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [OpenDocuments] })

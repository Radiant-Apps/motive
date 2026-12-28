import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SetDocuments = Schema.TaggedStruct("SetDocuments", { keys: Schema.Array(Schema.String) })
export const WatchDocument = Activity.make("WatchDocument", {
  success: Schema.String,
  error: Schema.String,
})
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide", "spec"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => state.keys),
    on(SetDocuments).update(Watching, ({ event }) => ({ keys: event.keys })),
    on(Watchers.MemberError),
  ])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [SetDocuments] })

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.gen(function* () {
    return yield* Watchers
  }),
)

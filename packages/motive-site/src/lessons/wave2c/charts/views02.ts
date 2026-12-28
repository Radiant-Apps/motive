import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SetDocuments = Schema.TaggedStruct("SetDocuments", { keys: Schema.Array(Schema.String) })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Replace = Schema.TaggedStruct("Replace", { key: Schema.String })
export const WatchDocument = Activity.make("WatchDocument", {
  success: Schema.String,
  error: Schema.String,
})
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching, Paused])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide", "spec"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => state.keys),
    on(SetDocuments).update(Watching, ({ event }) => ({ keys: event.keys })),
    on(Watchers.MemberError),
    on(Replace).restart(Watchers, ({ event }) => event.key),
    on(Pause, Paused),
  ])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Watching, () => ({ keys: [] }))])
}
export const WorkspaceChart = Statechart.make(Workspace, {
  accepts: [SetDocuments, Pause, Resume, Replace],
})

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.gen(function* () {
    return yield* Watchers
  }),
)
export const workspaceView = WorkspaceChart.at(Workspace).select(Query.option(Watchers))
export const optionalView = WorkspaceChart.at(Workspace).select(Query.optionEach(Watchers))

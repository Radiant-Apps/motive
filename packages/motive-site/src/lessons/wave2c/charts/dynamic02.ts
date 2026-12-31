import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const OpenDocuments = Schema.TaggedStruct("OpenDocuments", { keys: Schema.Array(Schema.String) })
export const Stop = Schema.TaggedStruct("Stop", {})
export const StartEmpty = Schema.TaggedStruct("StartEmpty", {})
export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching, Paused])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  desired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide"]))),
  events: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => new Map(state.desired.map((key) => [key, key + ".md"]))),
    on(OpenDocuments).update(Watching, ({ event }) => ({ desired: event.keys })),
    on(Stop, Paused),
    on(Watchers.MemberAdded).update(Watching, ({ state, event }) => ({
      events: [...state.events, "MemberAdded " + event.key],
    })),
    on(Watchers.MemberRemoved).update(Watching, ({ state, event }) => ({
      events: [...state.events, "MemberRemoved " + event.key],
    })),
    on(Watchers.Empty).update(Watching, ({ state }) => ({ events: [...state.events, "Empty"] })),
    on(Watchers.Settled).update(Watching, ({ state }) => ({ events: [...state.events, "Settled"] })),
  ])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(StartEmpty, Watching, () => ({ desired: [] }))])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [OpenDocuments, Stop, StartEmpty] })

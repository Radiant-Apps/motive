import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Edit = Schema.TaggedStruct("Edit", { path: Schema.String })
export const Restart = Schema.TaggedStruct("Restart", { key: Schema.String })
export const Cancel = Schema.TaggedStruct("Cancel", { key: Schema.String })
export const SetOpen = Schema.TaggedStruct("SetOpen", { open: Schema.Boolean })

export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Watching>()
export class Watching extends State.Atomic<Watching>()("Watching", {
  path: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("guide-v1.md"))),
  open: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }): Record<string, string> => (state.open ? { guide: state.path } : {})),
    on(Edit).update(Watching, ({ event }) => ({ path: event.path })),
    on(Restart).restart(Watchers, ({ event }) => event.key),
    on(Cancel).cancel(Watchers, ({ event }) => event.key),
    on(SetOpen).update(Watching, ({ event }) => ({ open: event.open })),
  ])
}
export const WorkspaceChart = Statechart.make(Watching, { accepts: [Edit, Restart, Cancel, SetOpen] })

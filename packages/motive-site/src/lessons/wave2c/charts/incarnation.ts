import { Activity, Retry, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Selector = Schema.Union([Schema.String, Schema.Struct({ ref: Schema.String })])
export const Edit = Schema.TaggedStruct("Edit", { path: Schema.String })
export const SetOpen = Schema.TaggedStruct("SetOpen", { open: Schema.Boolean })
export const Restart = Schema.TaggedStruct("Restart", { target: Selector })
export const Cancel = Schema.TaggedStruct("Cancel", { target: Selector })

export const WatchError = Schema.TaggedStruct("WatchError", {})
const WatchDocument = Activity.make("WatchDocument", {
  input: Schema.String,
  success: Schema.Void,
  error: WatchError,
})
export const Watchers = WatchDocument.each("Watchers")
const RetryWatch = Retry.make("RetryWatch")

const rules = Rules.of<typeof Watching>()
// oxfmt-ignore
export class Watching extends State.Atomic<Watching>()("Watching", {
  path: Schema.String.pipe(
    Schema.withConstructorDefault(
      Effect.succeed(
        "guide-v1.md",
      ),
    ),
  ),
  open: Schema.Boolean.pipe(
    Schema.withConstructorDefault(
      Effect.succeed(true),
    ),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }): Record<string, string> =>
      state.open ? { guide: state.path } : {},
    ).retry(RetryWatch),
    on(Watchers.MemberError),
    on(Edit).update(Watching, ({ event }) => ({ path: event.path })),
    on(SetOpen).update(Watching, ({ event }) => ({ open: event.open })),
    on(Restart).restart(Watchers, ({ event }) => event.target),
    on(Cancel).cancel(Watchers, ({ event }) => event.target),
  ])
}

export const WorkspaceChart = Statechart.make(Watching, {
  accepts: [Edit, SetOpen, Restart, Cancel],
})

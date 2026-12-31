import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const DraftTimer = Timer.relative("DraftTimer")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
  ])
}
export class Overview extends State.Atomic<Overview>()("Overview") {
  static rules = rules(this, ({ on }) => [on(SelectProfile, Profile)])
}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile] })

export const start = Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } })

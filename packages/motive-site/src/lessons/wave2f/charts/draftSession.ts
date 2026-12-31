import { HistoryDefault, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Events = Schema.TaggedUnion({
  OpenOrdinary: {},
  OpenShallow: {},
  OpenDeep: {},
  SwitchBranch: {},
  BeginEditing: {},
  RenameDraft: {},
  FocusBody: { paragraph: Schema.String },
  Pause: {},
})
const { OpenOrdinary, OpenShallow, OpenDeep, SwitchBranch, BeginEditing, RenameDraft, FocusBody, Pause } =
  Events.cases
const FallbackUsed = Schema.TaggedStruct("FallbackUsed", {})
const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  editingEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  fallbackRuns: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Standby, Workspace])
}

class Standby extends State.Atomic<Standby>()("Standby") {
  static rules = rules(this, ({ on }) => [
    on(OpenOrdinary, Workspace),
    on(OpenShallow, LastSection),
    on(OpenDeep, LastCursor),
  ])
}

export class Workspace extends State.Compound<Workspace>()("Workspace", {
  branch: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("main"))),
}) {
  static states = States.make(() => [Overview, Editing, LastSection, LastCursor])
  static rules = rules(this, ({ on }) => [
    on(Pause, Standby),
    on(SwitchBranch).update(Workspace, () => ({ branch: "release-notes" })),
  ])
}

class Overview extends State.Atomic<Overview>()("Overview") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}

export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Outline, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ editingEntries: target.editingEntries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, () => ({ draftTitle: "Topology guide" })),
  ])
}

class Outline extends State.Atomic<Outline>()("Outline") {
  static rules = rules(this, ({ on }) => [
    on(FocusBody, Body, ({ event }) => ({ paragraph: event.paragraph })),
  ])
}

export class Body extends State.Atomic<Body>()("Body", { paragraph: Schema.String }) {}

class LastSection extends State.ShallowHistory()("LastSection") {
  static default = HistoryDefault.make(this, () => Editing)
}

class LastCursor extends State.DeepHistory()("LastCursor") {
  static default = HistoryDefault.make(
    this,
    () => Body,
    () => ({ paragraph: "First-visit fallback" }),
  )
    .update(Editor, ({ target }) => ({ fallbackRuns: target.fallbackRuns + 1 }))
    .emit(FallbackUsed)
}

export const DraftSession = Statechart.make(Editor, { accepts: Events })
export const timers = { Autosave: 30_000 }

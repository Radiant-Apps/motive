import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ on }) => [
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.ShallowHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })

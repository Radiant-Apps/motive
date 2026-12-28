import { HistoryDefault, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"
export const Events = Schema.TaggedUnion({
  Edit: {},
  Write: { text: Schema.String },
  Pause: {},
  Ordinary: {},
  Shallow: {},
  Deep: {},
})
const { Edit, Write, Pause, Ordinary, Shallow, Deep } = Events.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()
export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Workspace, Away])
}
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Browsing, Editing, LastTab, LastDraft])
  static rules = rules(this, ({ on }) => [on(Pause, Away)])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(Edit, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing") {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ arm, on }) => [arm(Autosave), on(Autosave.Done)])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(Write, Body, ({ event }) => ({ text: event.text }))])
}
export class Body extends State.Atomic<Body>()("Body", { text: Schema.String }) {}
export class LastTab extends State.ShallowHistory()("LastTab") {
  static default = HistoryDefault.make(this, () => Browsing)
}
export class LastDraft extends State.DeepHistory()("LastDraft") {
  static default = HistoryDefault.make(this, () => Browsing)
}
export class Away extends State.Atomic<Away>()("Away") {
  static rules = rules(this, ({ on }) => [
    on(Ordinary, Workspace),
    on(Shallow, LastTab),
    on(Deep, LastDraft),
  ])
}
export const EditorChart = Statechart.make(Editor, { accepts: Events })
export const timers = { Autosave: 30_000 }

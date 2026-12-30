import { HistoryDefault, Rules, State, Statechart, States, Violation } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const positions = ["Title", "Body", "Editing", "Browsing"] as const
export type Position = (typeof positions)[number]

// Keep normal entry supplied so only the two history paths are under test.
// No transition targets Recent here. Assembly checks the declaration itself.
export function assemble(position: Position, fix: boolean): Violation | undefined {
  const field = (name: Position) =>
    position === name
      ? Schema.String
      : Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
  const events = Schema.TaggedUnion({ BeginEditing: {}, EditBody: {} })
  const { BeginEditing, EditBody } = events.cases
  const rules = Rules.of<typeof Editor>()
  class Editor extends State.Compound<Editor>()("Editor") {
    static states = States.make(() => [Paused, Workspace])
  }
  class Paused extends State.Atomic<Paused>()("Paused") {}
  class Workspace extends State.Compound<Workspace>()("Workspace") {
    static states = States.make(() => [
      Browsing,
      Editing,
      position === "Title" && fix ? DeepRecent : Recent,
    ])
  }
  class Browsing extends State.Atomic<Browsing>()("Browsing", { id: field("Browsing") }) {
    static rules = rules(this, ({ on }) => [
      on(BeginEditing, Editing, [
        [Editing, () => ({ id: "draft" })],
        [Title, () => ({ id: "title" })],
      ]),
    ])
  }
  class Editing extends State.Compound<Editing>()("Editing", { id: field("Editing") }) {
    static states = States.make(() => [Title, Body])
  }
  class Title extends State.Atomic<Title>()("Title", { id: field("Title") }) {
    static rules = rules(this, ({ on }) => [on(EditBody, Body, () => ({ id: "body" }))])
  }
  class Body extends State.Atomic<Body>()("Body", { id: field("Body") }) {}
  // A statically required id would stop at HistoryTargetNeedsProducer.
  // Widen only the target thunk to examine the runtime declaration check.
  const target = (): State.Ref => Browsing
  class DeepRecent extends State.DeepHistory()("Recent") {
    static default = HistoryDefault.make(this, target)
  }
  class Recent extends State.ShallowHistory()("Recent") {
    static default =
      position === "Browsing" && fix
        ? HistoryDefault.make(
            this,
            () => Browsing,
            () => ({ id: "home" }),
          )
        : HistoryDefault.make(this, target)
  }
  try {
    Statechart.make(Editor, { accepts: events })
    return undefined
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    return error
  }
}

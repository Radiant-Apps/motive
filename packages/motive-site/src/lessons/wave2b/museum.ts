import { checkLab, traceLab } from "../../demos/exit/Labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { MuseumChart as visits } from "./charts/exit01.js"
import { MuseumChart as departures } from "./charts/exit02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "actions/exit",
  title: "exit",
  pageLayout: "reference",
  examplePrefix: "exit",
  deck: "Run actions while you can still read the state you’re leaving.",
  summary: "Copy a note from Gallery to Museum and trace which states exit on each route.",
  keywords: ["Museum", "Wing", "Gallery", "Courtyard", "departure", "facet", "note", "history"],
  symbols: ["exit", ".update", "entry", ".reenter", ".raise"],
  diagnostics: ["EntryExitNeedsActions", "UpdateTargetMustRemainActive"],
  beats: [],
  exercises: [],
  opening: [
    "When a state machine leaves a state, that state’s local fields disappear and its mounted timers, activities, and child state machines stop. If you need to keep a value, log a departure, or raise an internal event as the state closes, put an `exit()` rule on it.",
  ],
  proseSections: [
    {
      id: "gallery-note",
      heading: "Keeping a note when Gallery closes",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Suppose a visitor writes a note in `Gallery`. Whether they take `ReturnToLobby` or `StepOutside` into `Courtyard`, [the note disappears](/playground?example=exit-01) as soon as the transition commits. You could copy `Gallery.note` on both edges, but you’d have to remember to do it again for every new way out.",
        },
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "Instead, [copy the note once](/playground?example=exit-02) in an `exit()` rule on `Gallery`. Every path out runs the rule while `state.note` is still readable. `Museum` stays active and keeps the copy.",
        },
        {
          _tag: "Paragraph",
          id: "save-note",
          text: "`exit().update(Museum, ({ state }) => ({ lastNote: state.note }))`",
        },
        {
          _tag: "Paragraph",
          text: "Try `EnterGallery`, then `WriteNote`. Compare `MoveToArchive` with `StepOutside`. The archive is in the same `Wing` as the gallery. The courtyard is outside it.",
        },
        traceLab,
        {
          _tag: "Code",
          language: "ts",
          filename: "exit-museum.ts",
          foldLabel: "Full Museum state machine",
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const WriteNote = Schema.TaggedStruct("WriteNote", { note: Schema.String })
export const MoveToArchive = Schema.TaggedStruct("MoveToArchive", {})
export const StepOutside = Schema.TaggedStruct("StepOutside", {})
export const ReenterGallery = Schema.TaggedStruct("ReenterGallery", {})
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const blank = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: zero,
  galleryExits: zero,
  wingEntries: zero,
  wingExits: zero,
  lastNote: blank,
}) {
  static states = States.make(() => [Lobby, Wing, Courtyard])
}

export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export class Wing extends State.Compound<Wing>()("Wing") {
  static states = States.make(() => [Gallery, Archive])
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ wingEntries: target.wingEntries + 1 })),
    exit().update(Museum, ({ target }) => ({ wingExits: target.wingExits + 1 })),
    on(ReturnToLobby, Lobby),
    on(StepOutside, Courtyard),
  ])
}

export class Gallery extends State.Atomic<Gallery>()("Gallery", { note: blank }) {
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    exit().update(Museum, ({ state, target }) => ({
      galleryExits: target.galleryExits + 1,
      lastNote: state.note,
    })),
    on(WriteNote).update(Gallery, ({ event }) => ({ note: event.note })),
    on(MoveToArchive, Archive),
    on(ReenterGallery, Gallery).reenter(),
  ])
}

export class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export class Courtyard extends State.Atomic<Courtyard>()("Courtyard") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, WriteNote, MoveToArchive, ReenterGallery, StepOutside, ReturnToLobby],
})`,
        },
      ],
    },
    {
      id: "leaving-owner",
      heading: "Exact order during a microstep",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a transition leaves one or more states, Motive runs the microstep in this order.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Capture history.",
              detail:
                "A [shallow](/docs/completion-and-history/shallow-history) or [deep](/docs/completion-and-history/deep-history) history bookmark records the departing data before `exit()` runs.",
            },
            {
              lead: "Run exit actions inside out.",
              detail:
                "`Gallery` exits before `Wing`. Parallel regions exit in reverse document order. Multiple `exit()` declarations on one state run in written order.",
            },
            {
              lead: "Retire mounted work.",
              detail:
                "Motive marks the departing states’ timers, activities, and child state machines for cancellation.",
            },
            {
              lead: "Run the winning transition actions.",
              detail: "Their callbacks can still read the departing data, including patches from `exit()`.",
            },
            {
              lead: "Produce the incoming data and enter states.",
              detail:
                "Producers see the patches on `Museum` too. Motive installs fresh or restored data and runs [entry()](/docs/actions/entry) from parent to child.",
            },
            {
              lead: "Clear the remaining departed data.",
              detail:
                "If `exit().raise(CleanupQueued)` queued an [internal event](/docs/actions/raise) on the way to `Courtyard`, its guards now see `Gallery` as inactive.",
            },
          ],
        },
      ],
    },
    {
      id: "exit-rules",
      heading: "What skips exit() and which updates survive",
      blocks: [
        {
          _tag: "Table",
          headers: ["From `Gallery`", "What runs"],
          rows: [
            [
              "`WriteNote`",
              "The [targetless rule](/docs/events-and-transitions/targetless-on) updates the note. Nothing exits.",
            ],
            [
              "`MoveToArchive`",
              "`Gallery` exits and saves the note. `Wing` stays active and skips `exit()`.",
            ],
            [
              "`StepOutside`",
              "The rule on `Wing` exits both states. `Gallery` saves the note before `Wing` exits.",
            ],
            [
              "`ReenterGallery`",
              "[.reenter()](/docs/events-and-transitions/reenter) runs `exit()`, creates a fresh `Gallery` with an empty note, then runs `entry()`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "A bare `exit()` fails assembly with `EntryExitNeedsActions`. Chain at least one action onto each declaration.",
        },
        {
          _tag: "Paragraph",
          text: "These checks use a smaller state machine. It declares `StepOutside` directly on `Gallery` instead of `Wing`, so the producer for `Courtyard` can read `state.note`.",
        },
        {
          _tag: "Paragraph",
          text: "The transition leaves `Gallery`, so an [.update()](/docs/actions/update) targeting `Gallery` fails with `UpdateTargetMustRemainActive`. With the same update inside `exit()`, the producer reads the new note before it disappears.",
        },
        checkLab,
      ],
    },
  ],
})

const example = {
  lessonId: lesson.id,
  filename: "exit.ts",
  mode: "browser",
  summary: "Send EnterGallery and use Diff to see what changed in Museum.",
} as const
export const exit: PublishedLesson = {
  lesson,
  examples: [
    {
      ...example,
      id: "exit-01",
      title: "exit · Local fields disappear on exit",
      chart: visits,
      sourceCode: sources.exit01,
    },
    {
      ...example,
      id: "exit-02",
      title: "exit · Copy local data to Museum in exit()",
      chart: departures,
      sourceCode: sources.exit02,
    },
  ],
}

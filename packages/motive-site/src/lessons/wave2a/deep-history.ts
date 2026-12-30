import { bench, regions, restart } from "../../demos/deepHistory/Explorables.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import * as shallow from "./charts/editorTimed.js"
import * as deep from "./charts/editorDeep.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "completion-and-history/deep-history",
  title: "Deep History",
  examplePrefix: "deep-history",
  pageLayout: "reference",
  deck: "In an `Editor` state machine, you open the “Newsroom” workspace, start editing “Night ferry”, click into `Body` and type “Last crossing at nine.” Then you hit `Pause`.",
  summary:
    "Resume a paused draft with deep history, then compare its entry count and Autosave timer with a fork of the same draft.",
  keywords: [
    "Editor",
    "Workspace",
    "Recent",
    "Editing",
    "Body",
    "checkpoint",
    "Autosave",
    "reentry",
    "parallel",
    "snapshot.history",
  ],
  symbols: [
    "State.DeepHistory",
    "State.ShallowHistory",
    "HistoryDefault.make",
    "State.Parallel",
    "Timer.relative",
    "entry",
    "Simulator.fromSnapshot",
  ],
  diagnostics: [
    "ShallowHistoryRequiresDefault",
    "HistoryFallbackNeedsProducer",
    "HistoryNeedsDefault",
    "HistoryTargetMustBeRealDescendant",
    "HistoryTargetNeedsProducer",
    "HistoryUpdateRequiresAncestor",
    "InvalidHistory",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "paused-draft",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "With [shallow history](/docs/completion-and-history/shallow-history) on `Workspace`, hitting `Resume` gets you halfway there. The workspace and draft title come back. But `Body` sits one level deeper inside `Editing`, so Motive opens its initial child, `Title`. The text you just typed is gone.",
        },
        {
          _tag: "Paragraph",
          text: "Switch `Recent` to `State.DeepHistory` and you return to `Body` with the text intact. Both resumes arm a new `Autosave`. Fork the checkpoint just before `Pause` and the simulator keeps the same `Autosave.ref` but resets the clock. A recovering server keeps the original deadline.",
        },
        bench,
        {
          _tag: "Paragraph",
          text: "[Open shallow variant in Playground](/playground?example=deep-history-01) or [open deep + fork variant in Playground](/playground?example=deep-history-02).",
        },
      ],
    },
    {
      id: "recorded-descendants",
      heading: "What deep history records",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Let’s look closely at what Motive writes down when `Workspace` exits. Right before any `exit()` actions run, even on a terminal exit or interruption, Motive checks each exiting state for history bookmarks. For `Recent`, deep history saves the owner’s own typed data plus every active descendant down to the leaves.",
        },
        {
          _tag: "List",
          items: [
            { detail: '`Workspace` with `{ workspaceLabel: "Newsroom" }`' },
            { detail: '`Editing` with `{ draftTitle: "Night ferry" }`' },
            { detail: '`Body` with `{ bodyText: "Last crossing at nine." }`' },
          ],
        },
        {
          _tag: "Paragraph",
          text: "An exit action can patch a departing state, but the bookmark already holds the earlier value. It only records what’s inside `Workspace`, so it never rolls back `Editor.entries` on the root.",
        },
        {
          _tag: "Subheading",
          id: "same-draft",
          headingAlias: "beat-1",
          text: "Shallow vs. deep in the same draft",
        },
        {
          _tag: "Paragraph",
          text: "Look at `snapshot.history` for the same pause. With `State.ShallowHistory`, the record stops at `Workspace` and its direct child `Editing`. Since `Editing` may have to enter `Title` fresh, deeper states on that initial path must be able to construct themselves without extra arguments. Otherwise assembly reports `ShallowHistoryRequiresDefault`.",
        },
        {
          _tag: "Paragraph",
          text: "With `State.DeepHistory`, the record reaches `Body`. When `Resume` targets `Recent`, Motive feeds the saved state instances directly into entry. Saved data takes precedence over transition producers.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "editorDeep.ts",
          foldLabel: "Full editor program",
          code: sources.editorDeep,
          excerpt: excerpt(sources.editorDeep, "export class Recent"),
          expand: false,
        },
        { _tag: "Subheading", id: "parallel-regions", text: "Parallel regions and nested completions" },
        {
          _tag: "Paragraph",
          text: "You can put a bookmark directly inside a [parallel state](/docs/state-modeling/parallel-states), alongside its regions in `States.make`. Bookmarks never count as regions and never become active themselves.",
        },
        {
          _tag: "Paragraph",
          text: "Say `Reviewing` has two regions, `Legal` and `Editorial`. Legal has already reached `Approved`, a `State.Done` leaf. Editorial is still in `InReview`. What happens if you pause the review?",
        },
        regions,
        {
          _tag: "Paragraph",
          text: "Shallow history remembers the region roots and both enter their initial child, `Waiting`. Deep history restores both leaves and their data in a single step. Re-entering `Approved` raises `State.done(Legal)` again.",
        },
        { _tag: "Subheading", id: "before-first-exit", text: "Before the first exit" },
        {
          _tag: "Paragraph",
          text: "The editor starts in `Paused`. When `on(Resume, Recent)` runs for the first time, `Recent` has no record. Its default opens `Browsing`.",
        },
        {
          _tag: "Paragraph",
          text: "Give each bookmark a `static default` with `HistoryDefault.make(this, () => Browsing)`. The second argument must select a real descendant of the bookmark’s owner. Here, `Browsing` is a child of `Workspace`. If the target has required fields without defaults, pass a producer as the third argument. Give intervening states defaults for their fields.",
        },
        {
          _tag: "Paragraph",
          text: "You can chain `.update()`, `.emit()`, `.cancel()` and `.restart()` onto the default. They run after the owner’s entry actions and before the target enters. You can update the owner or an active ancestor. Once the bookmark has a record, Motive skips the fallback entirely.",
        },
        {
          _tag: "Table",
          foldLabel: "History default diagnostics",
          headers: ["Diagnostic", "What to check"],
          rows: [
            ["`HistoryNeedsDefault`", "Assembly requires a default on every bookmark."],
            [
              "`HistoryTargetMustBeRealDescendant`",
              "Assembly rejects another bookmark or any target outside the owner’s descendants.",
            ],
            [
              "`HistoryTargetNeedsProducer`",
              "TypeScript requires a producer for target fields without defaults.",
            ],
            [
              "`HistoryFallbackNeedsProducer`",
              "Assembly checks for missing data along the entire fallback path.",
            ],
            [
              "`HistoryUpdateRequiresAncestor`",
              "Assembly rejects updates outside the owner and its ancestors.",
            ],
          ],
        },
      ],
    },
    {
      id: "fresh-lifetime",
      heading: "Why Autosave gets a fresh timer on resume",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Pausing still exited `Editing`. Coming back through `Recent` restores the nested state path and every field along it. The work starts again.",
        },
        {
          _tag: "Subheading",
          id: "checkpoint-fork",
          headingAlias: "beat-2",
          text: "Deep resume vs. checkpoint fork",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Entering `Editing` the first time runs `entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 }))` and arms `Autosave`. Now `entries` is `1`.",
            },
            {
              detail:
                "At sequence 8, `Pause` exits `Body`, `Editing` and `Workspace`. The bookmark captures all three. Exit cancels the old timer.",
            },
            {
              detail:
                "At sequence 9, `Resume` targets `Recent`. Entering `Editing` again takes `entries` to `2`. The new `Autosave` has a new reference and a full 30,000 ms countdown.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Now take the snapshot from right before `Pause` and call `Simulator.fromSnapshot(EditorChart, saved, { timers })`. Motive validates the snapshot against the compiled state machine and reopens that exact frame without running any entry actions. The sequence stays at `7`, `entries` stays at `1`, and the body still reads “Last crossing at nine.” Even `Autosave.ref` is the same.",
        },
        {
          _tag: "Paragraph",
          text: "There’s one detail to keep straight. A simulator fork starts a virtual clock at `startAt` (epoch zero by default) and recalculates the deadline for the full duration. A durable server recovering the same running checkpoint keeps the committed absolute deadline. If a 30-second autosave has already waited 12 seconds, it has 18 seconds left.",
        },
        {
          _tag: "Paragraph",
          text: "If you want a [timer or activity](/docs/time/timers-and-arm) to survive `Pause` during normal transitions, mount it on an ancestor that stays active, like `Editor`, or in a parallel region outside `Workspace`.",
        },
      ],
    },
    {
      id: "durable-history",
      heading: "History across checkpoints and restarts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "What if the server restarts or the browser reloads its SharedWorker while the editor is sitting in `Paused`? Does `Recent` forget “Last crossing at nine.”?",
        },
        {
          _tag: "Paragraph",
          text: "No. **The committed checkpoint includes the history record.** Cluster SQL and browser IndexedDB encode the saved states with their Effect Schemas and key them by stable node ID in `wire.history`. Large saved fields share the same content-addressed chunks and reverse deltas as active fields through `FieldCodec.pack` and `FieldCodec.differences`.",
        },
        {
          _tag: "Paragraph",
          text: "When a successor loads the head, or you fork a paused snapshot, `Snapshot.validate` checks that the bookmark exists, its record includes the owner and every saved state matches its Schema. Deep history needs a complete subtree, with one child per compound state and every parallel region present down to the leaves. A missing leaf fails with `InvalidHistory`.",
        },
        restart,
        {
          _tag: "Paragraph",
          text: "Send `Resume` after the restart and `Recent` still restores `Workspace → Editing → Body`. The next exit from `Workspace` overwrites the record. A [live migration](/docs/versioning-and-migrations/migrations) can explicitly carry or clear it with `Migration.History`.",
        },
      ],
    },
  ],
})

export const deepHistory: PublishedLesson = {
  lesson,
  examples: [
    {
      title: "Shallow history resets Body and rearms Autosave",
      chart: shallow.EditorChart,
      sourceCode: sources.editorTimed,
    },
    {
      title: "Deep history restores Body and forking keeps the old timer",
      chart: deep.EditorChart,
      sourceCode: sources.editorDeep,
    },
  ].map(({ title, chart, sourceCode }, index) => {
    const example = {
      id: "deep-history-0" + (index + 1),
      lessonId: lesson.id,
      lessonAnchor: "beat-" + (index + 1),
      filename: "deep-history.ts",
      mode: "browser",
      title: lesson.title + " · " + title,
      chart,
      sourceCode,
      summary:
        "Send Resume, BeginEditing, EditBody and WriteBody. Pause and Resume to see which fields return.",
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}

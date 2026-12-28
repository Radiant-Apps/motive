import { Effect } from "effect"
import type { LessonBeatSnapshot } from "../../contracts.js"
import { defineLesson, demonstration } from "../authoring.js"
import { observed, valueOf } from "../runtime.js"
import * as shallow from "./charts/editorTimed.js"
import * as deep from "./charts/editorDeep.js"
import { editor, forkCheckpoint } from "./editor.js"
import { sources } from "./sources.js"

function reentered(s: LessonBeatSnapshot) {
  return (
    observed(s, "WriteBody", "Handled") &&
    valueOf(s, "Entries since checkpoint") === "1" &&
    valueOf(s, "Autosave.ref") !== "None" &&
    valueOf(s, "Autosave.ref") !== valueOf(s, "Checkpoint ref")
  )
}
function restoredBody(s: LessonBeatSnapshot) {
  return (
    s.activePaths.includes("Workspace.Editing.Body") &&
    valueOf(s, "Editing.draftTitle") === "Night ferry" &&
    valueOf(s, "Body.bodyText") === "Last crossing at nine."
  )
}

export const deepHistory = defineLesson({
  id: "completion-and-history/deep-history",
  title: "Deep History",
  examplePrefix: "deep-history",
  deck: "Restore every nested descendant with State.DeepHistory, while still arming fresh timers on re-entry.",
  summary:
    "Compare deep history restoration against forking a saved checkpoint by tracking entry counts and Autosave timer references.",
  keywords: ["Editor", "Workspace", "Recent", "Editing", "Body", "checkpoint", "Autosave", "reentry"],
  symbols: [
    "State.DeepHistory",
    "State.ShallowHistory",
    "Timer.relative",
    "entry",
    "Simulator.fromSnapshot",
  ],
  diagnostics: ["ShallowHistoryRequiresDefault", "HistoryFallbackNeedsProducer"],
  beats: [
    {
      ...demonstration(
        shallow.EditorChart,
        editor(shallow, () => Effect.runSync(shallow.start)),
      ),
      source: sources.editorTimed,
      focus: ["entry().update", "arm(Autosave)", "State.ShallowHistory"],
      title: "Shallow history resets Body and rearms Autosave",
      body: "Resume, edit the draft title and body, then pause and resume. Shallow history opens `Title`, increments the entry counter, and arms a new `Autosave` timer.",
      note: "Pause captures a checkpoint right before exiting. Compare its timer ref with the current one in Evidence.",
    },
    {
      ...demonstration(
        deep.EditorChart,
        editor(
          deep,
          () => Effect.runSync(deep.start),
          (saved) => Effect.runSync(deep.fork(saved)),
        ),
      ),
      presets: [forkCheckpoint],
      source: sources.editorDeep,
      focus: ["State.DeepHistory", "Simulator.fromSnapshot"],
      title: "Deep history restores Body; forking keeps the old timer",
      body: "With `Recent` changed to `State.DeepHistory`, resuming restores `Body` and its text, while re-entering `Editing` still arms a fresh `Autosave` timer. Forking the saved checkpoint instead reopens the exact pre-pause snapshot, keeping the original sequence, entry count, and timer ref.",
      note: "`Fork checkpoint` starts a branch from the snapshot saved just before Pause.",
    },
  ],
  proseSections: [
    {
      id: "recorded-descendants",
      heading: "What deep history records",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Right before exit actions run, `Workspace` records its own fields and every active descendant down to the leaves (including `Body` and its text). The same mechanism restores active leaves across parallel regions, without touching states outside `Workspace`.",
        },
        {
          _tag: "Paragraph",
          text: "Switch `Recent` back to `State.ShallowHistory` to see where default initial entry takes over for deeper states.",
        },
      ],
    },
    {
      id: "fresh-lifetime",
      heading: "Why Autosave gets a fresh timer on resume",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Pausing exits `Editing` and cancels its `Autosave` timer. Resuming re-enters `Editing`, runs its `entry()` action, and arms a brand-new `Autosave` timer with a new reference.",
        },
        {
          _tag: "Paragraph",
          text: "By contrast, `Simulator.fromSnapshot` resumes from a saved checkpoint without running entry actions, keeping the original sequence, entry count, and timer reference intact.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Write in Body, pause and resume with shallow history.",
      expected: "Title opens with one fresh entry and a new Autosave reference.",
      check: (s) =>
        s.activePaths.includes("Workspace.Editing.Title") &&
        valueOf(s, "Body.bodyText") === "None" &&
        reentered(s),
    },
    {
      beatId: "beat-2",
      prompt: "Rename the draft, write the last crossing time, then pause and resume.",
      expected: "Body and its text return with a new entry and a fresh timer.",
      check: (s) => restoredBody(s) && reentered(s),
    },
    {
      beatId: "beat-2",
      prompt: "After editing both fields and pausing, fork the saved checkpoint.",
      expected: "The saved sequence, text, entry count and Autosave reference all return together.",
      check: (s) =>
        restoredBody(s) &&
        valueOf(s, "Branch") === "Checkpoint fork" &&
        valueOf(s, "Checkpoint sequence") === String(s.seq) &&
        valueOf(s, "Entries since checkpoint") === "0" &&
        valueOf(s, "Autosave.ref") === valueOf(s, "Checkpoint ref"),
    },
  ],
})

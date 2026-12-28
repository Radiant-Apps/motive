import { Simulator } from "@radiantops/motive"
import { Effect } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { observed, valueOf } from "../runtime.js"
import * as ordinary from "./charts/editorOrdinary.js"
import * as shallow from "./charts/editorShallow.js"
import { editor } from "./editor.js"
import { sources } from "./sources.js"

export const shallowHistory = defineLesson({
  id: "completion-and-history/shallow-history",
  title: "Shallow History",
  examplePrefix: "shallow-history",
  deck: "Restore a compound state and its last active direct child with State.ShallowHistory.",
  summary:
    "Edit fields at three levels of Editor, pause, and compare ordinary entry against resuming through Recent.",
  keywords: ["Editor", "Workspace", "Editing", "Title", "Body", "Recent", "fallback", "Resume"],
  symbols: ["State.ShallowHistory", "HistoryDefault.make"],
  diagnostics: ["ShallowHistoryRequiresDefault", "HistoryFallbackNeedsProducer"],
  beats: [
    {
      ...demonstration(
        ordinary.EditorChart,
        editor(ordinary, () => Effect.runSync(Simulator.make(ordinary.EditorChart))),
      ),
      source: sources.editorOrdinary,
      focus: ["on(Resume, Workspace)", "[Browsing, Editing]"],
      title: "Ordinary re-entry resets the workspace",
      body: "Resume, edit the workspace label, enter `Editing`, rename the draft, open `Body`, and write a line. Pause and resume: targeting `Workspace` resets to `Browsing` with default fields.",
      note: "`EditWorkspace` sets `Newsroom`, `RenameDraft` sets `Night ferry`, and `WriteBody` writes a line of text.",
    },
    {
      ...demonstration(
        shallow.EditorChart,
        editor(shallow, () => Effect.runSync(Simulator.make(shallow.EditorChart))),
      ),
      source: sources.editorShallow,
      focus: ["State.ShallowHistory", "HistoryDefault.make", "on(Resume, Recent)"],
      title: "Restore one child level with ShallowHistory",
      body: "Resume once to exercise the fallback before any exit, then make all three edits and pause. Resuming through `Recent` restores `Workspace` (`Newsroom`) and `Editing` (`Night ferry`), while `Editing` starts fresh on `Title`.",
      note: "`Recent` is a history bookmark on `Workspace`, not an active state of its own.",
    },
  ],
  proseSections: [
    {
      id: "no-previous-visit",
      heading: "Fallback behavior before the first exit",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Editor` starts in `Paused`. Before `Workspace` has ever been exited, `Recent` has no saved record and falls back to `HistoryDefault.make(this, () => Browsing)`.",
        },
        {
          _tag: "Paragraph",
          text: "Once `Workspace` exits, the saved record takes precedence. If a fallback target needs fields without defaults, Motive reports `HistoryFallbackNeedsProducer` until you supply a producer.",
        },
      ],
    },
    {
      id: "one-child-deep",
      heading: "Why the draft title survives while Body resets",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Shallow history records only `Workspace` and its active direct child (`Editing`), preserving `Newsroom` and `Night ferry`. Because `Body` sits one level deeper inside `Editing`, it falls outside the shallow record and `Editing` re-enters its initial child (`Title`).",
        },
        {
          _tag: "Paragraph",
          text: "Re-entering `Editing` also starts fresh timers and activities. Deeper states reached via default entry must have default constructors, or chart checks report `ShallowHistoryRequiresDefault`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Write a line in Body, pause, and resume through ordinary entry.",
      expected: "`Browsing` opens with workspace label `Personal` and no active draft.",
      check: (s) =>
        observed(s, "WriteBody", "Handled") &&
        s.activePaths.includes("Workspace.Browsing") &&
        valueOf(s, "Workspace.workspaceLabel") === "Personal" &&
        valueOf(s, "Editing.draftTitle") === "None",
    },
    {
      beatId: "beat-2",
      prompt: "Send Resume through Recent before Workspace has ever been exited.",
      expected: "The fallback opens `Browsing` with `Recorded states` set to `None`.",
      check: (s) =>
        s.activePaths.includes("Workspace.Browsing") &&
        valueOf(s, "Recorded states") === "None" &&
        observed(s, "Resume", "Handled"),
    },
    {
      beatId: "beat-2",
      prompt: "Edit the workspace, draft title, and body, then pause and resume through Recent.",
      expected:
        "`Workspace` keeps `Newsroom` and `Editing` keeps `Night ferry`, while `Editing` opens `Title` and `Body` is `None`.",
      check: (s) =>
        observed(s, "WriteBody", "Handled") &&
        s.activePaths.includes("Workspace.Editing.Title") &&
        valueOf(s, "Workspace.workspaceLabel") === "Newsroom" &&
        valueOf(s, "Editing.draftTitle") === "Night ferry" &&
        valueOf(s, "Body.bodyText") === "None",
    },
  ],
})

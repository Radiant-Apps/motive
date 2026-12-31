import { draftSession, releaseDesk } from "../../demos/topology/panels.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { EditorChart } from "./charts/editor.js"
import { DeskChart } from "./charts/pair.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "understand/state-topology-and-history",
  title: "State Topology and History",
  examplePrefix: "state-topology-and-history",
  pageLayout: "reference",
  deck: "When you pause an editor and come back, which parts of the draft are still there?",
  summary:
    "Follow entry and exit through compound and parallel states. Compare ordinary entry with shallow and deep history, including the first visit before there’s a saved record.",
  keywords: ["editor", "parallel", "bookmark", "autosave", "initial", "orthogonal", "document order"],
  symbols: [
    "States.make",
    "State.Compound",
    "State.Parallel",
    "State.ShallowHistory",
    "State.DeepHistory",
    "HistoryDefault.make",
  ],
  diagnostics: [
    "InvalidStateTopology",
    "InitialMustBeDeepDescendant",
    "OnlyCompoundTakesInitial",
    "ParallelNeedsRegions",
    "TargetsMustBeOrthogonal",
    "HistoryNeedsDefault",
    "HistoryFallbackNeedsProducer",
    "ShallowHistoryRequiresDefault",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "tree-and-order",
      heading: "The state tree and entry order",
      blocks: [
        {
          _tag: "Paragraph",
          text: "While you write, the editor state machine has `Workspace`, `Editing`, and `Body` active together. They enter from parent to child and exit in reverse. Each `State.Compound` selects one child, the first in its tuple by default.",
        },
      ],
    },
    {
      id: "returns",
      heading: "What each history target restores",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Each return starts from the same pause in `Body`. Which one brings back the title without the paragraph?",
        },
        draftSession,
        {
          _tag: "Paragraph",
          text: "Ordinary entry follows the first child of `Workspace` to `Overview`. Shallow history restores `Workspace` and its active direct child, `Editing`, with the branch and title. With `States.make(() => [Outline, Body])`, `Editing` starts in `Outline`. Deep history restores the whole path through `Body`, including the paragraph.",
        },
        {
          _tag: "Paragraph",
          text: "`State.ShallowHistory` and `State.DeepHistory` are bookmarks. They never become active, so put a real child first in the compound state’s tuple. Whenever their parent exits, even at termination, Motive replaces each record before running any `exit()` actions.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "draft-session.ts",
          expand: false,
          code: sources.draftSession,
        },
        {
          _tag: "Paragraph",
          text: "History restores state paths and data. Exiting still cancels timers, interrupts Activities, and stops child state machines. Every state you enter runs its `entry()` actions again and mounts fresh work. Compare the retired and current `Autosave` references after Deep. To keep the original deadline, put the timer on a parent that stays active across the pause.",
        },
        {
          _tag: "Paragraph",
          text: "The [Editor example in the Playground](/playground?example=state-topology-and-history-01) starts inside `Workspace`. Send `Edit`, `Write`, and `Pause` before returning.",
        },
      ],
    },
    {
      id: "parallel-and-initial",
      heading: "Parallel regions and deep initial paths",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `State.Parallel` enters every region in tuple order, finishing one before starting the next. Exit reverses that order. In `Reviewing`, Legal enters first and Security exits first.",
        },
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "Advance Legal. The move from `LegalQueue` to `LegalReview` stays inside `Legal`, so Security keeps its place.",
        },
        releaseDesk,
        {
          _tag: "Paragraph",
          text: "After a pause, Shallow restores both regions with their reviewer and profile, then enters their queues. Deep also restores the active leaves and any note or ticket they held.",
        },
        {
          _tag: "Paragraph",
          text: "The target matters. If `LegalQueue` targeted `Legal` itself, both regions would reset. Motive looks past the parallel state for the nearest compound ancestor strictly containing both source and target. Here that’s the root. A rule on `Reviewing` targeting `LegalReview` would also exit both regions.",
        },
        {
          _tag: "Paragraph",
          text: "A compound root can start deeper in the tree. With `{ initial: () => LegalReview }`, Motive enters `Reviewing`, then `Legal`, then `LegalReview`. The unnamed region still enters `Security` and its first child, `SecurityQueue`.",
        },
        {
          _tag: "Paragraph",
          text: "An orthogonal initial names several targets, here `[LegalReview, SecurityAudit]`. The targets must be distinct. Neither may contain the other, and each pair must first meet at a parallel ancestor. Here they meet at `Reviewing`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "release-desk.ts",
          expand: false,
          code: sources.releaseDesk,
        },
        {
          _tag: "Paragraph",
          text: "With **Tuple order**, the root starts in `Intake` and the lab opens `Reviewing` from there. Before the first pause, the fallback for `ShallowDesk` targets only `LegalReview`, so Security starts in its queue. The fallback for `DeepDesk` targets `SecurityAudit`, leaving Legal in its queue.",
        },
        {
          _tag: "Paragraph",
          text: "In the [parallel Pair example in the Playground](/playground?example=state-topology-and-history-02), `Forward` advances both regions in the same step.",
        },
      ],
    },
    {
      id: "first-entry",
      heading: "History defaults and initial target checks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "What if you target a bookmark before its owner has ever exited? Every history node declares a fallback with `HistoryDefault.make(this, () => Target, producer)`. Pick a real descendant of the owner. If the target needs fields without constructor defaults, supply them in the producer. The rest of the path has to be constructible by default.",
        },
        {
          _tag: "Paragraph",
          text: 'With **No bookmark yet** in the editor, `LastCursor` supplies `"First-visit fallback"` for `Body.paragraph`. Its `.update(...)` increments `Editor.fallbackRuns` and its `.emit(...)` records `FallbackUsed`. Those actions run in the `"history"` phase just after the owner’s `entry()` actions and before the target enters. You can also chain `.restart(...)` and `.cancel(...)` for timers on the owner or an ancestor.',
        },
        {
          _tag: "Paragraph",
          text: "With a saved record, Motive skips the fallback producer and actions. Returning to `Editing` still increments the entry count, while `fallbackRuns` stays put.",
        },
        {
          _tag: "Paragraph",
          text: "Shallow history has to construct everything below the saved direct children afresh. Motive checks each child’s default entry path at assembly. That’s why `Outline` needs to work without arguments while `Body` can require a paragraph.",
        },
        {
          _tag: "Paragraph",
          text: "Only a compound state takes `initial` on `States.make`. An explicit target must be a grandchild or deeper descendant. A direct child or a history node fails validation with `InitialMustBeDeepDescendant`. To start at a direct child, put it first in the tuple.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript reports invalid topology at `Statechart.make` with `InvalidStateTopology`. For a worked example of `ShallowHistoryRequiresDefault`, see [Diagnostics](/docs/understand/laws).",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`ParallelNeedsRegions`:",
              detail:
                "Declare at least two regions. History nodes don’t count. A terminal state can’t be a region.",
            },
            {
              lead: "`HistoryFallbackNeedsProducer`:",
              detail: "Check for missing data on the whole fallback path, including other regions.",
            },
            {
              lead: "`ShallowHistoryRequiresDefault`:",
              detail:
                "Check that every state on each saved child’s initial path can be constructed without arguments.",
            },
          ],
        },
      ],
    },
  ],
})

const program = { lessonId: lesson.id, filename: "state-topology-and-history.ts", mode: "browser" } as const
export const topology: PublishedLesson = {
  lesson,
  examples: [
    {
      ...program,
      id: "state-topology-and-history-01",
      title: "State Topology and History · Ordinary, Shallow, and Deep reentry on a compound state",
      summary: "Edit a draft, write a paragraph, and pause before choosing how to return.",
      sourceCode: sources.editor,
      chart: EditorChart,
    },
    {
      ...program,
      id: "state-topology-and-history-02",
      title: "State Topology and History · Shallow vs. Deep history on a parallel state",
      summary: "Send Forward, then Pause. Compare Shallow and Deep across both regions.",
      sourceCode: sources.pair,
      chart: DeskChart,
    },
  ],
}

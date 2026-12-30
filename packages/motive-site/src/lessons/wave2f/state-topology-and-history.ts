import { draftSession, releaseDesk } from "../../demos/topology/panels.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { EditorChart } from "./charts/editor.js"
import { DeskChart } from "./charts/pair.js"
import { sources } from "./sources.js"

const diagnostics = [
  [
    "InvalidStateTopology",
    "TypeScript found an invalid child list or initial target at `Statechart.make`. Check the state named in the error.",
  ],
  [
    "InitialMustBeDeepDescendant",
    "Move a direct child to the front of the tuple. For a deeper start, name a real descendant at least two levels down.",
  ],
  [
    "OnlyCompoundTakesInitial",
    "Put `initial` on a compound state. A parallel state always enters all its regions.",
  ],
  [
    "TargetsMustBeOrthogonal",
    "Choose distinct targets in separate regions. Their nearest common ancestor must be parallel.",
  ],
  ["CompoundNeedsInitial", "Put a real child first, even when you specify a deeper initial target."],
  [
    "ParallelNeedsRegions",
    "Declare at least two regions. History nodes don’t count, and terminal states can’t be regions.",
  ],
  ["LeafHasNoChildren", "Keep child lists on compound and parallel states."],
  ["HistoryCannotBeRoot", "Mount the bookmark under the state you want it to remember."],
  ["HistoryCannotBeActive", "Target the bookmark in a rule. Read the active states it restores."],
  [
    "HistoryNeedsDefault",
    "Declare the fallback with `HistoryDefault.make` on the bookmark itself. Spreading the declaration loses its identity.",
  ],
  ["OnlyHistoryCanDeclareDefault", "Only a history node can declare `static default`."],
  [
    "HistoryTargetMustBeRealDescendant",
    "Choose a real state below the owner. The owner itself and other bookmarks are invalid.",
  ],
  [
    "HistoryTargetNeedsProducer",
    "Supply the target’s required fields in the third argument to `HistoryDefault.make`.",
  ],
  [
    "HistoryFallbackNeedsProducer",
    "Check the entire fallback path, including intermediate states and other regions entered by default.",
  ],
  ["HistoryUpdateRequiresAncestor", "Update the owner or one of its ancestors in the fallback."],
  [
    "ShallowHistoryRequiresDefault",
    "Give fresh descendants constructor defaults along each direct child’s initial path.",
  ],
] as const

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
  diagnostics: diagnostics.map(([law]) => law),
  beats: [],
  exercises: [],
  opening: [
    "Think of a Motive state machine as a single tree of states. The shape of that tree tells you which states can be active together and the order in which they enter and exit.",
    "When a transition targets a state with children, Motive keeps walking down until it reaches leaves. An explicit `initial` target and a history bookmark both tell it which path to take on the way down.",
  ],
  proseSections: [
    {
      id: "tree-and-order",
      heading: "The state tree and entry order",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A leaf (`State.Atomic`, `State.Done`, or `State.Error`) has no children. An active `State.Compound` has exactly one active child. An active `State.Parallel` has every region active at the same time.",
        },
        {
          _tag: "Paragraph",
          text: 'A `State.ShallowHistory` or `State.DeepHistory` node is a bookmark attached to its parent. It has no fields or rules of its own and can never be active. Any other kind of state can be the root. Its snapshot path is `""`, with dot-separated descendants like `Workspace.Editing.Body`.',
        },
        {
          _tag: "Paragraph",
          text: "Parents own the child list. In `static states = States.make(() => [Standby, Workspace])`, the function lets you declare the children later in the file. The tuple must be nonempty, with a fixed length and distinct sibling tags.",
        },
        {
          _tag: "Paragraph",
          text: "Tuple order matters. A compound state enters its first child by default, so a bookmark can never come first. A parallel state enters every region in tuple order. Entry runs outside in, finishing each region before starting the next. Exit runs in reverse, from the last region back to the first and from each leaf up to its parent.",
        },
        {
          _tag: "Paragraph",
          text: "One detail matters when you write a rule on the parent. An internal move from a compound state to a descendant keeps the compound state active. A self-target on a parallel state keeps that state active and resets its regions.",
        },
        {
          _tag: "Paragraph",
          text: "But if a rule on the parallel state targets a descendant in one region, Motive looks past the parallel state for the nearest compound ancestor strictly containing the source and target. Every region exits. Put a region’s own transitions inside that region to leave its peers alone.",
        },
      ],
    },
    {
      id: "returns",
      heading: "What each history target restores",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You can put both kinds of history on the same parent. Whenever that parent exits, even at termination, Motive records its data before any `exit()` actions run. Shallow history also saves the active direct children and their data. Deep history saves every active descendant down to the leaves. The next exit replaces the record.",
        },
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Start with Deep. The editor is in `Standby`, so there’s no saved `Workspace` yet. Watch the fallback supply the first paragraph. Then choose Edit & pause to start a fresh draft, switch branches, rename it, and pause in `Body`. Try each return from that same pause.",
        },
        draftSession,
        {
          _tag: "Paragraph",
          text: "Why does Shallow keep the title but lose the paragraph? `Editing` is a direct child of `Workspace`. Shallow restores it with its title, then follows its ordinary initial path to `Outline`. The paragraph belongs to `Body`, one level deeper.",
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
          _tag: "Table",
          headers: [
            "Target",
            "Draft after Edit & pause",
            "Review after advancing both regions and pausing",
          ],
          rows: [
            [
              "Ordinary",
              "`Workspace` starts on `main` in `Overview`.",
              "Both queues start with `unassigned` and `baseline`.",
            ],
            [
              "`ShallowHistory`",
              "The branch and title return. `Editing` starts in `Outline`.",
              "Both queues start with the saved reviewer and profile.",
            ],
            [
              "`DeepHistory`",
              "`Body` returns with its paragraph, title, and branch intact.",
              "Both reviews return with their note and ticket intact.",
            ],
          ],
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
          text: "A parallel state needs at least two regions. Neither `State.Done` nor `State.Error` can be a direct region. You can mount history nodes right alongside the regions. They don’t count toward the minimum or contribute a key to the result of `State.done(...)`.",
        },
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "From `Intake`, choose Ordinary. Advance Legal and Security, then pause. Compare Ordinary with Shallow. Both take you back to the queues, but look at who’s doing the review and which security profile is in effect. Deep brings back the note and ticket too.",
        },
        releaseDesk,
        {
          _tag: "Paragraph",
          text: "Sometimes you want to start deeper in the tree without reordering the children. Choose Single initial. With `{ initial: () => LegalReview }` on the compound root, Motive enters `Reviewing`, then `Legal`, then `LegalReview`. The unnamed region still enters `Security` and its first child, `SecurityQueue`.",
        },
        {
          _tag: "Paragraph",
          text: "Try Orthogonal initial to start in `[LegalReview, SecurityAudit]`. For each pair of targets, neither may contain the other and their nearest common ancestor must be a `State.Parallel`. Here they meet at `Reviewing`.",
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
          text: "You can see the same rule for an unnamed region on first entry through history. Reset and choose Shallow. Its fallback targets only `LegalReview`, so Security starts in its queue. Reset and choose Deep to see the other region take its default.",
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
          text: 'In the editor, `LastCursor` supplies `"First-visit fallback"` for `Body.paragraph`. Its `.update(...)` increments `Editor.fallbackRuns` and its `.emit(...)` records `FallbackUsed`. Those actions run in the `"history"` phase just after the owner’s `entry()` actions and before the target enters. You can also chain `.restart(...)` and `.cancel(...)` for timers on the owner or an ancestor.',
        },
        {
          _tag: "Paragraph",
          text: "Once there’s a record, Motive skips both the producer and the fallback actions. Reset the editor, choose Deep, pause, and choose Deep again. The entry count goes up, but `fallbackRuns` stays at one.",
        },
        {
          _tag: "Paragraph",
          text: "Shallow history has to construct everything below the saved direct children afresh. Motive checks each child’s default entry path at assembly. That’s why `Outline` needs to work without arguments while `Body` can require a paragraph.",
        },
        {
          _tag: "Paragraph",
          text: "Only a compound state takes `initial` on `States.make`. An explicit `initial` target must be a grandchild or deeper descendant. A direct child or a history node fails validation with `InitialMustBeDeepDescendant`. TypeScript flags invalid topology at `Statechart.make` with `InvalidStateTopology`.",
        },
        {
          _tag: "Table",
          headers: ["Where you set initial", "Rejected target", "Why"],
          rows: [
            ["`ReleaseDesk`", "`Reviewing`", "Direct child. Put it first in the tuple."],
            ["`ReleaseDesk`", "`DeepDesk`", "A bookmark can’t be an initial target."],
            ["`Reviewing`", "`LegalReview`", "Parallel states enter every region."],
            [
              "`ReleaseDesk`",
              "`[LegalQueue, LegalReview]`",
              "Both targets belong to the same exclusive choice.",
            ],
          ],
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "What to check"],
          rows: diagnostics.map(([law, reason]) => ["`" + law + "`", reason]),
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

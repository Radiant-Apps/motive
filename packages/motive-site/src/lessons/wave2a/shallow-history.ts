import { comparator, probe } from "../../demos/shallowHistory/labs.js"
import { defineLesson, diffLines, type PublishedLesson } from "../authoring.js"
import * as ordinary from "./charts/editorOrdinary.js"
import * as shallow from "./charts/editorShallow.js"
import { sources } from "./sources.js"

const before = sources.editorOrdinary.split("\n")
const after = sources.editorShallow.split("\n")
const diff = diffLines(sources.editorOrdinary, sources.editorShallow)
const changes = diff.added.flatMap<readonly [string, string]>((line, i) => {
  const removed = diff.removed[i]
  const added = [["+", after[line - 1]!]] as const
  return removed ? [["−", before[removed - 1]!] as const, ...added] : added
})

const { lesson } = defineLesson({
  id: "completion-and-history/shallow-history",
  title: "Shallow History",
  pageLayout: "reference",
  examplePrefix: "shallow-history",
  deck: "You pause halfway through writing “Night ferry”. Resume both editors. Ordinary entry resets the workspace. Shallow history restores the workspace and its last active child. What happens to the body text?",
  summary:
    "Compare ordinary entry into Workspace with a shallow history bookmark that restores the last active direct child and its fields.",
  keywords: ["Editor", "Workspace", "Editing", "Title", "Body", "Recent", "fallback", "Resume"],
  symbols: ["State.ShallowHistory", "HistoryDefault.make"],
  diagnostics: [
    "ShallowHistoryRequiresDefault",
    "HistoryFallbackNeedsProducer",
    "HistoryTargetNeedsProducer",
    "HistoryNeedsDefault",
    "HistoryCannotBeActive",
    "CompoundNeedsInitial",
    "HistoryUpdateRequiresAncestor",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    { id: "beat-1", heading: "", blocks: [comparator] },
    {
      id: "beat-2",
      heading: "Point Resume at a bookmark",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In this state machine, `Editor` switches between `Paused` and `Workspace`. Inside `Workspace`, you can be `Browsing` or `Editing`. Inside `Editing`, you move from `Title` to `Body`.",
        },
        {
          _tag: "Paragraph",
          text: 'When `Paused` sends you straight back to `Workspace`, Motive constructs it from scratch. Its label goes back to `"Personal"` and its first child, `Browsing`, opens. That’s handy for a reset. What if you only meant to step away for a moment?',
        },
        {
          _tag: "Paragraph",
          text: "Import `HistoryDefault` from `@radiantops/motive`, add `Recent` inside `Workspace`, and change the target of the `Resume` rule.",
        },
        {
          _tag: "Explorable",
          title: "Changes to the editor",
          outcome: "Add Recent to Workspace and point Resume at Recent.",
          render: (h) =>
            h.div
              .class("sh-diff")
              .attr("aria-label", "Changes from ordinary to shallow history")
              .children(
                changes.flatMap(([sign, line]) => [
                  sign === "−" &&
                    line.includes("static rules") &&
                    h.div.class("sh-hunk").children("@@ class Paused @@"),
                  sign === "−" &&
                    line.includes("static states") &&
                    h.div.class("sh-hunk").children("@@ class Workspace @@"),
                  line.startsWith("export class Recent") &&
                    h.div.class("sh-hunk").children("@@ class Recent @@"),
                  h.div.attr("data-change", sign).children(h.span(sign), h.code(line)),
                ]),
              ),
        },
        {
          _tag: "Paragraph",
          text: "`Recent` takes no `Self` type parameter, fields or `static rules`. It never becomes active. You won’t see it in `Query.substate(Workspace)`, and `EditorChart.at(Recent)` fails with `HistoryCannotBeActive`. Keep a real child first in `States.make`. Putting the bookmark first fails assembly with `CompoundNeedsInitial`.",
        },
        {
          _tag: "Paragraph",
          text: "Open the [ordinary editor](/playground?example=shallow-history-01) or the [shallow history editor](/playground?example=shallow-history-02) in Playground.",
        },
        {
          _tag: "Code",
          filename: "editorOrdinary.ts",
          foldLabel: "Ordinary entry",
          language: "ts",
          code: sources.editorOrdinary,
          expand: false,
        },
        {
          _tag: "Code",
          filename: "editorShallow.ts",
          foldLabel: "Shallow history",
          language: "ts",
          code: sources.editorShallow,
          expand: false,
        },
      ],
    },
    {
      id: "one-child-deep",
      heading: "Why the draft title survives while Body resets",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'On the [edit tape](#beat-1), choose **Paused in Body** and select `WriteBody`. Each level owns the field that matches its lifetime. `Workspace` holds `"Newsroom"`, `Editing` holds `"Night ferry"`, and `Body` holds `"Last crossing at nine."`',
        },
        {
          _tag: "Paragraph",
          text: "Now select `Pause`. Before any exit actions run, Motive saves the bookmark’s owner and its active direct child, along with their data. The draft title survives because it belongs to `Editing`. The text belongs to `Body`, one level deeper.",
        },
        {
          _tag: "Paragraph",
          text: "When you resume, Motive restores `Workspace` and `Editing` from the record. Then `Editing` follows its own initial path into `Title`. If you open `Body` again, you get an empty string. Try pausing in `Browsing` instead. Each exit overwrites `Recent` with whichever direct child was active.",
        },
        {
          _tag: "Paragraph",
          text: "Under a `State.Parallel` owner, shallow history saves the owner and each direct region root. Each region then follows its own initial path.",
        },
        {
          _tag: "Paragraph",
          text: "One lifetime detail is easy to miss. Pausing still exits the states and cancels their timers and activities. Resuming runs entry actions again and starts fresh work. If you need `Body` and its text back too, [Deep History](/docs/completion-and-history/deep-history) saves the active descendants all the way down to the leaves.",
        },
      ],
    },
    {
      id: "no-previous-visit",
      heading: "Fallback behavior before the first exit",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Try [Cold start](#cold-start), then resume both editors. `Editor` starts in `Paused`, so `Workspace` hasn’t even been entered yet. With nothing in `snapshot.history` for `Recent`, Motive follows the fallback to `Browsing`. Both editors open with the label `"Personal"`.',
        },
        {
          _tag: "Paragraph",
          text: "Every bookmark needs its own `static default`. Omitting it or spreading a copy of another declaration fails assembly with `HistoryNeedsDefault`. The fallback must point to a real descendant of the owner.",
        },
        {
          _tag: "Paragraph",
          text: "If the target requires a field with no constructor default, pass a producer as the third argument to `HistoryDefault.make`. TypeScript flags a missing producer with `HistoryTargetNeedsProducer`. Other states along the fallback path still need constructor defaults.",
        },
        {
          _tag: "Paragraph",
          text: "Before the target enters, the owner runs any actions chained to the fallback. They can emit events, control timers or update the owner or an active ancestor. A saved record skips the fallback and all its actions.",
        },
      ],
    },
    {
      id: "assembly",
      heading: "Which states need defaults?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Think about where each state gets its data. In this smaller state machine, the ordinary transitions supply an `id` when they enter `Editing`, `Title` or `Body`. Move the one required field and see what `Statechart.make` can prove about the bookmark alone.",
        },
        probe,
        {
          _tag: "Paragraph",
          text: "A shallow bookmark can restore `Editing` with its saved fields, but it has to construct `Title` fresh. There’s no `BeginEditing` event on that path. A required field on `Title` triggers `ShallowHistoryRequiresDefault` even if you always supply it during ordinary entry.",
        },
        {
          _tag: "Paragraph",
          text: "If resetting that field makes sense, give it a default with `Schema.withConstructorDefault`. If the value needs to survive, use `State.DeepHistory`. A required field on `Body` is fine either way because `Body` lies off the initial path.",
        },
        {
          _tag: "Paragraph",
          text: "On the first visit, `Browsing` has no saved id. Without a producer, assembly reports `HistoryFallbackNeedsProducer`.",
        },
      ],
    },
  ],
})

const program = { lessonId: lesson.id, filename: "shallow-history.ts", mode: "browser" } as const
export const shallowHistory: PublishedLesson = {
  lesson,
  examples: [
    {
      ...program,
      id: "shallow-history-01",
      lessonAnchor: "beat-1",
      title: "Shallow History · Ordinary re-entry resets the workspace",
      summary: "Pause and resume into Workspace to start over in Browsing.",
      chart: ordinary.EditorChart,
      sourceCode: sources.editorOrdinary,
    },
    {
      ...program,
      id: "shallow-history-02",
      lessonAnchor: "beat-2",
      title: "Shallow History · Restore one child level with ShallowHistory",
      summary: "Resume through Recent to restore Workspace and its last active direct child.",
      chart: shallow.EditorChart,
      sourceCode: sources.editorShallow,
    },
  ],
}

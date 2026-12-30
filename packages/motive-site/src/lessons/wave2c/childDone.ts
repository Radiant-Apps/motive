import { handoff, neverOutput } from "../../demos/childDone/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import Stay from "./charts/done01.js"
import Publish from "./charts/done02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "child-charts/child-done",
  title: "Child.Done",
  pageLayout: "reference",
  examplePrefix: "child-done",
  deck: "Child completion and parent delivery happen in separate commits. Read the decoded output from `event.value` and decide whether to keep the settled slot or copy fields out. Motive omits `.Done` when the child's output is `never`.",
  summary:
    "Inspect a terminal RenderJob before its result reaches Publication, then copy the PDF metadata onto Published.",
  keywords: ["Rendered", "delivery", "output", "Published", "retention", "retirement", "re-entry"],
  symbols: ["State.Done", "Renderer.Done", "event.value", "ChildOutcome", "childOption", "Schema.Never"],
  diagnostics: ["WorkOutcomeNeedsHandler", "ContractOutputMustMatchClosure", "ChildClientTargetMustExist"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "two-commits",
      headingAlias: "beat-1",
      heading: "Separate commits for child and parent",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Picture `Publication` waiting in `Preparing` while its child state machine, `RenderJob`, runs `RenderEdition` to build a PDF.",
        },
        {
          _tag: "Paragraph",
          text: "Click **Finish rendering**. The child commits `#2`, but the parent is still at `#1` and its `Renderer` slot still says `Running`. Deliver `Renderer.Done`, then switch the parent rule to compare where the result ends up.",
        },
        handoff,
        {
          _tag: "Code",
          filename: "publication.ts",
          language: "ts",
          foldLabel: "Publication and RenderJob",
          code: sources.done02.trimEnd(),
        },
        {
          _tag: "Paragraph",
          text: "The parent mounts the child with `spawn(Renderer)`. When `RenderJob` enters `Rendered`, the runtime carries its terminal result across the boundary as a `ChildOutcome` delivery to `Publication`. It encodes the value using the child's `output` schema and decodes it with the parent site's expected `output` schema. A schema mismatch is caught before any parent transition runs. Only when `Publication` accepts that delivery does the parent run `on(Renderer.Done)` and commit `#2`.",
        },
        {
          _tag: "Paragraph",
          text: "That gap matters for durable recovery. If the process crashes right after `RenderJob` commits `Done`, its successor still owes the delivery to `Publication`. It does not need to render the PDF again.",
        },
        {
          _tag: "Paragraph",
          text: "If the child also emitted progress events the parent subscribed to, `ChildOutcome` carries their count in `through`. The parent checks it against its `childThrough` cursor and reports `Gap` until every earlier subscribed emission has landed in order. Completion never overtakes the last progress update.",
        },
      ],
    },
    {
      id: "copy-or-retain",
      headingAlias: "beat-2",
      heading: "Retained child slots vs. copying event.value out",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside `on(Renderer.Done)`, `event.value` is the decoded output of the child's **root** state. Because `Rendered` is a direct `State.Done` child of `RenderJob`, you get `{ readonly artifact: string; readonly pages: number }` directly. There is no `Rendered` wrapper to unwrap.",
        },
        {
          _tag: "Paragraph",
          text: "When you handle a single Activity with a targetless `on(RenderEdition.Done)`, Motive clears the Activity row right away. A targetless `on(Renderer.Done)` keeps the child slot on `Preparing` and stores the child's terminal `exit` there. You can still call `parent.child(Renderer)` to inspect its `Done` snapshot.",
        },
        {
          _tag: "Table",
          headers: [
            "Parent rule",
            "Parent state",
            "Renderer slot",
            "childOption(Renderer)",
            "Child snapshot",
          ],
          rows: [
            ["Targetless", "`Preparing`", "`Settled` with exit", "`Some` (same child)", "`Done`"],
            ["Transition out", "`Published`", "Retired", "`None`", "`Done`, unmounted"],
            [
              "`.reenter()`",
              "`Preparing`",
              "Fresh `Running` slot",
              "`Some` (new child)",
              "Old `Done`, new `Running`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The moment `Publication` leaves `Preparing` for `Published`, Motive retires the slot. `parent.child(Renderer)` now fails with `ChildClientTargetMustExist`. The child's own terminal snapshot still exists under its `child-…` instance ID.",
        },
        {
          _tag: "Paragraph",
          text: "**Copy every field you need out of `event.value` into the target state** or use `.update()` on an ancestor. Here `Published` declares `RenderResult.fields`, so returning `event.value` copies both fields in the same commit that retires `Renderer`.",
        },
        {
          _tag: "Paragraph",
          text: "Want a fresh render? Choose **Re-enter Preparing**. The rule saves the previous result on `Publication.lastResult` and spawns a new `RenderJob`. Replay the old delivery. Motive rejects its old ref as `Stale` and leaves the new child running.",
        },
        {
          _tag: "Paragraph",
          text: "What if the child has more than one way to succeed? Multiple direct `State.Done` children give a compound root a union of their result schemas. For tagged payloads, branch with `match.tag(...).exhaustive()`. A payloadless `State.Done` still delivers `.Done` with `event.value` set to `undefined`.",
        },
        {
          _tag: "Paragraph",
          text: "A parallel root succeeds once every region settles, even if one region ended in `State.Error`. Its output maps each region tag to an Effect `Exit`.",
        },
      ],
    },
    {
      id: "never-output",
      heading: "Why output: Schema.Never omits .Done",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Think of a live sync worker that loops between `Idle` and `Busy`. A compound root with no **direct** `State.Done` child has `output: Schema.Never`. Even if a nested `Batch` enters `BatchDone`, the worker can handle that completion locally and keep running.",
        },
        {
          _tag: "Paragraph",
          text: "Try the parallel root, then leave one region open. If even one region has no way to settle through `State.Done` or `State.Error`, the root can never settle.",
        },
        neverOutput,
        {
          _tag: "Paragraph",
          text: "With `output: Schema.Never`, Motive omits `.Done` from the child site in TypeScript and at runtime. Families omit `.MemberDone` too. A `.batch` still has its aggregate `.Done` because the batch can be empty or finish through member failures.",
        },
        {
          _tag: "Paragraph",
          text: "You can make the same promise up front with `Statechart.contract`. Close it with a root that can succeed and assembly rejects it with `ContractOutputMustMatchClosure`.",
        },
        {
          _tag: "Paragraph",
          text: "If a single child can succeed, the parent must handle `.Done` unconditionally whenever the mounting state is active. That includes handlers on a guaranteed parallel peer or a mandatory descendant. For example, if `Publication` mounts `Renderer`, its sole substate `Preparing` can handle `Renderer.Done`. If no rule covers `Renderer.Done`, or the only rule has a guard and no fallback, Motive reports `WorkOutcomeNeedsHandler`.",
        },
        {
          _tag: "Paragraph",
          text: 'To test `Publication` on its own, use `sim.resolveChild(Renderer, { artifact: "guide.pdf", pages: 12 })` on a parent simulator. To test the two commits and the codec round trip together, register both state machines on `StatechartEngine.layerMemory` and start only `Publication`.',
        },
        {
          _tag: "Paragraph",
          text: "Follow a modeled failure in [Child.Error](/docs/child-charts/child-error), track progress in [Child emissions](/docs/child-charts/child-emissions), send commands in [Child mail and .send()](/docs/child-charts/child-mail-and-send), or trace an unexpected failure in [Child.Defect](/docs/supervision/child-defect).",
        },
      ],
    },
  ],
})

export const childDone: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "child-done-01",
      lessonId: lesson.id,
      title: "Child.Done · Terminal child before parent delivery",
      filename: "child-done.ts",
      mode: "browser",
      chart: Stay,
      sourceCode: sources.done01,
      summary: "Stay in Preparing and inspect the settled Renderer slot.",
    },
    {
      id: "child-done-02",
      lessonId: lesson.id,
      title: "Child.Done · Copy event.value into Published",
      filename: "child-done.ts",
      mode: "browser",
      chart: Publish,
      sourceCode: sources.done02,
      summary: "Copy the filename and page count onto Published as Preparing exits.",
    },
  ],
}

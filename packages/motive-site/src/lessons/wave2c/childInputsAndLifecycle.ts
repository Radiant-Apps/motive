import { exportLifecycleLab } from "../../demos/childLifecycle/lab.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import * as inputs01 from "./charts/inputs01.js"
import * as inputs02 from "./charts/inputs02.js"
import { exportLifecycle } from "./lifecycleSource.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "child-charts/child-inputs-and-lifecycle",
  title: "Child inputs and lifecycle",
  pageLayout: "reference",
  examplePrefix: "child-inputs-and-lifecycle",
  deck: "When a parent state machine spawns a child, Motive captures the child’s input once at birth.",
  summary:
    "Edit the parent mid-upload, cancel and replace the worker, then deliver a late result and send a command to the old handle.",
  keywords: [
    "ExportJob",
    "birth",
    "input",
    "cancel",
    "revision",
    "stale",
    "incarnation",
    "Interrupted",
    "Cancelled",
    "AlreadyTerminal",
  ],
  symbols: [
    "spawn",
    "init",
    "ExportWorker",
    "childOption",
    "Statechart.make",
    "Statechart.id",
    ".update",
    ".reenter",
    "client.interrupt",
  ],
  diagnostics: [
    "MalformedEvent",
    "ChildArmingDefect",
    "MalformedInput",
    "InputMismatch",
    "InvalidStatechartIdentity",
    "ChildClientTargetMustExist",
    "InstanceEnded",
    "ChildInterruptedWithoutCancellation",
    "SeedTupleMustBeFixed",
    "SeedMustBeInitiallyEntered",
    "DuplicateSeed",
    "InitiallyEnteredStatesNeedSeeds",
    "InitRequiresInput",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "export-lifecycle",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You click Export on revision 1 of a guide. `Document` enters `Exporting` and spawns `ExportWorker`. Halfway through the PDF upload, you spot a typo.",
        },
        {
          _tag: "Paragraph",
          text: "Bump the parent revision once and watch which side moves and which side stays put.",
        },
        exportLifecycleLab,
        {
          _tag: "Paragraph",
          text: "You don’t want the upload to switch files mid-stream or report revision 1’s PDF as if it came from revision 2. You might expect the child to stay wired to the parent’s live fields, the way a React child re-renders when a parent prop changes.",
        },
        {
          _tag: "Paragraph",
          text: "Instead, `ExportWorker` runs its own state machine, `ExportJobChart`, against the captured input. If the parent leaves `Exporting` and comes back, Motive cancels the first worker, gives the second a fresh identity and fences off late results from the first.",
        },
      ],
    },
    {
      id: "birth-input-capture",
      headingAlias: "beat-1",
      heading: "Birth input is a snapshot, not a live link",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Follow the two rules that read and update the document revision.",
        },
        {
          _tag: "Code",
          filename: "export-lifecycle.ts",
          language: "ts",
          code: exportLifecycle,
          excerpt: excerpt(exportLifecycle, "export class Exporting", "export const DocumentChart"),
          foldLabel: "Child and parent state machines",
        },
        {
          _tag: "Paragraph",
          text: 'On entry, Motive sets `Exporting`’s fields to `documentId: "guide"` and `revision: 1`. The producer in `spawn(ExportWorker, ...)` reads those fields once and Motive checks the result against `ExportInput`.',
        },
        {
          _tag: "Paragraph",
          text: "Click Edit parent to send `Edit({ revision: 2 })`. The rule calls `.update(Exporting, ...)` without leaving the state, so this edit skips the spawn producer. The parent advances to sequence 3 with revision 2. The worker keeps uploading revision 1.",
        },
        {
          _tag: "Paragraph",
          text: "The parent keeps the captured input on its child slot (`Snapshot.Member.input`) for startup and recovery. The child’s `init` receives the decoded input and its derived instance ID. It returns a fixed tuple of initial states, here `[new Uploading(input)]`. TypeScript and the startup checks reject duplicate seeds, seeds for inactive states and missing required seeds.",
        },
        {
          _tag: "Paragraph",
          text: "The child’s snapshot has no separate copy of its birth input. Here `Uploading` holds the document ID and revision so the `UploadDocument` Activity can read them. Entering `Uploaded` drops both fields.",
        },
        {
          _tag: "Paragraph",
          text: "To change what a running worker does, [send it a command](/docs/child-charts/child-mail-and-send). To start a new worker with the latest revision, re-enter `Exporting`.",
        },
      ],
    },
    {
      id: "cancellation-and-fencing",
      headingAlias: "beat-2",
      heading: "Parent exit, fresh incarnations, and late-result fencing",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Click Cancel export. `Document` leaves `Exporting` and commits `Draft` with a `Stop` intent for the worker.",
        },
        {
          _tag: "Paragraph",
          text: "The memory engine used here keeps the parent’s mailbox locked after that commit until the child has ended. Cluster records a durable stop duty in the parent commit and delivers the cancellation asynchronously.",
        },
        {
          _tag: "Paragraph",
          text: "If the stop reaches a running worker, the worker handles `Cancel` by running its exit actions from the innermost state outward and committing `Cancelled`. Only then does the engine interrupt `UploadDocument` and cancel any children the worker owns. If the stop wins the race with birth, the worker never starts.",
        },
        { _tag: "Subheading", text: "`Cancelled` vs. `Interrupted`" },
        {
          _tag: "List",
          items: [
            {
              detail:
                "`Cancelled` means the parent stopped owning the child. This happens on owner exit, re-entry, removal of a family key or termination of the parent. A cancelled worker sends no `Done`, `Error` or `Defect` back to the parent.",
            },
            {
              detail:
                "`Interrupted` records an explicit stop of a root state machine through `client.interrupt` or the operator’s `interruptParked`. Child handles have no interrupt command.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Click Interrupt root during an upload. The root commits `Interrupted` and the worker commits `Cancelled`. Cancel export leaves the root in `Draft` instead.",
        },
        {
          _tag: "Paragraph",
          text: 'An unexpected interruption outside parent cancellation goes through `ExportWorker.Defect`. The kernel converts an interruption-only cause to `ChildInterruptedWithoutCancellation`. When an interrupted child has no recorded cause, the memory engine uses that same diagnostic and Cluster uses `Exit.die("ChildInterrupted")`.',
        },
        { _tag: "Subheading", text: "Every re-entry mints a fresh incarnation" },
        {
          _tag: "Paragraph",
          text: "Reset the lab, edit once, cancel and start another export. Worker #1 captured revision 1 at parent sequence 2. Worker #2 captured revision 2 at sequence 5. The history labels these birth positions `seq 2` and `seq 5`.",
        },
        {
          _tag: "Paragraph",
          text: "Each entry into `Exporting` creates an occurrence reference for the worker. On the wire, the field called `revision` holds the parent commit sequence. The document revision belongs to the input.",
        },
        {
          _tag: "Paragraph",
          id: "occurrence-ref",
          text: '`["Ref/v1", chartName, instanceId, mountId, key, revision, microstep, ordinal]`',
        },
        {
          _tag: "Paragraph",
          text: "The `microstep` identifies the step within that commit and `ordinal` distinguishes mounts in the same step. Durable instances also append `startId`. Motive hashes the reference and attempt number together to derive the child’s instance ID.",
        },
        { _tag: "Paragraph", id: "child-id", text: '`child-<sha256(["Child/v1", ref, attempt])>`' },
        {
          _tag: "Paragraph",
          text: "Expand the two IDs in the history. Both workers started on attempt 1, but their birth sequences differ, so each has its own ID. A self-transition with `.reenter()` also creates a fresh reference, even when it replaces the worker in one commit.",
        },
        {
          _tag: "Paragraph",
          text: "A retry after a modeled failure keeps the reference and increments `attempt`. That also changes the ID, so a result from the first attempt cannot settle the second.",
        },
        { _tag: "Subheading", text: "Both sides of the late-result fence" },
        {
          _tag: "Paragraph",
          text: 'In a distributed system, cancellation is never instantaneous across processes. Suppose worker 1 finished uploading `"guide-r1.pdf"` right before `Cancel` reached its runner, so its `ChildOutcome` packet arrives at `Document` after worker 2 is already uploading revision 2.',
        },
        {
          _tag: "Paragraph",
          text: "That packet carries worker 1’s `ref`, `attempt`, and emission cursor (`through`). Before `Document` runs any rule, Motive checks the packet against the currently mounted `ExportWorker` slot.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "If `Document` is currently in `Draft`, no slot is mounted, so the kernel rejects the packet as `Stale` without committing or advancing `Document`’s `seq`.",
            },
            {
              detail:
                "If `Document` is back in `Exporting` with worker 2, `current.ref !== packet.ref`, so the kernel again rejects the packet as `Stale`. `Document` stays in `Exporting` at the same `seq`, and worker 2 keeps uploading revision 2 undisturbed.",
            },
            {
              detail:
                "If `Document` has already reached a terminal state (for example after `client.interrupt`), the kernel returns `AlreadyTerminal`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The same fencing protects the child’s own mailbox when you hold a client handle.",
        },
        {
          _tag: "Code",
          filename: "saved-worker.ts",
          language: "ts",
          expand: true,
          code: `import { Statechart } from "@radiantops/motive"
import { Effect } from "effect"
import { DocumentChart, ExportWorker } from "./export-lifecycle.js"

export const replace = Effect.gen(function* () {
  const doc = (yield* DocumentChart.client)(Statechart.id("doc-42"))
  yield* doc.start()
  yield* doc.send.BeginExport({ documentId: "guide", revision: 1 })
  const worker1 = yield* doc.child(ExportWorker)

  yield* doc.send.CancelExport()
  yield* doc.send.BeginExport({ documentId: "guide", revision: 2 })
  yield* worker1.awaitTerminal

  // InstanceEnded { status: "cancelled" }
  const reply = yield* Effect.result(worker1.send.CheckUpload())
  const worker2 = yield* doc.child(ExportWorker)
  return { reply, worker2 }
})`,
        },
        {
          _tag: "Paragraph",
          text: "Calling `doc.child(ExportWorker)` looks up the live incarnation in `Document`’s snapshot and returns a `Component` client without root-only `start` or `interrupt`. If `Exporting` might already have exited by the time you look it up, use `doc.childOption(ExportWorker)` to get `Option.none()` instead of `ChildClientTargetMustExist`. Once incarnation 1 is cancelled, `worker1` stays pinned to that retired `child-...` ID forever. Calling `doc.child(ExportWorker)` again resolves incarnation 2’s fresh handle.",
        },
      ],
    },
    {
      id: "input-boundaries",
      heading: "Command validation vs. child input validation",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `Draft`, try an empty ID and then revision 0. The first command fails before any rule runs. The second reaches the spawn producer because `BeginExport` accepts any integer, but `ExportInput` requires a positive revision.",
        },
        {
          _tag: "Table",
          headers: ["Input tried in `Draft`", "Where validation runs", "Outcome", "What changes"],
          rows: [
            [
              '`documentId: ""`',
              "At command admission, `BeginExport` requires `Schema.NonEmptyString`.",
              "`MalformedEvent` from the client or engine. Decoding manually before `Simulator.send` gives `SchemaError`.",
              "Nothing commits. `Document` stays in `Draft` at the same `seq`.",
            ],
            [
              "`revision: 0`",
              "When arming the child, `ExportInput` requires `revision > 0`.",
              '`ChildArmingDefect` naming `site: "ExportWorker"`',
              "The step rolls back. The parent stays in `Draft` and no child is born.",
            ],
            [
              "Using a child ID for a root",
              'Root ID construction with `Statechart.id("child-...")`',
              "`InvalidStatechartIdentity`",
              "Only the parent can start a child with `spawn(...)`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For a root state machine, `root.start(input)` checks the declared input and rejects invalid fields with `MalformedInput`. Repeating the call with equal encoded input returns `AlreadyStarted`, even if object keys appear in a different order. A valid call with different encoded input fails with `InputMismatch`.",
        },
        {
          _tag: "Paragraph",
          text: "Follow a worker’s result back to its parent in [Child.Done](/docs/child-charts/child-done) and [Child.Error](/docs/child-charts/child-error). For progress updates during an upload, see [Child emissions](/docs/child-charts/child-emissions). To compare a worker with an Activity or a component, revisit [Child charts and spawn](/docs/child-charts/child-charts-and-spawn).",
        },
      ],
    },
  ],
})
export const childInputsAndLifecycle: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "child-inputs-and-lifecycle-01",
      lessonId: lesson.id,
      title: "Child inputs and lifecycle · Startup input is a snapshot",
      filename: "child-inputs-and-lifecycle.ts",
      mode: "browser",
      chart: inputs01.DocumentChart,
      sourceCode: sources.inputs01,
      summary: "Edit the parent after spawning ExportWorker and inspect its captured revision.",
    },
    {
      id: "child-inputs-and-lifecycle-02",
      lessonId: lesson.id,
      title: "Child inputs and lifecycle · Cancel, replace, and fence stale results",
      filename: "child-inputs-and-lifecycle.ts",
      mode: "browser",
      chart: inputs02.DocumentChart,
      sourceCode: sources.inputs02,
      summary: "Cancel the export and start another revision under a fresh worker identity.",
    },
  ],
}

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
          text: "Look closely at what happened the moment `Document` entered `Exporting`.",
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
          text: 'When `Document` transitions from `Draft` into `Exporting`, Motive installs `Exporting`’s state data (`documentId: "guide"`, `revision: 1`), then immediately runs the `spawn(ExportWorker, ...)` producer and constructs the value against `ExportInput`.',
        },
        {
          _tag: "Paragraph",
          text: "If you combine `spawn()` with `entry()` actions on the same state, child birth inputs are captured right before those actions run. Singular `invoke()` and `arm()` capture their inputs right after. If an `entry()` action patches a field on `Exporting`, a spawned child sees the value `Exporting` entered with, whereas an Activity on `Exporting` sees the patched value.",
        },
        {
          _tag: "Paragraph",
          text: "The parent stores that captured input on its child slot (`Snapshot.Member.input`) so the engine can boot the child and recover it after a restart. Inside `ExportJobChart`, `init({ input, instanceId })` is a pure function that receives the decoded `ExportInput` alongside the child’s derived `child-...` instance ID and returns a fixed tuple of initial state instances (`[new Uploading(input)]`). TypeScript and boot validation both make sure `init` seeds only initially entered states, with no duplicates and no required seeds omitted.",
        },
        {
          _tag: "Paragraph",
          text: "The child’s own snapshot does not keep a hidden copy of its birth input. Anything the child needs after boot belongs on the state that `init` seeds. Here `Uploading` holds `documentId` and `revision` directly, so `UploadDocument` reads them from `state` and `Uploading` drops them automatically when the job finishes.",
        },
        {
          _tag: "Paragraph",
          text: "Now send `Edit({ revision: 2 })` while `Exporting` is active. That rule is targetless and calls `.update(Exporting, ...)`, so `Document` never leaves `Exporting`. `Exporting.revision` advances to `2`, and `Document`’s sequence number ticks up, while the parent’s recorded birth input, the child’s `Uploading` state, and the running `UploadDocument` Activity all stay on revision `1`.",
        },
        {
          _tag: "Paragraph",
          text: "If you want a live child to react to mid-flight changes, send it an explicit command with `.send()` (covered on [Child mail and .send()](/docs/child-charts/child-mail-and-send)) or replace the worker by re-entering `Exporting`.",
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
          text: "So what happens when revision 1 is no longer the export you want? Send `CancelExport`.",
        },
        {
          _tag: "Paragraph",
          text: "`Document` leaves `Exporting`, commits `Draft` first, and records a `Stop` intent for `ExportWorker` in that commit’s plan. The parent does not block waiting for the child to unwind before committing `Draft`. Instead, the engine enacts the stop duty asynchronously against the child’s mailbox.",
        },
        {
          _tag: "Paragraph",
          text: 'If cancellation wins the race with birth, the child cannot start (`InstanceEnded` with `status: "cancelled"`). If it is already `Running`, the engine submits a `Cancel` stimulus to the child. The child runs its own `exit` actions inside out, stops `UploadDocument` (and cancels any grandchildren of its own), and commits terminal status `Cancelled`.',
        },
        { _tag: "Subheading", text: "`Cancelled` vs. `Interrupted`" },
        {
          _tag: "List",
          items: [
            {
              detail:
                "`Cancelled` means the parent stopped owning the child (the parent exited `Exporting`, removed a family key, re-entered `Exporting` with `.reenter()`, or itself ended). A `Cancelled` child sends no `Done`, `Error`, or `Defect` back to its parent. Its retirement was already decided by the parent’s own transition.",
            },
            {
              detail:
                "`Interrupted` means a caller or operator explicitly stopped a root state machine via `client.interrupt` (or `interruptParked`). When you interrupt a root, the root commits `Interrupted`, and its active children still receive `Cancel` and commit `Cancelled`. You cannot call `interrupt` on a child handle at all, and if a child somehow ends with an unexpected interruption outside parent cancellation, the parent sees `ChildInterruptedWithoutCancellation` on `ExportWorker.Defect`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Compare clicking Cancel export (`Document` moves to `Draft`, worker commits `Cancelled`) with clicking Interrupt root (`Document` commits `Interrupted`, and the active worker still commits `Cancelled`).",
        },
        { _tag: "Subheading", text: "Every re-entry mints a fresh incarnation" },
        {
          _tag: "Paragraph",
          text: "Now go back to `Draft` and start another export at revision 2 (or use a self-transition with `.reenter()`, like `on(RestartExport, Exporting, ...).reenter()`, to replace the worker in one parent commit).",
        },
        {
          _tag: "Paragraph",
          text: "Every time `Exporting` enters, Motive computes a fresh occurrence reference (`ref`) from the exact parent coordinate where that mount was born.",
        },
        {
          _tag: "Paragraph",
          text: '`["Ref/v1", chartName, instanceId, mountId, key, revision, microstep, ordinal]`',
        },
        {
          _tag: "Paragraph",
          text: "Here `revision` is the parent commit sequence (`seq`) that entered `Exporting`, `microstep` is the microstep index inside that commit, and `ordinal` is the mount’s position within that microstep (durable deployments also append the instance’s `startId`). Motive then hashes that `ref` together with `attempt` (`1` on first spawn) into the child’s deterministic instance ID.",
        },
        { _tag: "Paragraph", text: '`child-<sha256(["Child/v1", ref, attempt])>`' },
        {
          _tag: "Paragraph",
          text: "Edit once, cancel, and start revision 2. In the incarnation history, worker 1 was born at parent `seq` 2 and worker 2 at `seq` 5. Compare `[rev 2, ms 1, ord 0]` with `[rev 5, ms 1, ord 0]`. Their `ref` coordinates differ, so their `child-...` instance IDs differ too.",
        },
        {
          _tag: "Paragraph",
          text: "If you attach `.retry(...)` to a spawned child and a modeled failure triggers attempt 2, Motive keeps the same `ref` and bumps `attempt` from `1` to `2`. Because `Identity.child` hashes both `ref` and `attempt`, the retry still boots under a brand-new `child-...` ID, while exiting and re-entering `Exporting` starts over with a brand-new `ref` at `attempt: 1`.",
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
          text: "Notice one intentional quirk in `DocumentChart` above. `BeginExport` accepts any `Schema.Int` for `revision`, while `ExportInput` requires `Schema.Int.check(Schema.isGreaterThan(0))`. That lets you see how Motive separates public command admission from child mounting when invalid data arrives while `Document` is in `Draft`.",
        },
        {
          _tag: "Table",
          headers: ["Input tried in `Draft`", "Where validation runs", "Outcome", "What changes"],
          rows: [
            [
              '`documentId: ""`, `revision: 1`',
              "Command encoding / admission (`BeginExport` requires `Schema.NonEmptyString`)",
              "`MalformedEvent` on `StatechartClient` or raw engine (`SchemaError` if decoding manually before `Simulator.send`)",
              "Nothing commits. `Document` stays in `Draft` at the same `seq`.",
            ],
            [
              '`documentId: "guide"`, `revision: 0`',
              "Child arming inside `Exporting` (`ExportInput` requires `revision > 0`)",
              '`ChildArmingDefect` naming `site: "ExportWorker"`',
              "The fold rolls back. `Document` stays in `Draft` at the same `seq`, and no child is born.",
            ],
            [
              "Calling `start(...)` on a child ID",
              'Root identity check (`Statechart.id("child-...")`)',
              "`InvalidStatechartIdentity`",
              "Children are started only by parent `spawn(...)`, never manually.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For comparison, a root state machine with a declared `input` checks its own birth data on `root.start(input)`. Invalid fields fail with `MalformedInput`. Repeating `start` with equal encoded input returns `AlreadyStarted`, and calling `start` again with different encoded bytes fails with `InputMismatch`. Children skip `start()` completely because the parent’s `spawn()` producer supplies and validates their input inside the parent’s entering step.",
        },
        {
          _tag: "Paragraph",
          text: "From here, see how a child’s terminal output crosses back into the parent on [Child.Done](/docs/child-charts/child-done) and [Child.Error](/docs/child-charts/child-error), how a parent sends commands to a running child on [Child mail and .send()](/docs/child-charts/child-mail-and-send), how numbered progress updates stay ordered across retries and replacement on [Child emissions](/docs/child-charts/child-emissions), or revisit when to choose `spawn()` over `invoke()` and `Component` on [Child charts and spawn](/docs/child-charts/child-charts-and-spawn).",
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

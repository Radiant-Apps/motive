import { activityLab } from "../../demos/activityDefect/lab.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { invoiceRender, renderFaults } from "./activityDefectSources.js"
import { InvoiceChart as InPlace } from "./charts/activity01.js"
import { InvoiceChart as Ancestor } from "./charts/activity02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "supervision/activity-defect",
  title: "Activity.Defect",
  pageLayout: "reference",
  examplePrefix: "activity-defect",
  deck: "When a bound Activity Effect dies, Motive creates an incident and routes `Activity.Defect` to the mounting state or an ancestor. When the input producer throws while arming that Activity, the whole step rolls back and `Activity.Defect` never runs.",
  summary:
    "Break an invoice renderer before and after commit. Follow the work reference through rollback, re-entry, ancestor supervision and root parking.",
  keywords: [
    "Invoice",
    "Billing",
    "Rendering",
    "handler",
    "producer",
    "reentry",
    "mixed cause",
    "self-interruption",
    "parking",
    "event.incident",
    "event.defect",
  ],
  symbols: [
    "Render.Defect",
    "Cause.squash",
    "State.defect",
    ".retry",
    ".reenter",
    "StatechartEngine.StatechartOps",
  ],
  diagnostics: [
    "StepDefect",
    "SimulatorDefect",
    "ActivityInterruptedWithoutCancellation",
    "UndeclaredActivityFailure",
    "ActivityHandlerDefect",
    "InstanceParked",
    "ListenerCannotBeActive",
    "DuplicateDefectListener",
    "DefectScopeNeedsProducer",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "failure-site",
      heading: "Handler defects vs. transition producer throws",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Try **Throw in input producer**, then **Die inside bound Effect**. Watch the sequence number and the `Render` ref.",
        },
        activityLab,
        {
          _tag: "Paragraph",
          text: "If you’ve spent time with Effect, you already separate expected domain errors (`Effect.fail`) from bugs and crashes (`Effect.die`). An Activity has a second boundary that catches almost everyone once. There’s a difference between deciding to start work and running the bound Effect.",
        },
        {
          _tag: "Paragraph",
          text: "Here, `Invoice` contains `Billing`, which contains `Rendering`. When you click **Throw in input producer**, `Rebill` asks to re-enter `Rendering` with a divisor of zero. Computing the input for `invoke(Render, makeInput)` throws. The sequence number doesn’t move and the original `Render` keeps running. Try **Refresh** and you’ll see the same ref.",
        },
        {
          _tag: "Paragraph",
          text: "Motive makes the whole decision synchronously. Guards, `.update()` patches, transition producers and Activity inputs all run before the engine commits anything. **Throw in transition producer** breaks the formula on `Recalculate` a little earlier in that same decision. Either throw aborts the whole step, as would an input that fails the Activity’s schema.",
        },
        {
          _tag: "Code",
          filename: "invoice-render.ts",
          language: "ts",
          foldLabel: "Invoice rules and memory engine",
          excerpt: `invoke(Render, ({ state }) => {
  if (state.divisor === 0) throw new Error("Cannot compute scale for divisor 0")
  return { scale: 100 / state.divisor }
}).retry(RenderRetry),`,
          code: invoiceRender,
        },
        {
          _tag: "Paragraph",
          text: "On an awaited `send`, the memory engine or Cluster hands `StepDefect` straight back to the caller. There’s no incident and no `Render.Defect`. With `{ discard: true }` or an engine-driven step, there’s no caller waiting for that reply. An unhandled decision defect can then park a root or escalate from a child. In the `Simulator`, a throwing producer gives you `SimulatorDefect` and leaves `sim.snapshot` unchanged.",
        },
        {
          _tag: "Paragraph",
          text: 'Now break the bound Effect. By the time the handler discovers the missing PDF font, the state machine has already committed `Rendering` and handed out a work reference. Motive wraps the handler call in `Effect.suspend`, so a synchronous throw inside the handler and `Effect.die(new Error("Missing PDF font"))` both arrive as defects. The Activity host sends the outcome back for a separate decision.',
        },
      ],
    },
    {
      id: "in-place-and-reenter",
      headingAlias: "beat-1",
      heading: "Handling a defect in place and remounting with .reenter()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In the [invoice lab](#failure-site), choose **In place on Rendering**, then **Die inside bound Effect**. The targetless `on(Render.Defect)` rule saves the incident without leaving `Rendering`. The step commits, `seq` increments and the state machine stays `Running`.",
        },
        {
          _tag: "Paragraph",
          text: "**Motive clears a single Activity slot as soon as its outcome settles.** Even though `Rendering` is still active, `snapshot.activities` is empty. Click **Refresh**. The sequence advances again, but there’s still no `Render`.",
        },
        {
          _tag: "Paragraph",
          text: "A self-target keeps `Rendering` active and skips entry. Add `.reenter()` and Motive exits `Rendering`, enters it again and runs `invoke` with fresh input. Click **Restart (.reenter())**. The empty slot now holds a fresh ref. Click **Restart (.reenter())** again to compare two refs side by side. Open either one to see it in full.",
        },
        {
          _tag: "Code",
          filename: "activity-defect-local.ts",
          language: "ts",
          code: sources.activity01.trimEnd(),
          foldLabel: "Handle in place and restart",
          excerpt: `on(Render.Defect),
on(Refresh),
on(Restart, Rendering).reenter(),`,
        },
        {
          _tag: "Paragraph",
          text: "The [in-place Playground example](/playground?example=activity-defect-01) keeps just the rules for handling and restarting.",
        },
      ],
    },
    {
      id: "causes-retries-and-payloads",
      heading: "What reaches Activity.Defect?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "**Any `Die` bypasses retry.** If the font service times out with a plain `Effect.fail`, Motive consults `RenderRetry` before delivering `Render.Error`. Now imagine the cleanup step also throws while closing a socket. In the [invoice lab](#failure-site), choose **In place on Rendering** to start fresh, then **Fail + Die** to send both reasons together.",
        },
        {
          _tag: "Code",
          filename: "render-faults.ts",
          language: "ts",
          foldLabel: "Bound Render handler",
          code: renderFaults,
          excerpt: `return yield* Effect.failCause(
  Cause.fromReasons([
    Cause.makeFailReason(FontServiceTimeout.make({ message: "Font server timed out" })),
    Cause.makeDieReason(new TypeError("Socket already closed")),
  ]),
)`,
        },
        {
          _tag: "Paragraph",
          text: "Motive checks `Cause.hasDies(exit.cause)` before running the retry policy. It skips `RenderRetry` entirely, whichever reason came first. Now look at the two values the `Render.Defect` rule received.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`event.defect`",
              detail:
                "comes from `Cause.squash`. It picks the first `Fail` ahead of any `Die`. Here you see `FontServiceTimeout`, even though the socket error sent the outcome to `Render.Defect`.",
            },
            {
              lead: "`event.incident`",
              detail:
                "is an `Incident.Record`. It carries the incident ID, origin, target, ancestry, time, sequence, message ID, stimulus and provenance. Read `event.incident.cause.reasons` for every reason in order, including the `TypeError` hiding behind the timeout. A keyed `MemberDefect` also gives you `event.key`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you store that evidence in state, remember that durable engines encode it as JSON. A plain JavaScript `Error` can fail to encode under `Schema.Unknown`. The example uses `Schema.Defect()` for the defect and `Schema.Cause(Schema.Defect(), Schema.Defect())` for the mixed Cause.",
        },
        {
          _tag: "Paragraph",
          text: "**Unexpected self-interruption also reaches `Activity.Defect`.** Choose **Reset**, then **Effect.interrupt**. There’s no `Fail` or `Die`, so Motive wraps the interruption in `ActivityInterruptedWithoutCancellation`. Its `arming` identifies the interrupted ref. Now choose **Reset**, then **Cancel (leave Rendering)**. Exiting the state cancels the work on purpose. You get no `Done`, `Error` or `Defect`.",
        },
        {
          _tag: "Paragraph",
          text: "A handler can also break its contract at runtime. A `Fail` with no declared `error` becomes `UndeclaredActivityFailure`. If you explicitly declare `error: Schema.Never` and a `Fail` slips through, validation fails and you get `ActivityHandlerDefect`.",
        },
      ],
    },
    {
      id: "supervision-and-parking",
      headingAlias: "beat-2",
      heading: "Ancestor supervision and root parking",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive checks that you’ve covered every possible modeled `Activity.Error`. Handling `Activity.Defect` is optional. In the [invoice lab](#failure-site), choose **Billing → Halted**, then **Die inside bound Effect**. This time `Billing` catches `Render.Defect` and moves the whole billing phase to `Halted`, taking the evidence with it.",
        },
        {
          _tag: "Paragraph",
          text: "If several Activities or child state machines share a supervisor, use `State.defect(Billing)` to catch defects from the subtree. On the path up from `Rendering`, the nearer listener wins. At each state, Motive tries an exact `Render.Defect` listener before a matching scope. The [ancestor Playground example](/playground?example=activity-defect-02) shows the exact listener on `Billing`.",
        },
        {
          _tag: "Table",
          headers: ["Assembly diagnostic", "What went wrong"],
          rows: [
            [
              "`ListenerCannotBeActive`",
              "A listener on `Halted` can never be active while `Rendering` owns `Render`.",
            ],
            [
              "`DuplicateDefectListener`",
              "Two rules on the same state listen for the same defect or the same defect scope.",
            ],
            [
              "`DefectScopeNeedsProducer`",
              "The scope sits outside the listener’s subtree or contains no Activity or child state machine.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Return to the [invoice lab](#failure-site), choose **Unhandled root (parks)** and click **Die inside bound Effect**. Where could the defect go if nobody handled it?",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "In a child state machine,",
              detail:
                "the child runs its exit actions inside out, cancels its other work and commits an `Escalated` snapshot with the Cause. Its parent receives [Child.Defect](/docs/supervision/child-defect) or `MemberDefect`. A child never parks on its own.",
            },
            {
              lead: "At the root,",
              detail:
                "there’s no parent left to supervise it. The memory engine or Cluster parks the root at the last committed `Running` snapshot and interrupts any other running Activities. Try **Refresh** to see `InstanceParked`. Ordinary snapshot reads fail too, but the timeline stays readable. Operators can use `StatechartEngine.StatechartOps` to inspect the incident with `listParked` and `incident`, then choose `redriveParked` or `interruptParked`.",
            },
            {
              lead: "In the Simulator,",
              detail:
                "there’s no parking layer. An unhandled defect at the root commits a terminal `Escalated` snapshot with `snapshot.cause`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "For the full decision between channels, see [Modeled Error and Defect](/docs/supervision/modeled-error-and-defect). [Activity.Error](/docs/side-effects/activity-error) covers modeled failure matching and Resource failures. Follow [Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion) for retry deadlines and journals, or [Required Outcomes and Optional Supervision](/docs/supervision/required-and-optional-defect-dispositions) for listener coverage.",
        },
      ],
    },
  ],
})

export const activityDefect: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "activity-defect-01",
      lessonId: lesson.id,
      lessonAnchor: "in-place-and-reenter",
      title: "Activity.Defect · Handle a defect in place and reenter to remount",
      filename: "activity-defect.ts",
      mode: "browser",
      chart: InPlace,
      sourceCode: sources.activity01,
      summary: "Send Refresh, then Restart. Compare the Render references in the Workbench.",
    },
    {
      id: "activity-defect-02",
      lessonId: lesson.id,
      lessonAnchor: "supervision-and-parking",
      title: "Activity.Defect · Ancestor supervision vs. producer throws",
      filename: "activity-defect.ts",
      mode: "browser",
      chart: Ancestor,
      sourceCode: sources.activity02,
      summary: "Send Recalculate with divisor 0, inspect the error, then try Refresh.",
    },
  ],
}

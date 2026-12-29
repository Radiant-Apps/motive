import type { DocBlock, PlaygroundExample } from "../contracts.js"
import { recorder, layers, contract } from "../demos/ActivitiesExplorables.js"
import { defineLesson } from "./authoring.js"
import { sources } from "./sources/activities.js"

const paragraph = (text: string): DocBlock => ({ _tag: "Paragraph", text })
const code = (filename: string, code: string): DocBlock => ({
  _tag: "Code",
  language: "ts",
  filename,
  code,
  expand: true,
})
const list = (items: [string, string][], ordered = false): DocBlock => ({
  _tag: "List",
  items: items.map(([lead, detail]) => ({ lead, detail })),
  ordered,
})

export const activities = defineLesson({
  id: "side-effects/activities-and-invoke",
  title: "Activities & invoke",
  pageLayout: "hub",
  examplePrefix: "order",
  deck: "Pure transitions are great right up until you need to charge a credit card, query a database, or call an API whose response decides what state you move to next.",
  summary:
    "Mount an Activity with `invoke`, bind its Effect handler, and see what happens when a payment reply arrives after cancellation or re-entry.",
  keywords: [
    "ChargeCard",
    "cancel",
    "late reply",
    "interruption",
    "includeAttempt",
    "sends",
    "Stale",
    "Superseded",
    "NotArmed",
    "idempotencyKey",
    "Activity.of",
    "Activity.Done",
    "Activity.Error",
    "Activity.Defect",
    "Simulator.resolve",
    "Simulator.reject",
    "Simulator.crash",
  ],
  symbols: [
    "Activity.make",
    "invoke",
    "ChargeCard.of",
    "OrderChart.toLayer",
    "chart.toLayer",
    "StatechartEngine.layerMemory",
    "ChargeCard.Done",
    "ChargeCard.Error",
    "ChargeCard.Defect",
    "Simulator.make",
    "Simulator.fromSnapshot",
    "simulator.resolve",
    "simulator.reject",
    "simulator.crash",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ActivityInterruptedWithoutCancellation",
    "ActivitySendNeedsListener",
    "OccurrenceMountsAtMostOnce",
    "ConflictingDefinition",
    "InputlessMountCannotTakeProducer",
  ],
  beats: [],
  proseSections: [
    {
      id: "where-work-runs",
      heading: "The two halves of an Activity",
      blocks: [
        paragraph(
          "In Motive, transitions are synchronous and pure. You never `await` a promise or yield an `Effect` inside `on(...)`. If you just need to fire a notification outward and keep moving, like an audit log or a receipt email, use [.emit()](/docs/side-effects/emit). When the state machine needs the result or failure of async work, declare an Activity and mount it on a state with `invoke`.",
        ),
        recorder,
        list(
          [
            [
              "The contract (`Activity.make`)",
              "lives beside your states. It declares schemas for `input`, `success`, and optional `error`, plus `sends` and `emits` if the work needs to report progress.",
            ],
            [
              "The handler (`chart.toLayer`)",
              "lives where you run the state machine. It takes `input` and an `idempotencyKey`, plus `send` and `emit` when declared, and returns an `Effect.Effect<Success, Error, Services>`.",
            ],
          ],
          true,
        ),
        paragraph(
          "Splitting those pieces buys you two things. The state machine commits its decision (“we entered `Charging`, and we owe one `ChargeCard` run for order 42”) before touching the network. And you can test the decisions with `Simulator.make` without mocking a single HTTP client.",
        ),
        paragraph("Here’s the payment flow. Read `Charging.rules` from top to bottom."),
        code("orderChart.ts", sources.orderChart),
        list([
          [
            "`invoke(ChargeCard, ...)`",
            "captures the input on entry. You can also pass a `Query` if you need fields from an ancestor or a parallel region.",
          ],
          ["`on(ChargeCard.Done, ...)`", "copies the receipt ID from `event.value` into `Charged`."],
          [
            "`on(ChargeCard.Error, ...)`",
            "gets a decline reason from `event.error` and the full Effect cause on `event.cause`.",
          ],
          [
            "`on(ChargeCard.Defect, ...)`",
            "sends unexpected failures to `Failed`, so a bug can’t look like a declined card.",
          ],
          [
            "`on(Cancel, Cancelled)`",
            "exits early and interrupts the handler. `RetryCharge` uses `.reenter()` to start a fresh invocation.",
          ],
        ]),
        paragraph(
          "Leave out the rule for a decline and you’ll get `WorkOutcomeNeedsHandler`. The state machine has to know what to do with every possible success and modeled failure.",
        ),
      ],
    },
    {
      id: "handler",
      heading: "Wiring up the Effect handler",
      blocks: [
        paragraph(
          "You can import `OrderChart` anywhere, render diagrams from it, or feed it straight into the simulator. When you’re ready to run it for real, bind the handler through `OrderChart.toLayer(...)`. TypeScript checks for missing or misspelled keys and checks the return and error types against your schemas.",
        ),
        code("chargeGateway.ts", sources.chargeGateway),
        layers,
        list([
          [
            "Services flow through the Layer.",
            "Yielding `PaymentGateway` adds it to the requirements of `OrderLive`. Provide your gateway layer in production and a fake in tests. You can swap the memory engine for a browser worker or Cluster and keep the same handler.",
          ],
          [
            "You get an `idempotencyKey` for free.",
            "Pass it to a gateway that deduplicates requests. Motive keeps the key across retries and durable recovery. To give each retry attempt its own key, use `ChargeCard.of({ handler, includeAttempt: true })`. Resuming the same attempt still reuses its key.",
          ],
          [
            "Handlers can live in separate modules.",
            "`ChargeCard.of(handler)` gives the function contextual typing without importing the whole state machine.",
          ],
          [
            "Need per-instance setup?",
            "Pass an infallible Effect to `OrderChart.toLayer`. It runs once per activation with a `Scope` and `Statechart.CurrentInstance`, so you can acquire handles that release when the instance deactivates.",
          ],
        ]),
      ],
    },
    {
      id: "cancellation",
      heading: "What happens when the state exits mid-flight",
      blocks: [
        paragraph(
          "Say the order is sitting in `Charging`. The commit that entered it recorded a `Start` for one specific run of `ChargeCard`. The engine forked your Effect fiber right after that commit. Now the customer clicks Cancel.",
        ),
        list(
          [
            [
              "The state machine commits first.",
              "It enters `Cancelled` and records a `Stop` for that run.",
            ],
            [
              "The engine interrupts the fiber.",
              "On a live process, finalizers you attached with `Effect.acquireRelease` or `Effect.ensuring` run. That’s where you can close a socket or release a local handle.",
            ],
            [
              "No outcome event fires.",
              "Leaving the state already decided where to go. Cancellation by the owner doesn’t trigger `Done`, `Error`, or `Defect`.",
            ],
            [
              "Late replies can’t change the order.",
              "If `Charging` is gone, the simulator reports `Stale` with reason `NotArmed`. If you’re already back in `Charging`, the old reply is still stale. The new invocation has its own reference, so the reason is `Superseded`.",
            ],
          ],
          true,
        ),
        paragraph(
          "Interruption can’t take back a request that already reached the gateway. A hard process crash can skip finalizers entirely. And re-entering starts a new invocation with a new key. If you’re unsure whether the first charge went through, check with the gateway before starting another one.",
        ),
      ],
    },
    {
      id: "outcomes",
      heading: "How outcomes route back into the state machine",
      blocks: [
        {
          _tag: "Table",
          headers: ["Effect exit", "Activity channel", "Required handler?"],
          rows: [
            ["Succeeds", "`ChargeCard.Done` with `event.value`", "Yes, unless success is `Schema.Never`."],
            [
              "Fails with a modeled error",
              "`ChargeCard.Error` with `event.error` and `event.cause`",
              "Yes, if a modeled error is possible, including Resource errors.",
            ],
            [
              "Dies or interrupts itself",
              "`ChargeCard.Defect` with `event.defect` and `event.incident`",
              "Optional. Unhandled defects escalate to supervision or park the root.",
            ],
          ],
        },
        paragraph(
          "For copying `event.value` into destination states or inspecting `event.cause`, see [Activity.Done](/docs/side-effects/activity-done) and [Activity.Error](/docs/side-effects/activity-error). For retries before `Error` fires and catching unexpected crashes, see [Retry Policies](/docs/supervision/retry-policies-and-exhaustion) and [Activity.Defect](/docs/supervision/activity-defect).",
        ),
      ],
    },
    {
      id: "observers",
      heading: "Long-running observers",
      blocks: [
        paragraph(
          "Sometimes you want to listen to a WebSocket, file watcher, or streaming job until the state exits. Declare `success: Schema.Never` and list the events the handler can send back in `sends`.",
        ),
        code("watchBuild.ts", sources.watchBuild),
        paragraph(
          "Since `WatchBuild` can’t succeed, it doesn’t need a `WatchBuild.Done` listener. Inside the handler, `yield* send(Progress, { percent: 40 })` waits for the state machine's answer. Pass `{ discard: true }` as a third argument if you only want to wait for admission. Exiting the state interrupts the observer automatically.",
        ),
        paragraph(
          "`send` goes into the owning state machine. Every event in `sends` needs a listener somewhere or assembly fails with `ActivitySendNeedsListener`. If no listener is active when the event arrives, the send can return `Refused`. The handler’s `emit` goes outward and never triggers a local `on(...)` rule, even if the tag matches.",
        ),
      ],
    },
    {
      id: "simulation",
      heading: "Testing with the simulator",
      blocks: [
        paragraph(
          "You don’t need `toLayer` or fake network layers to test your state machine logic. `Simulator.make(OrderChart)` runs the same transition engine synchronously without executing any Activity handlers. You drive outcomes directly.",
        ),
        code("chargeSimulation.ts", sources.chargeSimulation),
        paragraph(
          "Every step returns a new immutable branch. You can fork from `charging` to test success, decline, cancellation, and stale replies without resetting anything.",
        ),
      ],
    },
    {
      id: "pitfalls",
      heading: "Things that trip people up",
      blocks: [
        contract,
        list([
          [
            "A guarded handler can leave an outcome uncovered.",
            "Even `.when(() => true)` can give you `WorkOutcomeNeedsHandler`. Add an unconditional rule or a match with `.orElse(...)`. Put it on the invoking state, an ancestor, or a parallel peer that’s guaranteed to be active.",
          ],
          [
            "A targetless `on(ChargeCard.Done)` clears the Activity.",
            "The state stays active with no work running. A self-transition also keeps a running Activity unless you call `.reenter()`.",
          ],
          [
            "Interrupting yourself is a defect.",
            "Calling `Effect.interrupt` while the owner is active raises `ActivityInterruptedWithoutCancellation` on the defect channel, bypassing modeled errors and retries.",
          ],
          [
            "`invoke` captures input once.",
            "`entry().update(...)` runs before a single Activity captures its input. A child state machine's `spawn` captures it before entry actions. Later updates don’t change what the running handler received, even on recovery.",
          ],
          [
            "Reusing an Activity takes a named occurrence.",
            'Mount the same occurrence twice and you’ll get `OccurrenceMountsAtMostOnce`. Use `const SecondCharge = ChargeCard.as("SecondCharge")`, invoke it with its input, and handle its own outcomes. Both use one `ChargeCard` binding. Two separate definitions with the same tag can give you `ConflictingDefinition`.',
          ],
          [
            "Inputless Activities take no producer.",
            "If you omit `input`, write `invoke(Ping)`. Passing a producer gives `InputlessMountCannotTakeProducer`. When the schema has defaults for every field, you can pass `() => ({})`.",
          ],
          [
            "When do you need a Resource?",
            "Ordinary Effect services work well for HTTP, SQL, and logging. Reach for a [Resource](/docs/resource-boundaries/overview) when a handle’s lifetime, a concurrency limit, or a staged write’s publication or erasure must agree with a committed decision across crashes.",
          ],
        ]),
      ],
    },
  ],
  exercises: [],
})

// Keep existing Playground links usable independently of the inline experiments.
export const activityExamples: readonly PlaygroundExample[] = [
  {
    id: "review-01",
    lessonId: activities.lesson.id,
    title: "Activities & invoke · Cancel before the reply arrives",
    summary:
      "Send SubmitOrder with an order ID and cents. Resolve ChargeCard with a receipt or reject it with a reason.",
    filename: "orderChart.ts",
    mode: "browser",
    sourceCode: sources.orderChart,
  },
  {
    id: "review-02",
    lessonId: activities.lesson.id,
    title: "Activities & invoke · Replace the charge while it runs",
    summary: "Send RetryCharge to replace the running charge. Resolve the new charge or send Cancel.",
    filename: "retryCharge.ts",
    mode: "browser",
    sourceCode: sources.retryCharge,
  },
]

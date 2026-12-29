import { Cause, Option, Result, Schema } from "effect"
import { activityDoneExplorable } from "../../demos/ActivityDoneExplorable.js"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as failed from "./charts/activityError01.js"
import * as explained from "./charts/activityError02.js"
import { sources } from "./sources.js"
import { start, type Run } from "./trials.js"

type Review = typeof failed | typeof explained
const unavailable = "risk service unavailable"
const limited = "provider rate limited"

function outcome(run: Run, model: Review) {
  const event = run.trace.at(-1)?.step?.plan.find((item) => item._tag === "Emit")?.event
  const failure = Schema.is(model.FailureObserved)(event) ? event : undefined
  const state = Option.getOrUndefined(run.snapshot.at(model.NeedsReview))
  return [
    readout("event.error._tag", failure?.error._tag ?? "None"),
    readout("event.error.reason", failure?.error.reason ?? "None"),
    readout("event.cause", failure?.cause.reasons.map((item) => item._tag).join(", ") ?? "None"),
    readout("NeedsReview.reason", !state ? "Absent" : "reason" in state ? state.reason : "None retained"),
  ]
}

function review(model: Review) {
  const chart = model.ReviewChart
  const begin = () => start(chart)
  const createRuntime = experiment(
    begin,
    (run) =>
      evidence(
        run,
        [
          action("approved-42", 'Resolve "approved-42"', "resolve"),
          action("unavailable", "Reject · " + unavailable, "reject"),
          action("limited", "Reject · " + limited, "reject"),
        ],
        [
          readout("Mounted activities", run.snapshot.activities.length),
          readout("ReviewOrder.input", JSON.stringify(run.trace[0]!.step!.snapshot.activities[0]!.input)),
          ...outcome(run, model),
        ],
        { resolve: "ReviewOrder.Done", reject: "ReviewOrder.Error" },
      ),
    (previous, id) => {
      const run = previous.snapshot.activities.length ? previous : begin()
      if (id !== "approved-42") {
        const error = model.ReviewUnavailable.make({ reason: id === "limited" ? limited : unavailable })
        return Result.getOrThrow(run.reject(model.ReviewOrder, Cause.fail(error)))
      }
      return Result.getOrThrow(run.resolve(model.ReviewOrder, { approvalCode: id }))
    },
  )
  return { chart, createRuntime }
}

export const activityDone = defineLesson({
  id: "side-effects/activity-done",
  title: "Activity.Done",
  pageLayout: "reference",
  examplePrefix: "activity-done",
  deck: "Deliver typed Activity results on Activity.Done, decide whether to clear in place, move on, or re-enter with a fresh occurrence ref, and keep completions separate from outbound emits.",
  summary:
    "How Activity.Done delivers decoded success payloads, why targetless on(Work.Done) clears a singular mount without restarting it, when Done coverage is mandatory vs. optional with success: Schema.Never, how occurrence refs fence stale completions, and how Done differs from .emit().",
  keywords: [
    "Activity.Done",
    "ReviewOrder",
    "event.value",
    "WorkOutcomeNeedsHandler",
    "Schema.Never",
    "targetless",
    "reenter",
    "occurrence",
    "Superseded",
    "Simulator.resolve",
    "NotArmed",
    "emit",
  ],
  symbols: [
    "Activity.make",
    "invoke",
    "ReviewOrder.Done",
    "event.value",
    ".reenter",
    "Schema.Never",
    ".emit",
    "simulator.resolve",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "TransitionPropsTargetMustBeEntered",
  ],
  beats: [],
  proseSections: [
    {
      id: "typed-done-contract",
      heading: "The typed Done contract",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When you declare an Activity with `Activity.make("ReviewOrder", { input, success })`, Motive creates a typed `ReviewOrder.Done` channel whose payload type comes directly from `success`. Inside `on(ReviewOrder.Done, ...)`, `event` has the shape `{ readonly value: Activity.Success<Spec> }`, decoded through `success` before any guard, producer, or action runs.',
        },
        {
          _tag: "Paragraph",
          text: 'If `success` contains plain Effect Schemas, `event.value` is the decoded value returned by the handler. If `success` includes a `Resource.Output` field, the provider stages and publishes that output first, and `ReviewOrder.Done` delivers the durable key in `event.value` only after publication confirms. Never add `ReviewOrder.Done` to `accepts`: callers cannot send it through `client.send`, and named aliases created with `ReviewOrder.as("Fallback")` share one handler implementation while keeping separate `Fallback.Done` channels and occurrence refs.',
        },
        activityDoneExplorable,
        {
          _tag: "Paragraph",
          text: "`event.value` is scoped to the transition step that handles `Done`. Copy any fields that later states or Queries need into state data through a destination producer or `.update(...)`. If a destination state declares no fields for `event.value`, that is a normal modeling choice whenever completion itself is the only fact subsequent states need.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "review.ts",
          expand: false,
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})

const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("order-42")),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted, ({ event }) => ({
      approvalCode: event.value.approvalCode,
    })),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted", {
  approvalCode: Schema.String,
}) {}

export const ReviewChart = Statechart.make(Review)`,
        },
      ],
    },
    {
      id: "clearing-vs-restarting",
      heading: "Targetless consume, transitioning out, and .reenter()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a singular Activity succeeds, Motive verifies the live occurrence identity and delivery order, releases any held Resource grants, clears the singular Activity from active work, and runs any enabled `always` rules before dispatching `ReviewOrder.Done` to the winning rule. (By contrast, a finished singular child state machine or a `.batch` / `.each` family member stays recorded as settled with its `Exit` until removal or owner exit.)",
        },
        {
          _tag: "Paragraph",
          text: "Clearing the singular mount before your rule runs is why a targetless `on(ReviewOrder.Done).update(...)` consumes the result without restarting the Activity. Because a targetless rule exits and enters nothing, `Checking` stays active with its local fields and sibling timers intact, `invoke(ReviewOrder, ...)` does not arm a replacement, and `snapshot.activities.length` drops to `0`.",
        },
        {
          _tag: "Paragraph",
          text: "Transitioning out (`on(ReviewOrder.Done, Accepted, ...)`) exits `Checking`, drops its local fields, stops any sibling work mounted on `Checking`, and enters `Accepted` with the fields projected from `event.value`.",
        },
        {
          _tag: "Paragraph",
          text: "To start a fresh pass immediately on completion (such as draining a parent queue), a bare self-target `on(ReviewOrder.Done, Checking)` is not enough: on an atomic state it still retains `Checking` without re-running `entry()` or `invoke`, and supplying an entry producer without `.reenter()` fails validation with `TransitionPropsTargetMustBeEntered`. Adding `.reenter()` (`on(ReviewOrder.Done, Checking).reenter()`) exits and re-enters `Checking`, runs `entry()` again, and arms a fresh `ReviewOrder` occurrence with a new `ref`.",
        },
      ],
    },
    {
      id: "mandatory-vs-optional",
      heading: "Mandatory Done coverage vs. success: Schema.Never",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every singular Activity with a reachable `success` schema (anything other than `Schema.Never`, including `Schema.Void`) requires an unguarded `Done` handler on a scope guaranteed to be active whenever the invoking state is active: on the invoking state itself, a guaranteed descendant, an ancestor, or a guaranteed parallel peer. Missing coverage fails both TypeScript and `Statechart.make` with `WorkOutcomeNeedsHandler`.",
        },
        {
          _tag: "Paragraph",
          text: "A guarded rule alone (even `.when(() => true)`) does not satisfy coverage because guards run at runtime. Close conditional branches with an unguarded fallback such as a bare `on(Work.Done)`, or use `match` closed with `.orElse(...)` or `.exhaustive()`. Graph checks also catch unreachable listeners: listening from a sibling state that can never be active while the Activity runs fails with `ListenerCannotBeActive`, and placing an ancestor listener behind nearer unconditional listeners that preempt every live leaf fails with `ListenerAlwaysPreempted` (an ancestor listener is still legal when another parallel branch can reach it).",
        },
        {
          _tag: "Paragraph",
          text: "Long-lived observers and stream subscriptions that run until state exit and report progress through `sends` or `emits` declare `success: Schema.Never`. Because an `Effect<never, E, R>` cannot succeed normally, `Done` is optional and normally omitted.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "monitor.ts",
          expand: false,
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const FeedTick = Schema.TaggedStruct("FeedTick", { seq: Schema.Int })
export const Stop = Schema.TaggedStruct("Stop", {})

export const WatchFeed = Activity.make("WatchFeed", {
  success: Schema.Never,
  sends: [FeedTick],
})

const rules = Rules.of<typeof Monitor>()

export class Monitor extends State.Compound<Monitor>()("Monitor") {
  static states = States.make(() => [Streaming, Stopped])
}
export class Streaming extends State.Atomic<Streaming>()("Streaming", {
  lastSeq: Schema.Int.pipe(
    Schema.withConstructorDefault(Effect.succeed(0)),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(WatchFeed),
    on(FeedTick).update(Streaming, ({ event }) => ({ lastSeq: event.seq })),
    on(Stop, Stopped),
  ])
}
export class Stopped extends State.Atomic<Stopped>()("Stopped") {}

export const MonitorChart = Statechart.make(Monitor, { accepts: [Stop] })`,
        },
        { _tag: "Paragraph", text: "Family mounts follow two related rules:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`.batch(name)`:",
              detail:
                "Individual `MemberDone` listeners are optional, while aggregate `Batch.Done` (delivering a record of member `Exit`s) is always required, even when `success: Schema.Never`, because an empty batch completes immediately on entry.",
            },
            {
              lead: "`.each(name)`:",
              detail:
                "`MemberDone` is optional and there is no aggregate `Done`; use `Settled` and `Empty` lifecycle channels to react to the roster.",
            },
          ],
        },
      ],
    },
    {
      id: "occurrence-identity",
      heading: "Occurrence identity and stale completions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every time `invoke` arms an Activity, Motive mints a unique occurrence `ref` tied to that mount and arming step. Retries keep the same `ref` and increment the attempt number, while exiting the owning state or re-entering it with `.reenter()` retires the running occurrence, records a stop intent, and arms any replacement at the new step with a distinct `ref`. If a slow worker from a retired occurrence reports back later, Motive rejects the late completion before any rule runs:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "If a newer running occurrence is mounted at the same site (for example after `.reenter()`), `simulator.resolve(Work, value, { ref: oldRef })` records `Stale` with reason `Superseded`. The live occurrence stays `Running` and `seq` does not change.",
            },
            {
              detail:
                "If no running occurrence is mounted at that site (after a targetless consume, transitioning out, or while a newer occurrence is already `Publishing`), replaying the old `ref` records `Stale` with reason `NotArmed`, again leaving `seq` and state unchanged.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Occurrence fencing ensures a superseded handler can never corrupt state machine data. For deduplicating outbound calls before interruption reaches an external service, pass Motive's stable `idempotencyKey` from the handler arguments (covered in [Activities & invoke](/docs/side-effects/activities-and-invoke)).",
        },
      ],
    },
    {
      id: "done-vs-emit",
      heading: "Activity.Done vs. .emit() and handler callbacks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Activity.Done` and `.emit()` move in opposite directions and carry different contracts. You never need to attach `.emit(...)` to `on(Work.Done)` just to observe or keep `event.value`: copy the fields you want into state data, and use `.emit(...)` only when an outside consumer or subscribing parent needs an asynchronous post-commit notification.",
        },
        {
          _tag: "Table",
          headers: [
            "Channel",
            "Direction",
            "Effect on owning state machine",
            "Listener requirement",
            "Ordering and fencing",
          ],
          rows: [
            [
              "`Work.Done`",
              "Inbound (Activity to state machine)",
              "Runs a committed step (`event.value`), clears singular mount, can transition, `.update()`, `.raise()`, or `.reenter()`",
              "Required for singular Activities unless `success: Schema.Never` (`WorkOutcomeNeedsHandler`)",
              "Checked against live `ref`, attempt, and delivery ordering (`Stale` or `Gap` on mismatch; nothing commits)",
            ],
            [
              "Transition `.emit(E)`",
              "Outbound (state machine to external bindings or parent)",
              "Schedules an outbound `Emit` on commit; never triggers a local transition even if the state machine listens for `E`",
              "Optional on `toLayer` (required only for `Port` emits)",
              "Delivered at-least-once to a bound consumer after commit with stable `idempotencyKey`",
            ],
            [
              "Handler `args.emit(E)`",
              "Outbound (running Activity to bindings or parent)",
              "Commits an outbound `Emit` in its own step without completing the Activity (enabled `always` rules still run if active)",
              "Optional on `toLayer` (required only for `Port` emits)",
              "Checked against live occurrence `ref`, attempt, and contiguous delivery ordinal",
            ],
            [
              "Handler `args.send(E)`",
              "Inbound (running Activity to state machine)",
              "Runs a normal state machine step without completing the Activity; a transition can still exit its owner",
              "Listener required somewhere in the state machine (`ActivitySendNeedsListener`)",
              "Ordered within the active delivery before completion",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For modeled failures and retry exhaustion, see [Activity.Error](/docs/side-effects/activity-error). For outbound notification bindings and redelivery deduplication, see [.emit](/docs/side-effects/emit). For testing Activity and child chart outcomes with virtual time and ref fencing, see [Activity & Child Outcomes](/docs/run-and-observe/activity-and-child-outcomes).",
        },
      ],
    },
  ],
  exercises: [],
})

export const activityError = defineLesson({
  id: "side-effects/activity-error",
  title: "Activity.Error",
  examplePrefix: "activity-error",
  deck: "Route modeled Activity failures on Activity.Error with typed event.error and the full Effect Cause.",
  summary:
    "Compare a successful review against two ReviewUnavailable failures and store the failure reason on NeedsReview.",
  keywords: ["ReviewOrder", "ReviewUnavailable", "NeedsReview", "failure", "reject", "retry"],
  symbols: ["ReviewOrder.Error", "ReviewOrder.Defect", "event.error", "event.cause", "Cause.fail"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      ...review(failed),
      source: sources.activityError01,
      focus: ["on(ReviewOrder.Error"],
      title: "Transition on modeled error without saving details",
      body: 'Try `Resolve "approved-42"`, then both `Reject` buttons. Each button runs a fresh review. Both modeled failures move the chart to `NeedsReview`, but `NeedsReview` stores no reason.',
    },
    {
      ...review(explained),
      source: sources.activityError02,
      focus: ["event.error.reason"],
      title: "Store event.error.reason on NeedsReview",
      body: "Click `Reject · provider rate limited` and `Reject · risk service unavailable`. The transition reads `event.error.reason` directly and writes it onto `NeedsReview`.",
    },
  ],
  proseSections: [
    {
      id: "failure",
      heading: "Modeled errors vs. retries and defects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Declaring `ReviewUnavailable` in the Activity's `error` schema types `event.error` on `ReviewOrder.Error`, while `event.cause` carries the full Effect `Cause`. The `FailureObserved` emit records both in the decision plan.",
        },
        {
          _tag: "Paragraph",
          text: "When an Activity has a retry policy, retryable failures run again until retries are exhausted, and only the final modeled failure reaches `Activity.Error`. Unexpected defects bypass `Activity.Error` and route to `Activity.Defect` or supervision.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Reject the review with the rate-limit error.",
      expected: '`NeedsReview.reason` and `event.error.reason` both equal `"provider rate limited"`.',
      check: (s) =>
        valueOf(s, "NeedsReview.reason") === limited && valueOf(s, "event.error.reason") === limited,
    },
  ],
})

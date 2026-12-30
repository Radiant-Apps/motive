import { breakIdentifier } from "../../components/Html.js"
import { outcomesLab, listenersLab } from "../../demos/ModeledErrorExplorables.js"
import { defineLesson } from "../authoring.js"

export const modeledErrorAndDefect = defineLesson({
  id: "supervision/modeled-error-and-defect",
  title: "Modeled Error and Defect",
  pageLayout: "reference",
  examplePrefix: "modeled-error-and-defect",
  deck: "Motive splits every failed Effect into three outcomes: expected failures go to Error, unexpected crashes and self-interrupts go to Defect, and leaving the mounting state cancels work silently.",
  summary:
    "Learn how Motive classifies Effect Causes across Cause.fail, Cause.die, mixed causes, and unexpected self-interruption, what fields arrive on Error vs. Defect events, how retries interact with each channel, and when a listener is required vs. optional.",
  keywords: [
    "ReviewUnavailable",
    "NeedsManualReview",
    "incident",
    "squash",
    "interrupt",
    "cancellation",
    "mixed cause",
    "retry",
    "parking",
  ],
  symbols: [
    "ReviewOrder.Error",
    "ReviewOrder.Defect",
    "Cause.fail",
    "Cause.die",
    "Cause.hasDies",
    "Cause.squash",
    "State.defect",
    "Statechart.make",
    "StatechartEngine.layerMemory",
    "Runtime.CurrentAttempt",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "StateCompletionNeedsHandler",
    "DefectScopeNeedsProducer",
    "DuplicateDefectListener",
    "ActivityInterruptedWithoutCancellation",
    "ChildInterruptedWithoutCancellation",
    "UndeclaredActivityFailure",
    "InstanceParked",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "classification",
      heading: "How Motive classifies an Effect Cause",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When you write an Activity handler in Motive, you return an `Effect.Effect<A, E, R>`. When that Effect does not succeed, Motive does not inspect error message strings or try to guess whether a failure was "serious". It looks straight at the Effect `Cause` and splits non-success outcomes into three buckets:',
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Expected domain failure (`Error`).",
              detail:
                "The `Cause` has at least one `Fail` reason and zero `Die` reasons. This covers a plain `Effect.fail(...)`, a multi-reason `Fail` cause, and even a `Fail` paired with an `Interrupt` reason. If you attached a `Retry` policy to the mount, Motive runs that policy first. Only once retries stop or exhaust does Motive dispatch `Activity.Error` (or `Child.Error` / `Family.MemberError`).",
            },
            {
              lead: "Unexpected crash (`Defect`).",
              detail:
                "Either the `Cause` contains at least one `Die` reason anywhere (whether pure `Cause.die` or a mixed `Fail` + `Die` in any order), or the fiber terminated with an interrupt-only `Cause` while its mounting state was still active. Both paths bypass `Retry` completely and route to `Activity.Defect` (or `Child.Defect` / `Family.MemberDefect` / `State.defect(scope)`).",
            },
            {
              lead: "Owner-driven cancellation (silent).",
              detail:
                "Your state machine transitions out of the mounting state (or removes a key from an `.each` family) while the Activity is running or waiting to retry. Motive interrupts the fiber, drops any in-flight outcome, and fires nothing at all: no `Done`, no `Error`, and no `Defect`.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: 'That third bucket is worth keeping sharply separate from the second. Exiting the state is the machine saying "I no longer want this work." A handler calling `Effect.interrupt` on itself while the state is still waiting for an answer is a bug in the handler, not a cancellation. Motive turns an unexpected interrupt-only exit into a synthetic `Die` tagged `ActivityInterruptedWithoutCancellation` (or `ChildInterruptedWithoutCancellation` when a spawned child terminates as `Interrupted` without its parent cancelling it) and routes it to `Defect`.',
        },
        {
          _tag: "Paragraph",
          text: "One subtlety catches almost everyone who reads Effect code quickly: Motive classifies the **entire `Cause` before squashing it**. The exact runtime rule is `hasFail && !Cause.hasDies(cause)`. If a fiber fails with a typed domain error and also dies during cleanup (or dies first and carries a `Fail` second), `Cause.hasDies(cause)` is `true`. That outcome always bypasses retry and always lands on `Defect`, never on `Error`.",
        },
      ],
    },
    {
      id: "bound-handlers",
      heading: "Connecting Effect.fail, Effect.die, mixed Causes, and cancellation",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Here is a single risk-screening Activity on an order state machine, with a retry policy attached and handlers bound through `Statechart.toLayer`. Notice that `ReviewUnavailable` is the only error declared on `ReviewOrder`, so `Statechart.make` knows what belongs on `ReviewOrder.Error`.",
        },
        outcomesLab,
        {
          _tag: "Code",
          filename: "orderReview.ts",
          language: "ts",
          expand: false,
          code: `import { Activity, Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export class ReviewUnavailable extends Schema.TaggedError<
  ReviewUnavailable,
  { readonly brand: unique symbol }
>()("ReviewUnavailable", {
  code: Schema.Literals(["TIMEOUT", "UPSTREAM_503"]),
  message: Schema.String,
}) {}

export const CancelReview = Schema.TaggedStruct("CancelReview", {})

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  success: Schema.Struct({ approved: Schema.Boolean }),
  error: ReviewUnavailable,
})

export const ReviewBackoff = Retry.make("ReviewBackoff", { version: "1" })

const rules = Rules.of<typeof OrderReview>()

export class OrderReview extends State.Compound<OrderReview>()("OrderReview", {
  orderId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Checking, Approved, NeedsManualReview, Halted, Cancelled])
}

export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ReviewOrder,
      Query.gen(function* () {
        return { orderId: (yield* OrderReview).orderId }
      }),
    ).retry(ReviewBackoff),
    on(ReviewOrder.Done, Approved, ({ event }) => ({ approved: event.value.approved })),
    on(ReviewOrder.Error, NeedsManualReview, ({ event }) => ({
      error: event.error,
      cause: event.cause,
    })),
    on(ReviewOrder.Defect, Halted, ({ event }) => ({
      incident: event.incident,
      defect: event.defect,
    })),
    on(CancelReview, Cancelled),
  ])
}

export class Approved extends State.Done<Approved>()(
  "Approved",
  Schema.Struct({ approved: Schema.Boolean }),
) {}

export class NeedsManualReview extends State.Atomic<NeedsManualReview>()("NeedsManualReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}

export class Halted extends State.Atomic<Halted>()("Halted", {
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
  defect: Schema.Defect(),
}) {}

export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const OrderReviewChart = Statechart.make(OrderReview, {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  accepts: [CancelReview],
  init: ({ input }) => [new OrderReview(input)],
})`,
        },
        {
          _tag: "Paragraph",
          text: 'Now look at how five different Effect implementations of `ReviewOrder` behave against that exact same state machine and `ReviewBackoff` policy (`{ times: 2, schedule: Schedule.spaced("100 millis") }`):',
        },
        {
          _tag: "Code",
          filename: "reviewHandlers.ts",
          language: "ts",
          expand: false,
          code: `import { Cause, Effect } from "effect"
import { ReviewOrder, ReviewUnavailable } from "./orderReview.js"

// 1. Expected domain failure: runs attempts 1, 2, 3, then fires ReviewOrder.Error -> NeedsManualReview.
const expectedFailure = ReviewOrder.of(({ input }) =>
  Effect.fail(
    new ReviewUnavailable({
      code: "UPSTREAM_503",
      message: \`Risk service unavailable for \${input.orderId}\`,
    }),
  ),
)

// 2. Unexpected defect (even with the exact same message text): skips retries on attempt 1,
//    fires ReviewOrder.Defect -> Halted.
const unexpectedDie = ReviewOrder.of(({ input }) =>
  Effect.die(new Error(\`Risk service unavailable for \${input.orderId}\`)),
)

// 3. Mixed Fail + Die (in either order): Cause.hasDies is true, so it skips retries on attempt 1
//    and fires ReviewOrder.Defect -> Halted.
const mixedFailureAndDie = ReviewOrder.of(({ input }) =>
  Effect.failCause(
    Cause.fromReasons([
      Cause.makeFailReason(
        new ReviewUnavailable({
          code: "TIMEOUT",
          message: \`Timed out screening \${input.orderId}\`,
        }),
      ),
      Cause.makeDieReason(new TypeError("Failed to close HTTP response body")),
    ]),
  ),
)

// 4. Unexpected self-interruption while Checking is still active: skips retries, wraps the interrupt
//    in Cause.die({ _tag: "ActivityInterruptedWithoutCancellation", ... }), fires ReviewOrder.Defect.
const selfInterrupt = ReviewOrder.of(() => Effect.interrupt)

// 5. Owner-driven cancellation: if the handler is suspended (e.g. Effect.never or awaiting HTTP)
//    and the caller sends CancelReview, Checking exits to Cancelled, the fiber is interrupted,
//    and neither ReviewOrder.Error nor ReviewOrder.Defect fires.
const suspended = ReviewOrder.of(() => Effect.never)`,
        },
        {
          _tag: "Paragraph",
          text: 'You bind whichever implementation you need (alongside the retry schedule) at registration time with `OrderReviewChart.toLayer({ activities: { ReviewOrder: ... }, retries: { ReviewBackoff: () => ({ times: 2, schedule: Schedule.spaced("100 millis") }) } })`. The chart itself stays pure declarative topology; the Effect `Cause` produced by the bound handler decides the channel at runtime.',
        },
        {
          _tag: "Paragraph",
          text: 'One more boundary case to know: if an Activity omits `error` (or sets `error: Schema.Never`) and somehow still produces a `Fail` at runtime through an unsafe cast, Motive refuses to treat it as a modeled error. The runtime converts it into `Cause.die({ _tag: "UndeclaredActivityFailure" })` and routes it to `Defect`.',
        },
      ],
    },
    {
      id: "payload",
      heading: "Fields on Error vs. Defect events",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `Error` is for domain recovery and `Defect` is for operational supervision, they carry different event shapes:",
        },
        {
          _tag: "Table",
          renderCode: (h, code) => h.code.class("ms-inline-code").children(breakIdentifier(h, code, true)),
          headers: [
            "Event",
            "Primary payload",
            "Cause and incident metadata",
            "Family variant (`.batch` / `.each`)",
          ],
          rows: [
            [
              "`Work.Error`",
              "`event.error`: the first modeled `Fail` value in `cause.reasons`, decoded against the declared error schema",
              "`event.cause`: the full `Cause.Cause<Failure>` with all reasons preserved",
              "`Family.MemberError` adds `event.key: string`",
            ],
            [
              "`Work.Defect` / `State.defect(scope)`",
              "`event.defect`: `Cause.squash(cause)`",
              "`event.incident`: an `Incident.Record` carrying `incidentId`, `origin`, `target`, `ancestry`, `occurredAt`, `seq`, `messageId`, `stimulus`, `provenance`, and the full `cause`",
              "`Family.MemberDefect` adds `event.key: string`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two details here save real debugging time:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Do not assume `event.defect` is always the `Die` reason.",
              detail:
                "Effect's `Cause.squash` picks the first `Fail` reason ahead of any `Die` reason, regardless of order. On a mixed cause like `[Fail(ReviewUnavailable), Die(TypeError)]` or `[Die(TypeError), Fail(ReviewUnavailable)]`, Motive routes to `Defect` because `Cause.hasDies(cause)` is `true`, yet `event.defect` holds `ReviewUnavailable`. When you need the actual `Die` reason (or all reasons in order), read `event.incident.cause.reasons`.",
            },
            {
              lead: "Use `Schema.Defect()` when storing defects or mixed causes in durable state.",
              detail:
                "Durable engines serialize state as JSON. Putting a JavaScript `Error` instance into a `Schema.Unknown` field fails checkpoint encoding and parks the machine. Declare defect fields with `Schema.Defect()` and mixed causes with `Schema.Cause(Schema.Defect(), Schema.Defect())`. Keep in mind that `Schema.Defect()` normalizes error-shaped objects into `Error` instances on decode, so if you also need a structured custom field or tag from a modeled failure, keep that on a typed field on your `Error` path rather than trying to recover it through `Schema.Defect()`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you need to forward an incoming `Cause` upward to a parent without collapsing multiple reasons into a single `State.Error` value, use `.escalate()` on an `Error`, `Defect`, `MemberError`, `MemberDefect`, or `State.error(S)` rule. For the full escalation walk across parent and child machines, see [Child.Defect](/docs/supervision/child-defect) and [Causes and Defect Channels](/docs/supervision/causes-and-defect-channels).",
        },
      ],
    },
    {
      id: "listeners",
      heading: "When is a listener required vs. optional?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The rule of thumb is simple: **modeled failures must be handled; unexpected defects are always optional.**",
        },
        {
          _tag: "Paragraph",
          text: 'At `Statechart.make`, Motive checks every reachable configuration where a required outcome can arrive. If any configuration lacks an unconditional ("total") listener on the mounting state, an ancestor, or a guaranteed parallel peer, assembly fails immediately with `WorkOutcomeNeedsHandler` (or `StateCompletionNeedsHandler` for a nested `State.error(S)`). A guarded `.when(...)` alone is never enough; close conditional branches with `.orElse(...)` or an exhaustive `match`.',
        },
        {
          _tag: "Table",
          renderCode: (h, code) => h.code.class("ms-inline-code").children(breakIdentifier(h, code, true)),
          headers: ["Source", "`Error` / `MemberError`", "`Defect` / `MemberDefect`", "Why"],
          rows: [
            [
              "Single `Activity` (`invoke(A)`)",
              "**Required** if `error` is not `Schema.Never`, or if `A` uses any `Resource`",
              "**Optional**",
              "Using `Resource.Input` adds `Resource.Unavailable(R)` and `Resource.Output` adds `Resource.PublicationRefused(R)` to `Activity.Failure`, even if `error` is omitted.",
            ],
            [
              "Single `Child` (`spawn(C)`)",
              "**Required** if the child contract's `error` is not `Schema.Never`",
              "**Optional**",
              "Covers both root `State.Error` outcomes and modeled escalations crossing the child contract.",
            ],
            [
              "Open family (`.each(name)`)",
              "**`MemberError` required** under the same failure condition as a single mount",
              "**`MemberDefect` optional**",
              "Open families have no aggregate `Done` barrier, so each member's modeled failure needs a disposition.",
            ],
            [
              "Fixed batch (`.batch(name)`)",
              "**`MemberError` optional** (`Batch.Done` is required)",
              "**`MemberDefect` optional**",
              "Modeled failures settle as `Exit.Failure` entries inside `Batch.Done`. An unhandled member defect cuts the batch wait short.",
            ],
            [
              "`Timer` (`arm(T)`)",
              "None",
              "None",
              "Timers only expose `Done` (required for single timers, optional `MemberDone` for `.each`).",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Why are `Defect` listeners optional? Because Motive has a deterministic supervision fallback when nobody catches a defect:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Exact listener first, then `State.defect(scope)`.",
              detail:
                "If you do want to supervise crashes in the state machine, Motive checks exact listeners (`on(ReviewOrder.Defect, ...)` or `on(Child.Defect, ...)`) walking up from active leaves before falling back to a scope listener (`on(State.defect(scope), ...)`). A `State.defect(scope)` listener catches defects from any `Activity` or `Child` mounted inside `scope`; `scope` must be at or below the listening state and contain at least one Activity or Child (otherwise assembly fails with `DefectScopeNeedsProducer`), and you can only declare one defect rule per trigger on a given state (otherwise `DuplicateDefectListener`; combine conditions inside one `match`).",
            },
            {
              lead: "Unhandled defect in a child state machine:",
              detail:
                "The child runs its exit actions inside out, cancels sibling work it owns, and commits a terminal `Escalated` snapshot with the `cause`. Its parent then receives `Child.Defect` (or `Family.MemberDefect`) and gets the next chance to supervise it.",
            },
            {
              lead: "Unhandled defect in a root state machine:",
              detail:
                "A root has no parent to escalate to. On the Memory and Cluster engines, the engine intercepts the unhandled die-bearing escalation instead of committing a terminal snapshot: the root stays at its last committed `Running` snapshot, running root Activities are interrupted, and the instance is **parked** with an incident record. Ordinary commands and snapshot reads fail with `InstanceParked` until an operator inspects and redrives or interrupts it through `StatechartOps`. (In the pure `Simulator`, which has no engine parking layer, an unhandled root defect commits terminal `Escalated` directly on the simulated snapshot.)",
            },
          ],
        },
        listenersLab,
        {
          _tag: "Paragraph",
          text: "From here, [Activity.Defect](/docs/supervision/activity-defect) walks through handling defects in place vs. bubbling to an ancestor and contrasts handler defects with transition producer throws, [Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion) covers durable retry journals and deadlines, and [Required Outcomes and Optional Supervision](/docs/supervision/required-and-optional-defect-dispositions) is the full coverage and diagnostics reference.",
        },
      ],
    },
  ],
})

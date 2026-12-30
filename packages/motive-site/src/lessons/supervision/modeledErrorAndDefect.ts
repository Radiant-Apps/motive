import { breakIdentifier } from "../../components/Html.js"
import { outcomesLab, listenersLab } from "../../demos/ModeledErrorExplorables.js"
import { defineLesson } from "../authoring.js"

export const modeledErrorAndDefect = defineLesson({
  id: "supervision/modeled-error-and-defect",
  title: "Modeled Error and Defect",
  pageLayout: "reference",
  examplePrefix: "modeled-error-and-defect",
  deck: "A risk service can return the same message through `Effect.fail` and `Effect.die`. The review policy retries the modeled failure and sends the defect straight to a supervisor.",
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
    "ActivityHandlerDefect",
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
          text: "An Activity handler returns an `Effect.Effect<A, E, R>`. If it stops without a result, Motive checks whether the owner still wants the work and what the `Cause` contains.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Modeled failure (`Error`).",
              detail:
                "The `Cause` contains at least one declared `Fail` and no `Die`. Other failures or an `Interrupt` can accompany it. If the mount has a retry policy, Motive tries it before dispatching `Error`.",
            },
            {
              lead: "Unexpected failure (`Defect`).",
              detail:
                "Any `Die` bypasses retry, even alongside a retryable `Fail`. An interrupt-only exit also goes to `Defect` if the Activity stops while its owner is still waiting.",
            },
            {
              lead: "Owner cancellation.",
              detail:
                "Leaving the mounting state or removing an `.each` key stops the Activity or its retry wait. Motive discards any late result. No `Done`, `Error` or `Defect` fires.",
            },
          ],
          ordered: true,
        },
      ],
    },
    {
      id: "bound-handlers",
      heading: "Binding the review handler",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Checking` invokes `ReviewOrder`, which declares one error, `ReviewUnavailable`. The policy allows two retries, 20 ms apart. Switch handlers to see which rule runs next.",
        },
        {
          _tag: "Code",
          filename: "orderReview.ts",
          language: "ts",
          expand: false,
          foldLabel: "Full chart and rules",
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
          _tag: "Code",
          filename: "reviewHandlers.ts",
          language: "ts",
          expand: true,
          code: `import { Cause, Effect, Schedule } from "effect"
import { OrderReviewChart, ReviewOrder, ReviewUnavailable } from "./orderReview.js"

const message = "Risk service unavailable"
export const expectedFailure = ReviewOrder.of(() =>
  Effect.fail(new ReviewUnavailable({ code: "UPSTREAM_503", message })),
)
export const unexpectedDie = ReviewOrder.of(() => Effect.die(new Error(message)))

export const mixedFailureAndDie = ReviewOrder.of(({ input }) => {
  const timeout = new ReviewUnavailable({
    code: "TIMEOUT",
    message: "Timed out screening " + input.orderId,
  })
  const cleanup = new TypeError("Failed to close HTTP response body")
  return Effect.failCause(
    Cause.fromReasons([
      Cause.makeFailReason(timeout),
      Cause.makeDieReason(cleanup),
    ]),
  )
})

export const selfInterrupt = ReviewOrder.of(() => Effect.interrupt)
export const suspended = ReviewOrder.of(() => Effect.never)

export const retries = {
  ReviewBackoff: () => ({ times: 2, schedule: Schedule.spaced("20 millis") }),
}
export const live = OrderReviewChart.toLayer({
  activities: { ReviewOrder: expectedFailure },
  retries,
})`,
        },
        outcomesLab,
        {
          _tag: "Paragraph",
          text: "Compare `Effect.interrupt` with `Effect.never` followed by `CancelReview()`. The first stops while `Checking` still expects an answer. Motive wraps the interruption in a `Die` tagged `ActivityInterruptedWithoutCancellation`. A child that unexpectedly ends as `Interrupted` gets `ChildInterruptedWithoutCancellation`. Cancelling the suspended review exits `Checking`, so the timeline ends with the command itself.",
        },
        {
          _tag: "Paragraph",
          text: "Reverse the reasons in the mixed case. Motive classifies the **entire Cause before squashing it**. In either order, `Cause.hasDies(cause)` is true, so the review goes straight to `Halted` even though `event.defect` shows `ReviewUnavailable`.",
        },
        {
          _tag: "Paragraph",
          text: 'If an Activity omits `error` and its handler still returns a `Fail` at runtime, Motive produces `Cause.die({ _tag: "UndeclaredActivityFailure" })`. Declaring `error: Schema.Never` instead makes the value fail schema validation, producing `ActivityHandlerDefect`. Both reach `Defect`.',
        },
      ],
    },
    {
      id: "payload",
      heading: "Fields on Error vs. Defect events",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An `Error` listener gets the modeled failure directly. A `Defect` listener gets a representative value and the incident that explains it.",
        },
        {
          _tag: "Table",
          renderCode: (h, code) =>
            h.code.class("ms-inline-code").children(breakIdentifier(h, code, code.includes("."))),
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
          _tag: "List",
          items: [
            {
              lead: "Do not assume `event.defect` is always the `Die` reason.",
              detail:
                "Effect's `Cause.squash` picks the first `Fail` ahead of any `Die`, even when the `Die` comes first. Read `event.incident.cause.reasons` to find the cleanup error or inspect all reasons in order.",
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
          text: "Use `.escalate()` on any failure or defect rule to forward the full `Cause` to a parent. For the full escalation walk across parent and child machines, see [Child.Defect](/docs/supervision/child-defect) and [Causes and Defect Channels](/docs/supervision/causes-and-defect-channels).",
        },
      ],
    },
    {
      id: "listeners",
      heading: "When is a listener required vs. optional?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every possible modeled failure needs a disposition. A fixed batch can collect failures in `Batch.Done`. Defect listeners are optional.",
        },
        {
          _tag: "Paragraph",
          text: "At `Statechart.make`, Motive checks that a total listener covers every configuration where a required outcome can arrive. It can sit on the mounting state, an ancestor, a guaranteed active descendant or a guaranteed parallel peer. A guard alone leaves a gap. Close it with `.orElse(...)` or an exhaustive `match`. Missing coverage raises `WorkOutcomeNeedsHandler` or, for nested state completion, `StateCompletionNeedsHandler`.",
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
          _tag: "List",
          items: [
            {
              lead: "Listener order.",
              detail:
                "Motive walks up from each active leaf. At each state it tries an exact listener such as `on(ReviewOrder.Defect, ...)`, then matching `State.defect(scope)` listeners, before moving to the parent. A nearer scope listener can therefore beat an ancestor’s exact listener. The scope covers Activities and children mounted in its subtree. See [Required Outcomes and Optional Supervision](/docs/supervision/required-and-optional-defect-dispositions) for the assembly checks.",
            },
            {
              lead: "Unhandled defect in a child.",
              detail:
                "The child runs its exit actions inside out, cancels sibling work it owns, and commits a terminal `Escalated` snapshot with the `cause`. Its parent then receives `Child.Defect` (or `Family.MemberDefect`) and gets the next chance to supervise it.",
            },
            {
              lead: "Unhandled defect at the root.",
              detail:
                "Memory and Cluster park the root at its last committed `Running` snapshot and interrupt its Activities. Commands and snapshot reads fail with `InstanceParked` until an operator redrives or interrupts the instance through `StatechartOps`. The `Simulator` has no parking layer and commits `Escalated` directly.",
            },
          ],
        },
        listenersLab,
        {
          _tag: "Paragraph",
          text: "See [Activity.Defect](/docs/supervision/activity-defect) for the difference between handler defects and throws in transition producers. [Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion) covers retry journals and deadlines.",
        },
      ],
    },
  ],
})

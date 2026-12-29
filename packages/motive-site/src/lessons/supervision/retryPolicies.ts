import { explorables } from "../../demos/RetryPoliciesExplorables.js"
import { defineLesson } from "../authoring.js"

const paymentBinding = `import {
  Activity, Retry, Rules, Runtime, State, Statechart,
} from "@radiantops/motive"
import { Effect, Schedule, Schema } from "effect"

const ChargeError = Schema.Union([
  Schema.TaggedStruct("RateLimited", { retryAfterMs: Schema.Int }),
  Schema.TaggedStruct("GatewayTimeout", { detail: Schema.String }),
  Schema.TaggedStruct("CardDeclined", { code: Schema.String }),
])
const ChargeCard = Activity.make("ChargeCard", {
  success: Schema.String,
  error: ChargeError,
})
const ChargeBackoff = Retry.make("ChargeBackoff", {
  input: Schema.Struct({ maxRetries: Schema.Int }),
  version: "1",
})

const rules = Rules.of<typeof Charging>()
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(ChargeBackoff, () => ({ maxRetries: 2 })),
    on(ChargeCard.Done),
    on(ChargeCard.Error),
    on(ChargeCard.Defect),
  ])
}
const PaymentChart = Statechart.make(Charging)

declare function chargeGateway(args: {
  idempotencyKey: string
  attempt: number
}): Effect.Effect<string, typeof ChargeError.Type>`

export const retryPolicies = defineLesson({
  id: "supervision/retry-policies-and-exhaustion",
  title: "Retry Policies and Exhaustion",
  pageLayout: "hub",
  examplePrefix: "retry-policies",
  deck: "Attach durable retry policies with Retry.make and .retry() so attempts, backoff deadlines, and idempotency keys live in the committed checkpoint instead of an ephemeral fiber.",
  summary:
    "Attach Retry.make policies to invoke() and spawn() with Effect Schedules or retry options, keep committed deadlines intact across crashes, see why Die defects bypass retry, compare idempotencyKey with includeAttempt: true, separate parent child budgets from fresh child attempts, and cancel pending waits on state exit.",
  keywords: [
    "Retry.make",
    ".retry",
    "Schedule",
    "RetryJournal",
    "idempotencyKey",
    "includeAttempt",
    "CurrentAttempt",
    "exhaustion",
    "Die",
    "spawn",
    "backoff",
    "deadline",
  ],
  symbols: [
    "Retry.make",
    ".retry",
    "Runtime.CurrentAttempt",
    "ChargeCard.of",
    "Schedule.exponential",
    "Cause.die",
    "ChargeCard.Error",
    "ChargeCard.Defect",
    "Fulfillment.Error",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "MountNeedsInput",
    "InputlessMountCannotTakeProducer",
    "RetryReconstructionDiverged",
    "RetryNeedsName",
    "RetryNeedsVersion",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "why-mount-retries",
      heading: "Why retries belong on the mount, not inside the handler",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you already know Effect, your first instinct when a payment call flakes out is to wrap it in `Effect.retry` with an exponential `Schedule` right inside the Activity handler and call it a day.",
        },
        {
          _tag: "Paragraph",
          text: "That works until the process restarts 18 seconds into a 30-second backoff. An in-memory `Effect.retry` loop lives inside the fiber. When the runner dies, the attempt count, the sleep timer, and the error history vanish with it. The next runner wakes up, sees an unfinished Activity, and starts back at attempt\u00a01 with a brand new budget. Worse, nobody inspecting the instance can tell whether the charge is actively talking to Stripe or sitting in a backoff sleep before attempt\u00a04.",
        },
        {
          _tag: "Paragraph",
          text: "Motive moves retry state onto the Activity or child mount itself. You declare a named policy with `Retry.make`, attach it with `.retry(Policy)` on `invoke(...)` or `spawn(...)`, and bind an Effect `Schedule` (or `Effect.retry` options) at registration time. Every retry decision commits to the checkpoint before the wait begins: the attempt number, the failure history, and the exact UTC deadline for the next attempt.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "payment.ts",
          expand: true,
          code: `import {
  Activity,
  Retry,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const RateLimited = Schema.TaggedStruct("RateLimited", {
  retryAfterMs: Schema.Int,
})
export const GatewayTimeout = Schema.TaggedStruct("GatewayTimeout", {
  detail: Schema.String,
})
export const CardDeclined = Schema.TaggedStruct("CardDeclined", {
  code: Schema.String,
})
export const ChargeError = Schema.Union([
  RateLimited,
  GatewayTimeout,
  CardDeclined,
])

export const CancelOrder = Schema.TaggedStruct("CancelOrder", {})
export const RetryOrder = Schema.TaggedStruct("RetryOrder", {})

export const ChargeCard = Activity.make("ChargeCard", {
  success: Schema.String,
  error: ChargeError,
})

export const ChargeBackoff = Retry.make("ChargeBackoff", {
  input: Schema.Struct({ maxRetries: Schema.Int }),
  version: "1",
})

const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [
    Charging,
    Paid,
    Declined,
    Halted,
    Cancelled,
  ])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(ChargeBackoff, () => ({ maxRetries: 2 })),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({
      lastFailure: event.error,
    })),
    on(ChargeCard.Defect, Halted),
    on(CancelOrder, Cancelled),
  ])
}

export class Paid extends State.Atomic<Paid>()("Paid", {
  receipt: Schema.String,
}) {}
export class Declined extends State.Atomic<Declined>()("Declined", {
  lastFailure: ChargeError,
}) {
  static rules = rules(this, ({ on }) => [on(RetryOrder, Charging)])
}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const PaymentChart = Statechart.make(Payment, {
  input: Schema.Struct({ orderId: Schema.String }),
  accepts: [CancelOrder, RetryOrder],
  init: ({ input }) => [new Payment(input)],
})`,
        },
        { _tag: "Paragraph", text: "A few details worth noticing right away in the declaration:" },
        {
          _tag: "List",
          items: [
            {
              lead: "TypeScript gates `.retry()` on modeled failures.",
              detail:
                "If an Activity or child chart has no possible modeled failure (`Schema.Never` and no Resource claims), `.retry()` does not even appear on the builder. Resource acquisition and preparation errors count as modeled failures here, so an Activity with `error: Schema.Never` that acquires a `Resource.Input` is still retryable.",
            },
            {
              lead: "Retry input is captured once at arming.",
              detail:
                "If `Retry.make` declares an `input` schema with required fields, you must pass a producer (`MountNeedsInput` if omitted; `InputlessMountCannotTakeProducer` if you pass one to an inputless policy). Motive evaluates that producer when the state enters and stores the decoded value on the member, so later parent updates cannot shift the budget mid-flight. For `.batch()` and `.each()` families, the producer also receives `member.key` and `member.input`, and each key tracks its own independent retry schedule.",
            },
          ],
        },
      ],
    },
    {
      id: "binding-policies",
      heading: "Binding Schedules, retry options, and counting attempts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Just like Activities and Timers, a `Retry.make` declaration is pure metadata in the chart. You bind its behavior in `PaymentChart.toLayer({ ... })` (or `PaymentChart.registration({ ... })`), keyed by the policy name.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "bindings.ts",
          expand: true,
          code: `${paymentBinding}

export const PaymentLive = PaymentChart.toLayer({
  activities: {
    ChargeCard: ChargeCard.of(({ idempotencyKey }) =>
      Effect.gen(function* () {
        const attempt = yield* Runtime.CurrentAttempt
        return yield* chargeGateway({ idempotencyKey, attempt })
      }),
    ),
  },
  retries: {
    ChargeBackoff: ({ input, error, address }) => ({
      times: input.maxRetries,
      schedule: Schedule.exponential("1 second"),
      while: (failure) => failure._tag !== "CardDeclined",
    }),
  },
})`,
        },
        {
          _tag: "Paragraph",
          text: "The retry binding receives `{ error, input, subject, address, meta, provenance }`:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "",
              detail: "`error` is the **first** modeled failure that triggered the policy for this arming.",
            },
            {
              lead: "",
              detail:
                "`input` is the decoded retry input captured when the mount armed (`undefined` if inputless).",
            },
            {
              lead: "",
              detail:
                "The handler can return a plain Effect `Schedule`, a retry options object `{ times?, schedule?, while?, until? }`, or a non-failing `Effect` producing either one (handy when backoff settings come from a config service). `while` and `until` can themselves return booleans or non-failing Effects.",
            },
          ],
        },
        { _tag: "Paragraph", text: "Two counting rules that save you off-by-one bugs:" },
        {
          _tag: "List",
          items: [
            {
              lead: "`times: 2` (or `Schedule.recurs(2)`) means 2 retries, which is 3 total attempts.",
              detail:
                "Attempt\u00a01 runs on entry. If it fails, Motive schedules attempt\u00a02. If attempt\u00a02 fails, Motive schedules attempt\u00a03. If attempt\u00a03 fails, the budget is spent. Setting `times: 0` runs attempt\u00a01 only.",
            },
            {
              lead: "`times` without `schedule` retries immediately (0 ms delay).",
              detail:
                "When you pass both `times` and `schedule`, `times` caps the total retries while `schedule` supplies each delay (and can also stop early if the schedule itself finishes first).",
            },
          ],
          ordered: true,
        },
      ],
    },
    {
      id: "durable-journal-and-crashes",
      heading: "Committed deadlines, crash survival, and reconstruction",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When attempt\u00a01 fails with `RateLimited`, Motive does not just sleep in memory. It evaluates the policy once at the current clock time `at`, computes `deadline = at + delay`, and commits a `WaitRetry` step before the wait starts.",
        },
        {
          _tag: "Paragraph",
          text: 'That committed step flips the mounted Activity from `status: "Running"` to `status: "Retrying"` and writes a `RetryJournal` onto the member in the snapshot:',
        },
        {
          _tag: "List",
          items: [
            { lead: "", detail: '`policy` and `version` (defaults to `"1"`)' },
            { lead: "", detail: "`firstFailure` (the decoded error from attempt\u00a01)" },
            {
              lead: "",
              detail:
                "`evaluations`: the append-only list of `{ at, error }` pairs that produced each committed wait",
            },
            { lead: "", detail: "`deadline`: the exact UTC timestamp when the next attempt is due" },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because that deadline is committed, **a runner crash while waiting never moves the deadline**. Even if you crash the process and roll out a new build that changes the backoff from `1 second` to `4 seconds`, the already-committed retry remains due at `t = 1.0s`.",
        },
        {
          _tag: "Paragraph",
          text: "When attempt\u00a02 runs on the fresh runner and fails again, the new process has an empty in-memory schedule cache. Motive calls your retry binding again with the persisted `firstFailure`, builds a fresh `Schedule` stepper, and replays every recorded `{ at, error }` in `journal.evaluations` to land on the exact schedule state before asking for attempt\u00a03's delay.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Changing a retry policy across deploys",
          text: 'Because recovery replays `journal.evaluations` against your current policy binding, deploying a stricter policy that stops *earlier* than the already-committed journal (for example shrinking `times` from `3` to `1` while an instance is already on retry 2) fails reconstruction with `RetryReconstructionDiverged`. When making a breaking policy change, bump `version` in `Retry.make("ChargeBackoff", { version: "2" })` and migrate active retries explicitly. Also note that if the Activity held any `Resource.Input` grants, committing `WaitRetry` releases those grants as `Failed`, and firing the retry mints fresh grants for the next attempt.',
        },
        explorables.paymentRetry,
      ],
    },
    {
      id: "exhaustion-and-defects",
      heading: "Exhaustion, defects, and idempotency keys",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Three rules in Motive's retry contract are deliberately strict because getting them wrong in production causes silent double-charges or stuck workflows.",
        },
        { _tag: "Subheading", text: "Exhaustion delivers the last `Cause` on `Error`" },
        {
          _tag: "Paragraph",
          text: "There is no separate `ChargeCard.Exhausted` channel. When `times` runs out, the `Schedule` completes, `while` returns `false`, or `until` returns `true`, Motive delivers the **final attempt's full `Cause`** on the ordinary `ChargeCard.Error` channel (or `MemberError` for families). If attempt\u00a01 failed with `RateLimited`, attempt\u00a02 failed with `GatewayTimeout`, and attempt\u00a03 failed with `CardDeclined`, `Declined` receives `CardDeclined`. You still must handle `ChargeCard.Error` unconditionally (`WorkOutcomeNeedsHandler`) even when `.retry()` is attached.",
        },
        { _tag: "Subheading", text: "Any `Die` bypasses retry completely" },
        {
          _tag: "Paragraph",
          text: "Retries only run for modeled failures (`Fail`). If an attempt exits with any `Die` reason in its `Cause`, Motive skips the retry policy entirely and delivers the incident straight to `ChargeCard.Defect` (or a surrounding `State.defect(scope)` handler, or parks the root if unhandled).",
        },
        { _tag: "Paragraph", text: "Watch out for two edge cases:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Mixed `Cause`:",
              detail:
                "If a `Cause` contains both a retryable `Fail` and a `Die` (for example from a parallel sibling fiber or a throwing finalizer), `Cause.hasDies(exit.cause)` is true and retry is bypassed.",
            },
            {
              lead: "Unexpected self-interruption:",
              detail:
                "If a still-mounted Activity interrupts itself without the owner cancelling it, Motive turns that into `ActivityInterruptedWithoutCancellation`, which is a `Die` and also bypasses retry.",
            },
          ],
        },
        { _tag: "Subheading", text: "`idempotencyKey` vs `includeAttempt: true`" },
        {
          _tag: "Paragraph",
          text: "Every Activity handler receives an opaque `idempotencyKey` string and can read its 1-based attempt via `yield* Runtime.CurrentAttempt`.",
        },
        {
          _tag: "Table",
          headers: [
            "Binding form",
            "How `idempotencyKey` is derived",
            "Across retries (1 → 2 → 3)",
            "Across crash redelivery of attempt\u00a01",
            "When to use it",
          ],
          rows: [
            [
              "`ChargeCard.of(handler)` (default)",
              "`digest(member.ref)`",
              "**Same key** on every attempt",
              "**Same key**",
              "Idempotent external APIs (Stripe charges, ledger writes) where retries of one logical charge must deduplicate server-side.",
            ],
            [
              "`ChargeCard.of({ includeAttempt: true, handler })`",
              "`digest([member.ref, member.attempt])`",
              "**New key** on each declared attempt",
              "**Same key** for attempt\u00a01",
              "Downstream APIs that permanently cache a failed response per key or require a fresh request ID per attempt.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Notice the crash-redelivery column: even with `includeAttempt: true`, if a runner crashes mid-attempt\u00a01 and another runner redelivers attempt\u00a01, both deliveries send attempt\u00a01's key. The key only rotates when Motive commits a retry and advances `member.attempt` to `2`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "include-attempt.ts",
          expand: true,
          code: `${paymentBinding}

export const PaymentLive = PaymentChart.toLayer({
  activities: {
    ChargeCard: ChargeCard.of({
      includeAttempt: true,
      handler: ({ idempotencyKey }) =>
        Effect.gen(function* () {
          const attempt = yield* Runtime.CurrentAttempt
          return yield* chargeGateway({ idempotencyKey, attempt })
        }),
    }),
  },
  retries: {
    ChargeBackoff: ({ input }) => ({
      times: input.maxRetries,
      schedule: Schedule.exponential("1 second"),
      while: (failure) => failure._tag !== "CardDeclined",
    }),
  },
})`,
        },
      ],
    },
    {
      id: "child-retry-budgets",
      heading: "Child retries: the parent owns the budget",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You can attach `.retry(Policy)` to `spawn(ChildSite)` the exact same way you attach it to `invoke(Activity)`. The mechanics look similar from the parent's perspective (`ChildRetry` commits the journal and deadline on the parent's child slot, and `ChildSite.Error` fires on exhaustion), but there is a crucial ownership boundary inside the child.",
        },
        {
          _tag: "Paragraph",
          text: "When a spawned child settles in `State.Error` and the parent's retry policy approves another attempt, the parent does **not** rewind or resume the dead child instance. When the retry deadline fires, the parent increments `member.attempt` on its child slot and spawns a **brand new child instance** with a fresh derived `child-` ID computed from the parent slot's `ref`, its `attempt`, and an internal version discriminator.",
        },
        { _tag: "Paragraph", text: "That has two immediate consequences:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Inside the fresh child, everything starts at attempt\u00a01.",
              detail:
                "Any Activity invoked by child incarnation 2 sees `Runtime.CurrentAttempt === 1`, a new `member.ref`, and a new `idempotencyKey`. The parent owns the child retry budget; each child instance owns its own inner mounts.",
            },
            {
              lead: "Nested retries multiply.",
              detail:
                "If the parent attaches `times: 1` (2 child attempts) to `spawn(Fulfillment)` and `Fulfillment` attaches `times: 1` (2 activity attempts) to `invoke(ReserveStock)`, a persistent failure makes 2 × 2 = 4 calls to `ReserveStock` before the parent gives up. Keep retry budgets at one layer unless you genuinely want both an inner fast retry and an outer fresh-instance retry, and calculate the product up front.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "fulfillment-parent.ts",
          expand: true,
          code: `import {
  Retry, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Schema } from "effect"

const input = Schema.Struct({ sku: Schema.String })
const FulfillmentChart = Statechart.contract({
  name: "FulfillmentJob",
  input,
  output: Schema.String,
  error: Schema.String,
})

export const RetryFulfillment = Retry.make("RetryFulfillment")
export const FulfillmentSite = FulfillmentChart.as("Fulfillment")

const orderRules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [
    Fulfilling, Fulfilled, ManualReview, Halted,
  ])
}

export class Fulfilling extends State.Atomic<Fulfilling>()(
  "Fulfilling",
  { sku: Schema.String },
) {
  static rules = orderRules(this, ({ spawn, on }) => [
    spawn(FulfillmentSite, ({ state }) => ({ sku: state.sku })).retry(
      RetryFulfillment,
    ),
    on(FulfillmentSite.Done, Fulfilled, ({ event }) => ({
      allocationId: event.value,
    })),
    on(FulfillmentSite.Error, ManualReview, ({ event }) => ({
      reason: event.error,
    })),
    on(FulfillmentSite.Defect, Halted),
  ])
}

class Fulfilled extends State.Atomic<Fulfilled>()("Fulfilled", {
  allocationId: Schema.String,
}) {}
class ManualReview extends State.Atomic<ManualReview>()(
  "ManualReview",
  { reason: Schema.String },
) {}
class Halted extends State.Atomic<Halted>()("Halted") {}

export const OrderChart = Statechart.make(Order, {
  input,
  init: ({ input }) => [new Fulfilling(input)],
})`,
        },
        explorables.childBudget,
      ],
    },
    {
      id: "state-exit-and-families",
      heading: "State exit cancels the wait, and re-entry starts over",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A retry wait has the exact same lifetime as the state that mounted it.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Exiting the state cancels the pending retry.",
              detail:
                'If `CancelOrder` transitions `Payment` out of `Charging` while `ChargeCard` is in `status: "Retrying"`, Motive drops the mount, discards the `RetryJournal`, and cancels the scheduled wake. Even if a stale `Retry` wake were delivered later for the old `ref`, the kernel rejects it as `Stale`.',
            },
            {
              lead: "Re-entering starts a fresh budget.",
              detail:
                "Transitioning from `Declined` back to `Charging` via `RetryOrder` (or using `.reenter()` on `Charging`) creates a brand new occurrence `ref`, resets `Runtime.CurrentAttempt` to `1`, mints a brand new `idempotencyKey`, and gives the new mount a clean retry budget.",
            },
            {
              lead: "In `.batch()` and `.each()` families, members retry independently.",
              detail:
                "One failing key in a `.each()` family sleeps on its own committed deadline without pausing its siblings. On an Activity `.each()` family, calling `.cancel(family, key)` drops only that member's wait, and `.restart(family, key)` replaces only that member with a fresh `ref` and attempt `1`.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: [
            "What happened",
            "What the mount keeps",
            "Next `Runtime.CurrentAttempt`",
            "`idempotencyKey` (default)",
          ],
          rows: [
            [
              'Retry fires (`status: "Retrying"` → `"Running"`)',
              "Same `member.ref`, existing `retryJournal` unchanged",
              "`attempt + 1`",
              "Same key",
            ],
            [
              "Runner crashes while `Retrying`",
              "Same `member.ref`, same `deadline`, same `retryJournal`",
              "Still waiting for `attempt + 1`",
              "Same key",
            ],
            [
              "State exits (`Charging` → `Cancelled`)",
              "Mount removed, wait cancelled, journal discarded",
              "None (retired)",
              "Retired",
            ],
            [
              "State re-enters (`Declined` → `Charging`)",
              "New `member.ref`, empty journal",
              "`1`",
              "Brand new key",
            ],
            [
              "Parent retries a child (`spawn(...).retry(...)`)",
              "Parent slot keeps `ref`, increments `attempt`; spawns a new derived `child-` instance",
              "Child's inner Activity starts at `1`",
              "Child's inner Activity gets a brand new key",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For how unhandled defects escalate or park a root instance when no `Defect` handler catches them, continue to [Required Outcomes and Optional Supervision](/docs/supervision/required-and-optional-defect-dispositions) and [Incidents and Parking](/docs/operations/incidents-and-parking).",
        },
      ],
    },
  ],
})

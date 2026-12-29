import { activityErrorExplorable } from "../../demos/ActivityErrorExplorable.js"
import { defineLesson } from "../authoring.js"

export const activityError = defineLesson({
  id: "side-effects/activity-error",
  title: "Activity.Error",
  pageLayout: "reference",
  examplePrefix: "activity-error",
  deck: "Handle modeled Activity failures on Activity.Error with narrowed event.error tags, the full Effect Cause, implicit Resource errors, and .escalate().",
  summary:
    "How Activity.Error delivers event.error and event.cause, routes distinct error tags with match, includes Resource failures even when error is Schema.Never, runs after Retry policies stop, and stays separate from Cause.die defects.",
  keywords: [
    "Activity.Error",
    "event.error",
    "event.cause",
    "ResourceUnavailable",
    "ResourcePublicationRefused",
    "Retry",
    "escalate",
    "Cause.die",
    "Activity.Defect",
  ],
  symbols: [
    "Activity.make",
    "Activity.Error",
    "Activity.Defect",
    "Resource.Unavailable",
    "Resource.PublicationRefused",
    "Retry.make",
    "match.tag",
    ".exhaustive",
    ".escalate",
    "Cause.fail",
    "Cause.die",
  ],
  diagnostics: ["WorkOutcomeNeedsHandler", "MatchMustBeExhaustive", "EscalationRequiresCause"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "routing-modeled-errors",
      heading: "Routing modeled failures on Activity.Error",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When the `Charge` Activity fails with a modeled Effect error, Motive delivers `{ error, cause }` to `on(Charge.Error)` once retries stop. `event.error` holds the first decoded failure and `event.cause` preserves the full Effect `Cause.Cause<Failure>`.",
        },
        {
          _tag: "Explorable",
          ...activityErrorExplorable,
          outcome:
            "Triggering RateLimited enters Cooldown, CardDeclined enters NeedsNewCard, a multi-fail Cause picks RateLimited as event.error while keeping both reasons on event.cause, ResourceUnavailable runs then.escalate() to end the state machine as Escalated, ChargeRetry intercepts RateLimited for attempt 2 before Charge.Error fires, and Die or mixed Fail+Die causes bypass both Retry and Charge.Error to reach Charge.Defect (Halted).",
        },
        {
          _tag: "Paragraph",
          text: "Declare a discriminated union on `error` and use `.tag(...)` inside `on(Charge.Error, ({ match }) => ...)` to choose a recovery path. Here, `RateLimited` enters `Cooldown` with `retryAfterMs`, `CardDeclined` enters `NeedsNewCard` with `code`, and `ResourceUnavailable` (added automatically because `Charge` claims `PaymentSession.Input`) escalates out of the state machine with `then.escalate()`. Closing with `.exhaustive()` verifies at compile time and at `Statechart.make` that every tag is accounted for. See [match](/docs/events-and-transitions/match) for tag narrowing and closing rules.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "payment-charge.ts",
          expand: false,
          code: `import {
  Activity, Query, Resource, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const RateLimited = Schema.TaggedStruct("RateLimited", {
  retryAfterMs: Schema.Int,
})
export const CardDeclined = Schema.TaggedStruct("CardDeclined", {
  code: Schema.String,
})
export const ChargeError = Schema.Union([RateLimited, CardDeclined])

export const PaymentSession = Resource.make("PaymentSession", {
  key: Schema.String,
  resource: Schema.Struct({ token: Schema.String }),
})

export const Charge = Activity.make("Charge", {
  input: Schema.Struct({
    amountCents: Schema.Int,
    session: PaymentSession.Input,
  }),
  success: Schema.Struct({ receiptId: Schema.String }),
  error: ChargeError,
})

const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment", {
  sessionKey: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("sess-42")),
  ),
  amountCents: Schema.Int.pipe(
    Schema.withConstructorDefault(Effect.succeed(4900)),
  ),
}) {
  static states = States.make(() => [
    Charging, Paid, Cooldown, NeedsNewCard, Halted,
  ])
  static rules = rules(this, ({ provide }) => [provide(PaymentSession)])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Charge,
      Query.gen(function* () {
        const payment = yield* Payment
        return {
          amountCents: payment.amountCents,
          session: PaymentSession.acquire(payment.sessionKey),
        }
      }),
    ),
    on(Charge.Done, Paid, ({ event }) => ({ receiptId: event.value.receiptId })),
    on(Charge.Error, ({ match }) =>
      match
        .tag("RateLimited", (then) =>
          then(Cooldown, ({ event }) => ({
            retryAfterMs: event.error.retryAfterMs,
            reasonCount: event.cause.reasons.length,
          })),
        )
        .tag("CardDeclined", (then) =>
          then(NeedsNewCard, ({ event }) => ({ code: event.error.code })),
        )
        .tag("ResourceUnavailable", (then) => then.escalate())
        .exhaustive(),
    ),
    on(Charge.Defect, Halted, ({ event }) => ({
      incidentId: event.incident.incidentId,
    })),
  ])
}

export class Paid extends State.Atomic<Paid>()("Paid", {
  receiptId: Schema.String,
}) {}
export class Cooldown extends State.Atomic<Cooldown>()("Cooldown", {
  retryAfterMs: Schema.Int,
  reasonCount: Schema.Int,
}) {}
export class NeedsNewCard extends State.Atomic<NeedsNewCard>()("NeedsNewCard", {
  code: Schema.String,
}) {}
export class Halted extends State.Atomic<Halted>()("Halted", {
  incidentId: Schema.String,
}) {}

export const PaymentChart = Statechart.make(Payment)`,
        },
        {
          _tag: "Paragraph",
          text: 'For a single Activity with a modeled failure, `Statechart.make` requires a total handler guaranteed to be active whenever the modeled failure can arrive (`WorkOutcomeNeedsHandler`). Put `on(Charge.Error)` on the invoking state, an ancestor, a guaranteed parallel peer, or a guaranteed descendant such as the only child of an invoking Compound. A guard can return `false`, so `on(Charge.Error).when(...)` alone leaves a gap. Close a multi-branch handler with `.exhaustive()` or `.orElse(...)`. For `const Charges = Charge.each("Charges")`, `Charges.MemberError` carries `{ key, error, cause }` and also requires a handler. For `const Charges = Charge.batch("Charges")`, `Charges.MemberError` is optional because aggregate `Charges.Done` delivers every member\'s `Exit`.',
        },
      ],
    },
    {
      id: "error-vs-cause",
      heading: "event.error vs. event.cause and .escalate()",
      blocks: [
        {
          _tag: "Paragraph",
          text: '`event.error` is a shortcut to the first `Fail` reason inside `exit.cause.reasons` (the first entry matching `Cause.isFailReason`). That value is what `match.tag(...)` switches on and narrows. Inside `.tag("RateLimited", ...)`, `event.error` narrows to `RateLimited`, while `event.cause` keeps the full `Cause.Cause<Failure>` type.',
        },
        {
          _tag: "Paragraph",
          text: 'Reach for `event.cause` whenever a single failure value is not the whole story. If your handler runs concurrent effects (`Effect.all(..., { concurrency: "unbounded" })`) or combines errors, `event.error` gives you only the first `Fail`, while `event.cause.reasons` preserves every `Fail` reason in order along with any `Interrupt` reason that arrived alongside them. If you need to log, inspect, or forward all failure reasons, read `event.cause` rather than copying only `event.error`.',
        },
        {
          _tag: "Paragraph",
          text: "When the current machine should not swallow a failure locally, call `then.escalate()` inside a `match` branch (or `on(Charge.Error).escalate()` directly). Escalation takes no target state, producer, `.reenter()`, or sibling actions (`EscalationRequiresCause`). When it runs, the kernel skips other winning transitions, runs terminal exits, and ends the machine with status `Escalated` holding the exact full `event.cause`. The escaping error schema joins the state machine's `boundaryError`. If a parent spawned this child with a retry policy, the policy runs first. The parent receives the escalated modeled failure on `Child.Error` only when no retry is scheduled.",
        },
      ],
    },
    {
      id: "implicit-resource-errors",
      heading: "Why Resource errors show up even when error is Schema.Never",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Omitting `error` or setting `error: Schema.Never` only says your handler Effect cannot return a domain failure. Use `Resource.Input` in the Activity's `input` schema and `Resource.Output` in `success` or `error`. Reversing either direction fails type checking and construction with `ResourceMarkerWrongDirection`. Motive adds the corresponding Resource failures to `Activity.Failure` automatically.",
        },
        {
          _tag: "Paragraph",
          text: 'Every `Resource.Input` adds `Resource.Unavailable(R)` (`_tag: "ResourceUnavailable"`, carrying `resource`, `key`, `permits`, `path`, and `reason`: `"Busy" | "ExceedsCapacity" | "Expired" | "Unauthorized" | "Closed"`) plus the Resource\'s declared `acquisitionError`, if any. Every `Resource.Output` adds `Resource.PublicationRefused(R)` (`_tag: "ResourcePublicationRefused"`, carrying `resource` and `reason`: `"Unauthorized" | "Closed"`) plus any declared `preparationError`. The runtime supplies these failures and unwraps acquisition or preparation errors before the rule runs.',
        },
        {
          _tag: "Paragraph",
          text: "The handler's Effect error type also admits `MalformedEvent`, which can come from `send` or `emit`. If a `MalformedEvent` escapes the handler, the host converts it to a `StepDefect` before retry or `Activity.Error` delivery.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "resource-only-error.ts",
          expand: false,
          code: `import {
  Activity, Query, Resource, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const VaultKey = Resource.make("VaultKey", {
  key: Schema.String,
  resource: Schema.String,
})

export const Sign = Activity.make("Sign", {
  input: Schema.Struct({ key: VaultKey.Input }),
  success: Schema.String,
  error: Schema.Never,
})

const rules = Rules.of<typeof Signer>()

export class Signer extends State.Compound<Signer>()("Signer", {
  keyId: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("key-1")),
  ),
}) {
  static states = States.make(() => [Signing, Signed, Blocked])
  static rules = rules(this, ({ provide }) => [provide(VaultKey)])
}

export class Signing extends State.Atomic<Signing>()("Signing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Sign,
      Query.gen(function* () {
        return { key: VaultKey.acquire((yield* Signer).keyId) }
      }),
    ),
    on(Sign.Done, Signed, ({ event }) => ({ signature: event.value })),
    // Required even though Sign declares error: Schema.Never
    on(Sign.Error, ({ match }) =>
      match
        .tag("ResourceUnavailable", (then) =>
          then(Blocked, ({ event }) => ({ reason: event.error.reason })),
        )
        .exhaustive(),
    ),
  ])
}

export class Signed extends State.Atomic<Signed>()("Signed", {
  signature: Schema.String,
}) {}
export class Blocked extends State.Atomic<Blocked>()("Blocked", {
  reason: Schema.String,
}) {}

export const SignerChart = Statechart.make(Signer)`,
        },
        {
          _tag: "Table",
          headers: [
            "Failure source",
            "Added to Activity.Error",
            "Returned by handler?",
            "Runs through Retry?",
          ],
          rows: [
            [
              "Activity spec error",
              "Declared error schema (projected through Resource.Output if present)",
              "Yes",
              "Yes",
            ],
            [
              "Resource.Input marker",
              "Resource.Unavailable(R) and R acquisitionError",
              "No (injected by admission or acquire hook)",
              "Yes",
            ],
            [
              "Resource.Output marker",
              "Resource.PublicationRefused(R) and R preparationError",
              "No (injected by authority or prepare hook)",
              "Yes",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because Resource failures belong to `Activity.Error`, `Statechart.make` raises `WorkOutcomeNeedsHandler` if you omit `on(Sign.Error)`, and `.exhaustive()` flags any unhandled `ResourceUnavailable` or `ResourcePublicationRefused` tag at compile time. An Activity's `error` schema can also carry a `Resource.Output` field (for example a staged rejection artifact); Motive prepares and publishes that output before delivering `Activity.Error`.",
        },
      ],
    },
    {
      id: "retry-before-error",
      heading: "When Retry runs before Activity.Error",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Attach a retry policy to a mount with `invoke(Charge, ...).retry(ChargeRetry)`. TypeScript makes `.retry(...)` available whenever the Activity has any modeled failure, including implicit Resource errors.",
        },
        {
          _tag: "Paragraph",
          text: "When an attempt fails with a pure modeled failure (at least one `Fail` reason and zero `Die` reasons), the runtime evaluates the `Retry` binding before delivering `Charge.Error`. If the policy schedules another attempt (within `times`, the `Schedule` yields a delay, `while` returns `true`, and `until` returns `false`), the machine commits a `Retrying` step with the scheduled deadline and retry journal, releases the attempt's Resource grants, stays in `Charging`, and does not fire `Charge.Error`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "charge-retry.ts",
          expand: false,
          code: `import {
  Activity, Query, Resource, Retry, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Effect, Schedule, Schema } from "effect"

export const RateLimited = Schema.TaggedStruct("RateLimited", {
  retryAfterMs: Schema.Int,
})
export const CardDeclined = Schema.TaggedStruct("CardDeclined", {
  code: Schema.String,
})

export const PaymentSession = Resource.make("PaymentSession", {
  key: Schema.String,
  resource: Schema.Struct({ token: Schema.String }),
})

export const Charge = Activity.make("Charge", {
  input: Schema.Struct({ session: PaymentSession.Input }),
  success: Schema.String,
  error: Schema.Union([RateLimited, CardDeclined]),
})

export const ChargeRetry = Retry.make("ChargeRetry")
const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  sessionKey: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("sess-42")),
  ),
}) {
  static states = States.make(() => [Charging, Paid, Failed])
  static rules = rules(this, ({ provide }) => [provide(PaymentSession)])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Charge,
      Query.gen(function* () {
        return { session: PaymentSession.acquire((yield* Checkout).sessionKey) }
      }),
    ).retry(ChargeRetry),
    on(Charge.Done, Paid, ({ event }) => ({ receiptId: event.value })),
    on(Charge.Error, Failed, ({ event }) => ({ tag: event.error._tag })),
  ])
}

export class Paid extends State.Atomic<Paid>()("Paid", {
  receiptId: Schema.String,
}) {}
export class Failed extends State.Atomic<Failed>()("Failed", {
  tag: Schema.String,
}) {}

export const CheckoutChart = Statechart.make(Checkout)

export const CheckoutLayer = CheckoutChart.toLayer({
  activities: {
    Charge: Charge.of(() => Effect.succeed("rcpt-42")),
  },
  retries: {
    ChargeRetry: () => ({
      times: 2,
      schedule: Schedule.exponential("250 millis"),
      // CardDeclined and ResourceUnavailable go straight to Charge.Error.
      while: (error) => error._tag === "RateLimited",
    }),
  },
})`,
        },
        {
          _tag: "Paragraph",
          text: "`Charge.Error` fires only once the policy stops: either the schedule or `times` budget is exhausted, `while` returns `false` (such as for `CardDeclined`), or `until` returns `true`. The event carries the final attempt's `Cause`. If the machine exits `Charging` while `Charge` is waiting in `Retrying`, the retry timer is cancelled and `Charge.Error` never fires. See [Retry Policies & Exhaustion](/docs/supervision/retry-policies-and-exhaustion) for retry journals, deadlines across crashes, and `idempotencyKey` behavior.",
        },
      ],
    },
    {
      id: "defects-vs-modeled-errors",
      heading: "What happens on Cause.die and unexpected interrupts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Activity.Error` only runs when `exit.cause` contains at least one `Fail` reason and zero `Die` reasons (`!Cause.hasDies(exit.cause)`). If a handler throws synchronously, calls `Effect.die`, or produces a mixed `Cause` that carries both a modeled `Fail` and a `Die`, the entire outcome is classified as a defect. It bypasses any attached `Retry` policy without evaluating it and never reaches `Charge.Error`. Instead it routes to `Charge.Defect` (or a `State.defect(scope)` supervisor), and if unhandled, escalates to a parent or parks a root instance.",
        },
        {
          _tag: "Paragraph",
          text: 'Unexpected self-interruption (`Effect.interrupt` inside the handler while `Charging` is still active) is treated the same way: with no `Fail` and no `Die`, Motive wraps the interrupt in `Cause.die({ _tag: "ActivityInterruptedWithoutCancellation", ... })` and sends it to `Charge.Defect`. Normal cancellation when `Charging` exits produces neither `Charge.Error` nor `Charge.Defect`. See [Activity.Defect](/docs/supervision/activity-defect) for defect handlers, incidents, and supervision boundaries.',
        },
        {
          _tag: "Table",
          headers: ["Handler exit cause", "Evaluates Retry?", "Delivered channel", "Payload highlights"],
          rows: [
            [
              "Single Fail(RateLimited)",
              "Yes (if Retry attached)",
              "Charge.Error (when retries stop)",
              "event.error is RateLimited; event.cause has 1 Fail",
            ],
            [
              "Multi-fail (RateLimited + CardDeclined)",
              "Yes (checks first Fail)",
              "Charge.Error (when retries stop)",
              "event.error is first Fail; event.cause.reasons keeps both",
            ],
            [
              "Fail + Interrupt (no Die)",
              "Yes",
              "Charge.Error (when retries stop)",
              "event.error is first Fail; event.cause keeps Fail and Interrupt",
            ],
            [
              "ResourceUnavailable or hook error",
              "Yes",
              "Charge.Error (when retries stop)",
              "event.error is ResourceUnavailable or provider error",
            ],
            [
              "Die only",
              "No (bypassed)",
              "Charge.Defect",
              "event.incident keeps full Cause; never hits Charge.Error",
            ],
            [
              "Mixed Fail + Die (any order)",
              "No (bypassed)",
              "Charge.Defect",
              "Cause.hasDies wins over Fail; never hits Charge.Error",
            ],
            [
              "Self-interrupt (owner still active)",
              "No (bypassed)",
              "Charge.Defect",
              "Wrapped as ActivityInterruptedWithoutCancellation",
            ],
            [
              "Owner exited Charging",
              "No (cancelled)",
              "None",
              "Activity interrupted; no Error or Defect fires",
            ],
          ],
        },
      ],
    },
  ],
})

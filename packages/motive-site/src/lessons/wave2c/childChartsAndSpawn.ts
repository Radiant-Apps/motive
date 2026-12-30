import { lifecycle, registration } from "../../demos/spawn/instruments.js"
import { defineLesson } from "../authoring.js"

const onboarding = `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { CheckInput, IdentityCheckChart, VerificationReceipt } from "./identityCheck.js"

export { AwaitingOfficerReview, Flagged, IdentityCheckChart } from "./identityCheck.js"

export const BeginVerification = Schema.TaggedStruct("BeginVerification", {})
export const WithdrawApplication = Schema.TaggedStruct("WithdrawApplication", {
  reason: Schema.NonEmptyString,
})

export const Verification = IdentityCheckChart.as("Verification")

const onboardingRules = Rules.of<typeof Onboarding>()

export class Onboarding extends State.Compound<Onboarding>()("Onboarding", {
  applicantId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Submitted, Verifying, Approved, Rejected, Withdrawn])
}

export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = onboardingRules(this, ({ on }) => [on(BeginVerification, Verifying)])
}

export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = onboardingRules(this, ({ spawn, on }) => [
    spawn(
      Verification,
      Query.gen(function* () {
        return { applicantId: (yield* Onboarding).applicantId }
      }),
    ),
    on(Verification.Done, Approved, ({ event }) => event.value),
    on(Verification.Error, Rejected, ({ event }) => ({
      referenceId: event.error.referenceId,
      reason: event.error.reason,
    })),
    on(WithdrawApplication, Withdrawn, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Approved extends State.Done<Approved>()("Approved", VerificationReceipt) {}

export class Rejected extends State.Error<Rejected>()(
  "Rejected",
  Schema.Struct({
    referenceId: Schema.NonEmptyString,
    reason: Schema.NonEmptyString,
  }),
) {}

export class Withdrawn extends State.Atomic<Withdrawn>()("Withdrawn", {
  reason: Schema.NonEmptyString,
}) {}

export const OnboardingChart = Statechart.make(Onboarding, {
  input: CheckInput,
  init: ({ input }) => [new Onboarding(input)],
  accepts: [BeginVerification, WithdrawApplication],
})`

export const childChartsAndSpawn = defineLesson({
  id: "child-charts/child-charts-and-spawn",
  title: "Child charts and spawn",
  pageLayout: "reference",
  examplePrefix: "child-charts-and-spawn",
  deck: "Spawn a child state machine with `spawn()` when a sub-workflow needs its own durable instance, mailbox, timeline, and lifecycle tied to the parent state that mounts it.",
  summary:
    "Choose between `invoke()`, `Component`, and `spawn()`, trace a real parent and child state machine with an Activity running inside the child, and see how registration, root-only `start()`, outcomes, and cascading cancellation work at runtime.",
  keywords: [
    "Onboarding",
    "ownership",
    "Verification",
    "IdentityCheck",
    "RunSanctionsCheck",
    "child mailbox",
    "cascading cancellation",
  ],
  symbols: [
    "invoke",
    "Component",
    "spawn",
    ".as",
    "Verification.Done",
    "Verification.Error",
    "Verification.Defect",
    "StatechartEngine.layerMemory",
    "Statechart.id",
    "child",
    "childOption",
    "register",
    "toLayer",
  ],
  diagnostics: [
    "InvalidOccurrenceName",
    "OccurrenceNameReserved",
    "DuplicateOccurrence",
    "OccurrenceMountsAtMostOnce",
    "MountNeedsInput",
    "WorkOutcomeNeedsHandler",
    "InvalidStatechartIdentity",
    "InstanceNotStarted",
    "ChildClientTargetMustExist",
    "ChartNotRegistered",
    "InstanceEnded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "when-to-spawn",
      heading: "invoke(), Component, or spawn()?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Does the work need its own mailbox? Here `Verifying` spawns the `IdentityCheckChart` defined below and keeps the result in the `Verification` slot.",
        },
        {
          _tag: "Code",
          filename: "verifying.ts",
          language: "ts",
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { IdentityCheckChart } from "./identityCheck.js"

const Verification = IdentityCheckChart.as("Verification")

class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = Rules.of<typeof Verifying>()(this, ({ spawn, on }) => [
    spawn(Verification, () => ({ applicantId: "app-42" })),
    on(Verification.Done),
    on(Verification.Error),
  ])
}

export const VerifyingChart = Statechart.make(Verifying)`,
        },
        {
          _tag: "Table",
          headers: ["Mechanism", "Instance & mailbox", "Commits", "Best fit"],
          rows: [
            [
              "`invoke(Activity)`",
              "Runs outside the state tree; no mailbox",
              "Parent commits arming, any explicit Activity sends/emits, and the final outcome",
              "One effectful call (API request, query, file upload)",
            ],
            [
              "`Component`",
              "Folded into the host instance and mailbox",
              "Single atomic macrostep with the host",
              "Reusable states that share the host's snapshot",
            ],
            [
              "`spawn(Child)`",
              "Own durable instance (`child-...`), mailbox, and timeline",
              "Independent child commits; parent commits spawn, outcome, or cancel",
              "Multi-step sub-workflows with their own states, Activities, or external commands",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Use `invoke(Activity)` for one effectful call, a `Component` for a subtree that commits in the host's macrostep, and `spawn(Child)` for a workflow with its own durable instance and mailbox. Component placements can each keep a history bookmark, or a bookmark on an ancestor can restore them together.",
        },
      ],
    },
    {
      id: "child-and-parent",
      heading: "Putting real work inside the child",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Take merchant onboarding. When an application moves into `Verifying`, you run an automated sanctions screen (`RunSanctionsCheck`). If the screen comes back clear, verification finishes right away. If it flags a potential name match, you cannot keep an HTTP request open for six hours waiting on a human. The check has to checkpoint into `AwaitingOfficerReview` with the screening reference and reason, then wait for a compliance officer to send `ApproveReview` or `DeclineReview`.",
        },
        {
          _tag: "Paragraph",
          text: "The sanctions Activity and the manual review states belong inside `IdentityCheck`, not stuffed into `Onboarding`. `Onboarding` only needs to know that verification is running, let the applicant withdraw if they give up, and react when verification finishes.",
        },
        {
          _tag: "Paragraph",
          text: "Start by writing `IdentityCheckChart` as a normal, standalone state machine with its own Activity (`RunSanctionsCheck`), its own accepted commands (`ApproveReview` and `DeclineReview`), a `State.Done` terminal (`Verified`), and a `State.Error` terminal (`Declined`):",
        },
        {
          _tag: "Code",
          filename: "identityCheck.ts",
          language: "ts",
          expand: false,
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CheckInput = Schema.Struct({
  applicantId: Schema.NonEmptyString,
})

export const Clear = Schema.TaggedStruct("Clear", {
  referenceId: Schema.NonEmptyString,
})
export const Flagged = Schema.TaggedStruct("Flagged", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
})
export const ScreeningReport = Schema.Union([Clear, Flagged])

export const VerificationReceipt = Schema.Struct({
  referenceId: Schema.NonEmptyString,
  approvedBy: Schema.NonEmptyString,
})

export const DeclineReason = Schema.TaggedStruct("ComplianceDeclined", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
})

export const ApproveReview = Schema.TaggedStruct("ApproveReview", {
  officer: Schema.NonEmptyString,
})
export const DeclineReview = Schema.TaggedStruct("DeclineReview", {
  reason: Schema.NonEmptyString,
})

export const RunSanctionsCheck = Activity.make("RunSanctionsCheck", {
  input: CheckInput,
  success: ScreeningReport,
})

const checkRules = Rules.of<typeof IdentityCheck>()

export class IdentityCheck extends State.Compound<IdentityCheck>()("IdentityCheck") {
  static states = States.make(() => [Screening, AwaitingOfficerReview, Verified, Declined])
}

export class Screening extends State.Atomic<Screening>()("Screening", CheckInput.fields) {
  static rules = checkRules(this, ({ invoke, on }) => [
    invoke(RunSanctionsCheck, ({ state }) => ({ applicantId: state.applicantId })),
    on(RunSanctionsCheck.Done, ({ match }) =>
      match
        .tag("Clear", (then) =>
          then(Verified, ({ event }) => ({
            referenceId: event.value.referenceId,
            approvedBy: "automated",
          })),
        )
        .tag("Flagged", (then) =>
          then(AwaitingOfficerReview, ({ event }) => ({
            referenceId: event.value.referenceId,
            reason: event.value.reason,
          })),
        )
        .exhaustive(),
    ),
  ])
}

export class AwaitingOfficerReview extends State.Atomic<AwaitingOfficerReview>()("AwaitingOfficerReview", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
}) {
  static rules = checkRules(this, ({ on }) => [
    on(ApproveReview, Verified, ({ state, event }) => ({
      referenceId: state.referenceId,
      approvedBy: event.officer,
    })),
    on(DeclineReview, Declined, ({ state, event }) =>
      DeclineReason.make({
        referenceId: state.referenceId,
        reason: event.reason,
      }),
    ),
  ])
}

export class Verified extends State.Done<Verified>()("Verified", VerificationReceipt) {}
export class Declined extends State.Error<Declined>()("Declined", DeclineReason) {}

export const IdentityCheckChart = Statechart.make(IdentityCheck, {
  input: CheckInput,
  init: ({ input }) => [new Screening(input)],
  accepts: [ApproveReview, DeclineReview],
})`,
          foldLabel: "IdentityCheckChart",
        },
        {
          _tag: "Paragraph",
          text: "Now mount `IdentityCheckChart` inside `Onboarding`. Every assembled state machine doubles as its own default single occurrence, so you can pass `IdentityCheckChart` directly to `spawn(IdentityCheckChart, ...)` and listen to `IdentityCheckChart.Done` and `IdentityCheckChart.Error`. When you want a role-specific slot name (or need to mount the same child definition in more than one place), create a named occurrence with `.as(...)`:",
        },
        {
          _tag: "Code",
          filename: "onboarding.ts",
          language: "ts",
          expand: false,
          code: onboarding,
          foldLabel: "OnboardingChart",
        },
        {
          _tag: "Paragraph",
          text: 'Notice what `.as("Verification")` changes and what it leaves alone. It gives the mount its own occurrence name (`"Verification"`), outcome channels (`Verification.Done`, `Verification.Error`, `Verification.Defect`), and `.events` / `.emits` addresses, while still running against the single `IdentityCheckChart` registration. The alias must be nonempty, dot-free, and distinct from the chart\'s own base name; activities and children share one occurrence namespace per state, and each occurrence object mounts at most once in a scope.',
        },
      ],
    },
    {
      id: "outcomes-and-cancellation",
      heading: "Outcomes, settling, and cascading cancellation",
      blocks: [
        lifecycle,
        {
          _tag: "Paragraph",
          text: "The child's **root outcome contract** determines whether the parent gets `Verification.Done` or `Verification.Error` channels. A nested `State.Done` or `State.Error` can settle a compound state locally while the child stays `Running`. Those local outcomes alone expose neither channel.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`Verification.Done`",
              detail:
                "exists when the root can succeed, including a completable `State.Parallel` root. It carries the decoded result in `event.value`. Here `Verified` settles the root, so `Onboarding` must handle `Verification.Done` unconditionally on `Verifying`, an ancestor, or a guaranteed parallel peer. Omitting it fails with `WorkOutcomeNeedsHandler`. A child whose output is `never` has no `.Done` channel.",
            },
            {
              lead: "`Verification.Error`",
              detail:
                "exists when the root can fail with a modeled error, including one forwarded by `.escalate()`. It delivers the first modeled failure in `event.error` and the full `Cause` in `event.cause`. It also requires an unconditional handler (`WorkOutcomeNeedsHandler`).",
            },
            {
              lead: "`Verification.Defect`",
              detail:
                "exists on every child occurrence, even if the child declares no `State.Error`. It is optional to handle. If `RunSanctionsCheck` dies unexpectedly and `IdentityCheck` does not catch `RunSanctionsCheck.Defect`, the defect escalates out of `IdentityCheck` and arrives on `Verification.Defect` with `event.defect` and `event.incident`. If `Onboarding` does not handle `Verification.Defect` either, it continues escalating up the tree (or parks a root parent).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "What happens to the parent's child slot depends on whether your outcome rule leaves the mounting state:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Targetless handler (`on(Verification.Done)`):",
              detail:
                "`Verifying` stays active, and the parent marks the `Verification` slot `Settled` in place while retaining the child's terminal record until `Verifying` exits.",
            },
            {
              lead: "Transitioning out (`on(Verification.Done, Approved, ...)`):",
              detail:
                "`Onboarding` copies whatever fields it wants from `event.value` into `Approved`, exits `Verifying`, and retires the slot. The child's own terminal `Done` snapshot still exists under its `child-...` instance ID for inspection.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'On `WithdrawApplication`, `Onboarding` commits `Withdrawn` first. If `IdentityCheck` is still `Running`, it runs exit actions inside out and commits `Cancelled`. Only then does the engine interrupt running child Activities and cascade cancellation to grandchildren. An external root interrupt yields `Interrupted`. Cancellation sends no `Done`, `Error`, or `Defect` to the parent. Later sends to the retired child ID fail with `InstanceEnded` (`status: "cancelled"`).',
        },
      ],
    },
    {
      id: "ownership",
      heading: "Registration and child lifetime",
      blocks: [
        {
          _tag: "Paragraph",
          text: "This is the part people ask about most when they wire their first spawned child into an app: what do I register, and do I have to start the child myself?",
        },
        {
          _tag: "Paragraph",
          text: "**Register every state machine that can run, then start only the root.**",
        },
        {
          _tag: "Paragraph",
          text: "Each chart's `toLayer(...)` binds only its own direct work (its own Activities, timers, retries, and optional emit listeners). `OnboardingChart` does not invoke `RunSanctionsCheck` directly, so `OnboardingChart.toLayer()` takes no handler object at all (in fact, passing `{}` when a chart has no direct bindings is a type error). `IdentityCheckChart.toLayer(...)` supplies the `RunSanctionsCheck` handler. Merge both layers onto the same engine:",
        },
        {
          _tag: "Code",
          filename: "onboarding.live.ts",
          language: "ts",
          expand: false,
          code: `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import {
  AwaitingOfficerReview,
  Flagged,
  IdentityCheckChart,
  OnboardingChart,
  Verification,
} from "./onboarding.js"

const live = Layer.mergeAll(
  OnboardingChart.toLayer(),
  IdentityCheckChart.toLayer({
    activities: {
      RunSanctionsCheck: ({ input }) =>
        Effect.succeed(
          Flagged.make({
            referenceId: \`chk-\${input.applicantId}\`,
            reason: "Name match requires officer review",
          }),
        ),
    },
  }),
).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const program = Effect.gen(function* () {
  const makeOnboarding = yield* OnboardingChart.client
  const onboarding = makeOnboarding(Statechart.id("app-42"))

  // Start only the root. Never start a child manually.
  yield* onboarding.start({ applicantId: "app-42" })
  yield* onboarding.send.BeginVerification()

  // Look up the spawned child from the parent handle.
  const verification = yield* onboarding.child(Verification)

  // Wait until RunSanctionsCheck finishes and enters AwaitingOfficerReview,
  // then send the compliance decision directly to the child's mailbox.
  yield* verification.awaitPresent(IdentityCheckChart.at(AwaitingOfficerReview))
  yield* verification.send.ApproveReview({ officer: "Dana" })

  return yield* onboarding.awaitTerminal
}).pipe(Effect.provide(live), Effect.scoped)`,
          foldLabel: "Layer.mergeAll + root start",
        },
        {
          _tag: "Paragraph",
          text: "Four runtime guarantees apply when wiring children:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "You never call `start()` on a child.",
              detail:
                "The engine derives the child's `child-...` instance ID from the parent commit and boots the child automatically when `Onboarding` enters `Verifying`. `Statechart.id(...)` rejects strings starting with `\"child-\"` (`InvalidStatechartIdentity`), and the handle returned by `onboarding.child(Verification)` is a `ComponentClient` that intentionally omits `start` and `interrupt`. Only the parent state's lifecycle starts and cancels it.",
            },
            {
              lead: "Use `child()` or `childOption()` to reach the child's mailbox.",
              detail:
                "`onboarding.child(Verification)` reads the current parent snapshot (or one you pass explicitly), resolves the mounted child's ID, and waits briefly if the child's birth commit is still catching up (`InstanceNotStarted` retry). If `Verifying` is not active, `child(Verification)` fails with `ChildClientTargetMustExist`; use `onboarding.childOption(Verification)` when you want `Option.none()` instead.",
            },
            {
              lead: "Registration order does not matter, as long as the child is registered before a step tries to spawn it.",
              detail:
                "Both `StatechartEngine.layerMemory` and Cluster check immediate child registration before committing a step that arms a child. If `IdentityCheckChart` is not registered yet, `BeginVerification` fails with `ChartNotRegistered` before committing, leaving `Onboarding` in `Submitted` at `#1` with an unchanged timeline; register it and retry to proceed. If a parent's initial state spawns a child immediately, `start()` fails with `ChartNotRegistered` the same way.",
            },
            {
              lead: "Each spawn is a fresh incarnation.",
              detail:
                "If `Onboarding` leaves `Verifying` and enters it again later, Motive mints a brand-new child instance ID so late messages or outcomes from the previous run cannot collide with the new one.",
            },
          ],
        },
        registration,
        {
          _tag: "Paragraph",
          text: "From here, follow how startup inputs are snapshotted and fenced on [Child inputs and lifecycle](/docs/child-charts/child-inputs-and-lifecycle), how terminal results cross the boundary on [Child.Done](/docs/child-charts/child-done) and [Child.Error](/docs/child-charts/child-error), how parents push commands and subscribe to child facts on [Child mail and .send()](/docs/child-charts/child-mail-and-send) and [Child emissions](/docs/child-charts/child-emissions), or how defects escalate on [Child.Defect](/docs/supervision/child-defect).",
        },
      ],
    },
  ],
})

import { lifecycle, registration } from "../../demos/spawn/instruments.js"
import { defineLesson, excerpt } from "../authoring.js"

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
    "Choose between `invoke()`, `Component`, and `spawn()`, trace a real parent and child state machine with an Activity running inside the child, and see how registration, root-only `start()`, outcomes, and inside-out cancellation work at runtime.",
  keywords: [
    "Onboarding",
    "ownership",
    "Verification",
    "IdentityCheck",
    "RunSanctionsCheck",
    "child mailbox",
    "inside-out cancellation",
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
          text: "If you have work that happens inside a state, Motive gives you three ways to structure it. Picking the right one comes down to what owns the timeline and whether the work needs its own mailbox.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(onboarding, "    spawn(", "    on(Verification.Error").replace(/^    /gmu, ""),
        },
        {
          _tag: "Paragraph",
          text: "Use `invoke()` with an Activity when the work is a single effectful run: an HTTP request, a database query, a PDF render, or a payment call. The parent state sees that the Activity is running and later handles its `Done`, `Error`, or `Defect` outcome. Anything that happens inside the Activity handler is opaque to the engine. It has no intermediate states, no durable checkpoints between lines of code, and no mailbox that external callers can send commands to.",
        },
        {
          _tag: "Paragraph",
          text: "Use a `Component` when you want to reuse a state subtree inside one state machine instance. A Component compiles directly into the host's state tree. Both placements share the host's single mailbox, the host's sequence numbers, and the host's atomic macrosteps. Pick a Component when two subtrees need to move together in one commit or share a parent's history bookmark, like Legal and Editorial reviews running in parallel on the same publishing desk.",
        },
        {
          _tag: "Paragraph",
          text: "Use `spawn()` when the sub-workflow genuinely deserves to be its own state machine instance. A spawned child gets its own durable identity (`child-...`), its own mailbox, its own sequence numbers (`seq`), its own timeline, and its own Activities, timers, and states. External callers can inspect it or send commands straight to its mailbox without advancing the parent's sequence number, while the parent state still owns its lifetime: entering that parent state spawns the child, and leaving that parent state cancels it.",
        },
        {
          _tag: "Table",
          headers: ["Mechanism", "Instance & mailbox", "Commits", "Best fit"],
          rows: [
            [
              "`invoke(Activity)`",
              "Runs outside the state tree; no mailbox",
              "Parent commits arming and final outcome only",
              "One effectful call (API request, query, file upload)",
            ],
            [
              "`Component`",
              "Folded into the host instance and mailbox",
              "Single atomic macrostep with the host",
              "Reusable subtrees that must commit or restore history together",
            ],
            [
              "`spawn(Child)`",
              "Own durable instance (`child-...`), mailbox, and timeline",
              "Independent child commits; parent commits spawn, outcome, or cancel",
              "Multi-step sub-workflows with their own states, Activities, or external commands",
            ],
          ],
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
          text: "That is a textbook `spawn()` boundary. The sanctions Activity and the manual review states belong inside `IdentityCheck`, not stuffed into `Onboarding`. `Onboarding` only needs to know that verification is running, let the applicant withdraw if they give up, and react when verification finishes.",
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
          text: 'Notice what `.as("Verification")` changes and what it leaves alone. It gives the mount its own occurrence name (`"Verification"`) and its own outcome channels (`Verification.Done`, `Verification.Error`, `Verification.Defect`), plus `.events` and `.emits` for parent-child messaging. It still runs against the single `IdentityCheckChart` registration at runtime. Two quick naming rules apply: the alias cannot be empty, cannot contain dots, and cannot reuse the chart\'s own base name (`IdentityCheckChart.as("IdentityCheck")` fails with `InvalidOccurrenceName` at compile time and `OccurrenceNameReserved` at runtime). Also, activities and children share one occurrence namespace per state, and a single occurrence object can only be mounted once in a scope (`OccurrenceMountsAtMostOnce`).',
        },
      ],
    },
    {
      id: "outcomes-and-cancellation",
      heading: "Outcomes, settling, and inside-out cancellation",
      blocks: [
        lifecycle,
        {
          _tag: "Paragraph",
          text: "Child outcomes follow the same discipline as Activity outcomes, enforced at compile time and assembly time:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`Verification.Done`",
              detail:
                "exists whenever the child can reach `State.Done` (or a completable `State.Parallel` root). It carries the decoded terminal result in `event.value`. Because `IdentityCheck` can reach `Verified`, `Onboarding` must handle `Verification.Done` unconditionally on `Verifying`, an ancestor, or a guaranteed parallel peer; leaving it out fails with `WorkOutcomeNeedsHandler`. A child whose output is `never` has no `.Done` channel.",
            },
            {
              lead: "`Verification.Error`",
              detail:
                "exists whenever the child can settle in `State.Error` or forward a modeled failure with `.escalate()`. It delivers the first modeled failure in `event.error` and the full modeled `Cause` in `event.cause`. Just like `.Done`, it requires an unconditional handler (`WorkOutcomeNeedsHandler`).",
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
          text: 'Exiting `Verifying` while `IdentityCheck` is still `Running` triggers **inside-out cancellation**. When the applicant sends `WithdrawApplication` while `RunSanctionsCheck` is in flight or while an officer has not acted on `AwaitingOfficerReview` yet, `Onboarding` transitions to `Withdrawn` and the engine sends `Cancel` down the child tree. Any running Activities inside `IdentityCheck` are interrupted, any grandchildren cancel first, `IdentityCheck` runs its exit actions, and the child commits terminal status `Cancelled` (which Motive keeps distinct from an external root `Interrupted`). Cancellation does not fire `Verification.Done`, `Verification.Error`, or `Verification.Defect` on `Onboarding`, and any later direct send to the retired child handle fails with `InstanceEnded` (`status: "cancelled"`).',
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
        },
        {
          _tag: "Paragraph",
          text: "Notice four runtime guarantees in that snippet:",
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
                'Both `StatechartEngine.layerMemory` and Cluster check immediate child registration before committing a step that arms a child. In our `Onboarding` machine, `Submitted` does not spawn anything, so you can call `onboarding.start(...)` before `IdentityCheckChart` is registered. The moment you send `BeginVerification`, the engine fails the step with `ChartNotRegistered` (`chartName: "IdentityCheck"`) before committing. `Onboarding` stays in `Submitted` at `#1` with an unchanged timeline. Register `IdentityCheckChart` (via `toLayer()` at boot or `yield* IdentityCheckChart.register(...)` dynamically) and retry `BeginVerification`, and the step commits and spawns the child cleanly. If your parent\'s initial state spawns a child immediately, then `start()` itself fails with `ChartNotRegistered` and leaves the root unborn until the child chart is registered.',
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

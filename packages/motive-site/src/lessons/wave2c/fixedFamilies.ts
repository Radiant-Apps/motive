import { explorables } from "../../demos/FixedFamiliesExplorables.js"
import { defineLesson } from "../authoring.js"

export const fixedFamilies = defineLesson({
  id: "multiplicity/fixed-families",
  title: "Fixed Families with .batch",
  pageLayout: "reference",
  examplePrefix: "fixed-families",
  deck: "Capture a fixed set of keys on state entry and collect every result in `Checks.Done`.",
  summary:
    "How .batch(name) captures a fixed roster on entry, why there is no aggregate .Error, how empty cohorts complete in the arming step, what happens on member failures, defects, or early exit, and when to choose .batch over .each.",
  keywords: [
    "batch",
    "fixed families",
    "fan-out",
    "fan-in",
    "barrier",
    "Record",
    "Exit",
    "empty batch",
    "MemberDone",
    "MemberError",
    "MemberDefect",
    "reenter",
    "DuplicateMember",
    "WorkOutcomeNeedsHandler",
    "maximumDynamicOccurrencesPerInstance",
  ],
  symbols: [
    "Activity.make",
    ".batch",
    ".each",
    ".as",
    "invoke",
    "spawn",
    "Done",
    "MemberDone",
    "MemberError",
    "MemberDefect",
    "Schema.Exit",
    "Query.each",
    "Query.option",
    ".reenter",
    ".retry",
    "Statechart.make",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [
    "InvalidOccurrenceName",
    "OccurrenceNameReserved",
    "FamilyNeedsMembership",
    "FamilyNeedsStringKey",
    "DuplicateMember",
    "KeyTooLong",
    "WorkOutcomeNeedsHandler",
    "UnsupportedControl",
    "ControlRequiresOpenFamily",
    "MicrostepLimitExceeded",
    "RecursiveDepthExceeded",
    "DynamicOccurrenceLimitExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "declare-and-run-batch",
      heading: "Declaring and running a .batch family",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Call `VerifyCheck.batch("Checks")` to run one check per key. Try `Done` on `auth`, `Fail` on `billing`, and `Die` on `search`. Then change the defect policy and run again.',
        },
        explorables.batchBarrierLab,
        {
          _tag: "Code",
          filename: "preflight.ts",
          language: "ts",
          expand: false,
          code: `import {
  Activity,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

const Abort = Schema.TaggedStruct("Abort", {})

const VerifyCheck = Activity.make("VerifyCheck", {
  input: Schema.String,
  success: Schema.String,
  error: Schema.String,
})
const Checks = VerifyCheck.batch("Checks")

const rules = Rules.of<typeof Preflight>()

class Preflight extends State.Compound<Preflight>()("Preflight", {
  items: Schema.Array(Schema.String),
}) {
  static states = States.make(() => [Checking, Reviewed, Aborted])
}

class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Checks,
      Query.gen(function* () {
        return (yield* Preflight).items.map((key) => [key, key] as const)
      }),
    ),
    on(Checks.Done, Reviewed, ({ event }) => ({ results: event.value })),
    on(Abort, Aborted),
  ])
}

class Reviewed extends State.Atomic<Reviewed>()("Reviewed", {
  results: Schema.Record(
    Schema.String,
    Schema.Exit(Schema.String, Schema.String, Schema.Defect()),
  ),
}) {}

class Aborted extends State.Atomic<Aborted>()("Aborted") {}

export const PreflightChart = Statechart.make(Preflight, {
  input: Schema.Struct({ items: Schema.Array(Schema.String) }),
  init: ({ input }) => [new Preflight(input)],
  accepts: [Abort],
})

export const PreflightLive = PreflightChart.toLayer({
  activities: {
    VerifyCheck: VerifyCheck.of(({ input }) =>
      input === "billing" ? Effect.fail("rate_limited") : Effect.succeed("ok:" + input),
    ),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const runPreflight = Effect.gen(function* () {
  const client = (yield* PreflightChart.client)(Statechart.id("rel-42"))
  yield* client.start({ items: ["auth", "billing", "search"] })
  const reviewed = PreflightChart.at(Reviewed)
  return reviewed.select()(yield* client.awaitPresent(reviewed))
}).pipe(Effect.provide(PreflightLive))`,
        },
        {
          _tag: "Paragraph",
          text: "In your state machine, supply a pure membership producer on `invoke` for an Activity or `spawn` for a child chart or forward contract. Bind the Effect handler once under the base Activity tag `VerifyCheck` in `PreflightChart.toLayer`. The same binding serves `.as`, `.batch`, and `.each` mounts. Timers support only `.as` and `.each`.",
        },
        {
          _tag: "Paragraph",
          text: "Choose a nonempty name without dots that differs from the base tag. TypeScript flags invalid literals with `InvalidOccurrenceName`. At runtime an empty or dotted name gives `InvalidOccurrenceName`, and reusing the base tag gives `OccurrenceNameReserved`.",
        },
      ],
    },
    {
      id: "membership-capture",
      heading: "How membership is captured and frozen",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every `.batch` mount requires a membership producer (`FamilyNeedsMembership` if omitted). Its return shape depends on whether the underlying Activity or child chart declares an `input` schema.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "With declared `input`.",
              detail:
                "Return a `Record<string, Input>`, a `Map<string, Input>`, or an `Iterable<readonly [string, Input]>`.",
            },
            {
              lead: "Without `input`.",
              detail:
                "Return an `Iterable<string>` of keys or a `Record<string, unknown>`. Motive ignores the record values.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Motive validates every key before committing the entry step. Non-string keys fail with `FamilyNeedsStringKey`. Duplicate keys fail with `DuplicateMember` and leave the prior snapshot intact. Keys like `""` and `"__proto__"` survive. A key whose JSON encoding exceeds 1,100 UTF-8 bytes, including quotes and escapes, fails with `KeyTooLong`. Motive sorts the roster in ascending UTF-16 code unit order.',
        },
        {
          _tag: "Paragraph",
          text: "Toggle `webhooks` while `Checking` stays active. The desired list changes, but the captured keys, inputs, and results stay fixed. Reentering with `.reenter()` captures a fresh cohort with new member refs. If you toggle once after Reset and then reenter, the ref for `auth` changes from `[1,1,1]` to `[3,1,1]`. On recovery, a durable runner restores the committed cohort and resumes only unfinished members. Completed members keep their recorded `Exit`.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Child and Activity capture order on entry",
          text: "Child `.batch` membership is captured before the mounting state's `entry()` actions run, so an `entry().send(...)` action can message newborn children immediately. Activity `.batch` membership is captured after `entry()` actions run, so an `entry().update(...)` action can seed state fields that the Activity membership producer reads.",
        },
      ],
    },
    {
      id: "aggregate-done-and-member-outcomes",
      heading: "Why there is no aggregate .Error",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When `billing` fails with `"rate_limited"`, its slot holds `Exit.fail("rate_limited")` and the batch keeps waiting for `search`. With Record in Done selected, a crash in `search` contributes `Exit.die("crash")`.',
        },
        {
          _tag: "Paragraph",
          text: "These examples each have one reason. In general, Motive records the full `Cause` as `Exit.failCause(cause)`, including failures during Resource acquisition or preparation. If a cause combines `Fail` and `Die`, handling the defect in place with `MemberDefect` or `State.defect(...)` preserves both reasons.",
        },
        {
          _tag: "Paragraph",
          text: "Once the last member settles, `Checks.Done` carries `event.value` as a `Readonly<Record<string, Exit.Exit<A, E>>>`. Every captured key has a result, regardless of finish order. Omitting unconditional coverage gives `WorkOutcomeNeedsHandler`, even for an Activity with `success: Schema.Never`. An empty cohort can still complete.",
        },
        {
          _tag: "Paragraph",
          text: 'JavaScript enumerates the result record in property order. For example, Motive captures `["", "10", "2"]` in UTF-16 code unit order, but `Object.keys(event.value)` returns `["2", "10", ""]`. Array-index keys come first in numeric order.',
        },
        {
          _tag: "Paragraph",
          text: "The per-member listeners `MemberDone`, `MemberError`, and `MemberDefect` are optional. Add targetless handlers to stream progress as individual members finish. Motive queues the last per-member signal before `Checks.Done` in the same macrostep, so the progress log updates before the transition to `Reviewed`.",
        },
        {
          _tag: "Paragraph",
          text: "Attach `.retry(Policy)` to `invoke(Checks, ...)` or `spawn(Workers, ...)` to retry modeled failures independently. The retry input producer receives `member.key` and `member.input`. Only the final outcome enters the aggregate record.",
        },
        {
          _tag: "Paragraph",
          text: "For a child batch, send keyed mail with `.send(Workers.events.Ping, ({ to }) => to(key, payload))`. Subscribe with `on(Workers.emits.Progress)` to receive `{ key, event }` in `event.payload`.",
        },
      ],
    },
    {
      id: "empty-early-exit-and-defects",
      heading: "Empty cohorts, early exit, and defects",
      blocks: [
        {
          _tag: "Table",
          headers: ["Case", "What happens to members", "Does Checks.Done fire?"],
          rows: [
            [
              "Empty membership (`[]` or `{}`)",
              "Zero members armed",
              "Yes, immediately with `{}` in the arming step itself",
            ],
            [
              "Modeled failure (`MemberError`)",
              "Stores `Exit.failCause(cause)` and keeps peers running",
              "Yes, once the last running member settles",
            ],
            [
              "Handled defect (targetless `MemberDefect` or `State.defect(...)`)",
              "Stores `Exit.failCause(cause)` and keeps peers running",
              "Yes, once the last running member settles",
            ],
            [
              "Owner exits or reenters early",
              "Cancels running members and releases their Resource grants",
              "No, the previous cohort token is no longer valid",
            ],
            [
              "Unhandled defect",
              "A committed escalation on the batch owner cancels its remaining members. A parked root can still have running peers",
              "No",
            ],
            [
              "Recursive child exceeds `maximumDepth`",
              "Refused member emits `MemberDefect` with `RecursiveDepthExceeded`",
              "No, suppressed for that pass",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "In the `Simulator`, an unhandled defect commits an escalation on the batch owner that cancels its remaining members. The same cancellation happens when the batch owner is a child machine that commits an escalation to its parent, leaving sibling child machines untouched until the parent decides. A live engine can park a root before the escalation plan commits, so parking alone does not guarantee cancellation.",
        },
        {
          _tag: "Paragraph",
          text: "An empty `.batch` completes in the same macrostep that armed it. An unguarded `on(Checks.Done, Checking).reenter()` can loop immediately until Motive aborts the step at the 256-microstep limit with `MicrostepLimitExceeded`. When draining a queue in batches, guard reentry on remaining work and route the empty fallback to a terminal or idle state.",
        },
      ],
    },
    {
      id: "batch-vs-each",
      heading: "Choosing .batch vs. .each, reading progress, and limits",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Pick `.batch(name)` when the cohort is fixed at entry and you want to join every result. Pick `.each(name)` when keys arrive and leave while the state stays active.",
        },
        {
          _tag: "Table",
          headers: ["Mode", "Works on", "When keys are captured", "Completion channel", "Best fit"],
          rows: [
            [
              "`.as(name)`",
              "Activity, Timer, Child",
              "One fixed slot at declaration",
              "`Done` (required when reachable)",
              "Named concurrent slots like `Hero` and `Thumbnail`",
            ],
            [
              "`.batch(name)`",
              "Activity, Child",
              "Once on state entry or `.reenter()`",
              "Aggregate `Done` with `Record<string, Exit>`",
              "Fan-out/fan-in cohorts with a join barrier",
            ],
            [
              "`.each(name)`",
              "Activity, Timer, Child",
              "On entry and at macrostep stabilization",
              "`Settled` and `Empty` instead of aggregate `Done`",
              "Long-lived rosters that grow, shrink, or shift in place",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Per-member `.restart(F, key)` and `.cancel(F, key)` belong to open `.each` Activity and Timer families. A batch control gives `UnsupportedControl` at chart check. The runtime guard is `ControlRequiresOpenFamily`. For a batch, use `.retry(...)` for individual members or leave and reenter the state.",
        },
        {
          _tag: "Paragraph",
          text: "To read in-flight progress, use `yield* Checks` or `Query.each(Checks)` where `Checking` is provably active. From a parent like `Preflight`, use `Query.option(Checks)`. Each key maps to `{ ref, exit: Option<Exit<A, E>> }`, with `Option.none()` while running and `Option.some(exit)` once settled. A member that produces a Resource can already expose `Some(exit)` while `Publishing`. Aggregate `Done` waits for publication to finish. The outer option becomes `None` when the family unmounts.",
        },
        {
          _tag: "Paragraph",
          text: "Keyed members across all `.batch` and `.each` mounts on one instance share `maximumDynamicOccurrencesPerInstance`. The default is 4,096, configurable on `StatechartEngine.layerMemoryWith` and in cluster options. Adding members beyond that cap aborts the step before commit with `DynamicOccurrenceLimitExceeded`.",
        },
        {
          _tag: "Paragraph",
          text: "See [Membership Epochs](/docs/multiplicity/membership-epochs) for bounded queues, [Dynamic Families with .each](/docs/multiplicity/dynamic-families) for live membership, and [Member Outcomes and Aggregate Barriers](/docs/multiplicity/member-outcomes-and-aggregate-barriers) for keyed mail and barrier inspection.",
        },
      ],
    },
  ],
})

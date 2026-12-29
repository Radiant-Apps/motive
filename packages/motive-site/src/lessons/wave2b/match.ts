import { matchExplorables } from "../../demos/MatchExplorables.js"
import { defineLesson } from "../authoring.js"

export const match = defineLesson({
  id: "events-and-transitions/match",
  title: "match",
  pageLayout: "reference",
  examplePrefix: "match",
  deck: "Branch exhaustively on a single trigger with .tag() union subtraction, ordered .when() guards, State.done outcome tuples, and an .orElse() or .exhaustive() close.",
  summary:
    "When to use match instead of separate guarded on() edges, how .tag() narrows unions down to .exhaustive(), why ResourceUnavailable and ResourcePublicationRefused appear on Activity.Error, and how Parallel State.done outcome tuples pin regions.",
  keywords: [
    "match",
    "tag subtraction",
    "exhaustive",
    "orElse",
    "ResourceUnavailable",
    "ResourcePublicationRefused",
    "State.done",
    "outcome tuples",
    "region pin",
    "precedence",
  ],
  symbols: [
    "match.tag",
    "match.when",
    ".orElse",
    ".exhaustive",
    "State.done",
    "Resource.Unavailable",
    "Resource.PublicationRefused",
    "Guard.active",
    "event.value",
    "event.error",
    "event.cause",
  ],
  diagnostics: [
    "MatchMustBeExhaustive",
    "BranchesMustBeTotal",
    "UnknownMatchTag",
    "DuplicateMatchTag",
    "GuardNotAllowed",
    "OutcomeNeedsRegionPin",
    "OutcomeMustBelongToRegion",
    "RegionClaimedTwice",
    "StateDonePatternRequired",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "match-vs-guarded-edges",
      heading: "When to use match instead of separate guarded edges",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Separate `on(Trigger, Target).when(...)` edges let a state decline a trigger when every guard returns `false`, leaving an ancestor state or an enabled parallel peer to handle it, or returning `Refused` when no enabled handler exists anywhere. Use `on(Trigger, ({ match }) => ...)` when the current state owns the decision and must resolve every case in one ordered table. Because `match` must close with `.exhaustive()` or `.orElse(...)`, it short-circuits on the first winning arm and satisfies total coverage on required channels such as `Activity.Done`, `Activity.Error`, `Timer.Done`, `Child.Done`, `Child.Error`, and `State.done(...)`.",
        },
        {
          _tag: "Table",
          headers: ["Case", "Separate `on(E).when(...)` edges", "Single `on(E, ({ match }) => ...)` block"],
          rows: [
            [
              "Every condition is `false`",
              "Declines the trigger: an ancestor or enabled parallel peer may still handle it, or the step returns `Refused` (no commit).",
              "Impossible: must close with `.exhaustive()` or `.orElse(...)`, always `Handled`.",
            ],
            [
              "Required channels (`Activity.Error`, `State.done`, `Timer.Done`)",
              "Cannot prove coverage unless an unguarded fallback exists.",
              "Counts as a single total handler.",
            ],
            [
              "Union narrowing across branches",
              "Each edge sees the full union again; you repeat negated checks.",
              "`.tag(...)` subtracts handled cases from every later `.tag(...)`, `.when(...)`, and `.orElse(...)`.",
            ],
            [
              "Parallel `State.done` outcome tuples",
              "Not supported on plain `.when(...)`.",
              "Supported via `match.when([[Region, Outcome], ...], ...)`.",
            ],
            [
              "Guard proof (`Guard.active(S)`)",
              "Applies only to actions chained after `.when(...)`; earlier actions and the edge's destination producer do not receive it.",
              "Applies to that arm's builder (producer and actions) and never leaks into later arms or `.orElse(...)`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep separate `on(Trigger, Target).when(...)` edges when declining a command is the intended contract, such as refusing a stale `SubmitDecision` without advancing sequence. Inside a `match` arm, `then` can transition (`then(Target, producer)`), stay in place (`then()`), run targetless actions (such as `.update(...)`, `.emit(...)`, or `.raise(...)`), or forward a failure untouched (`then.escalate()`). Eventless `always(({ match }) => ...)` follows the same first-match order using `.when(...)` and a target-bearing `.orElse(...)`.",
        },
      ],
    },
    {
      id: "tag-subtraction-and-exhaustive",
      heading: "How .tag() narrows unions down to .exhaustive()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`match.tag(...)` works on supported `match` triggers whose decoded payload is a discriminated union with a required literal `_tag` on every case: a tuple of events like `on([Show, Hide], ...)`, a `Schema.TaggedUnion`, a `Namespace`, `State.done(Compound)` / `State.error(Compound)` (matching on `event.value._tag` or `event.error._tag`), and `Activity` or `Child` `Done` / `Error` channels (also matching on `event.value._tag` or `event.error._tag`). Passing a plain `Schema.Union([A, B])` directly to `on(...)` selects the `.except(...)` complement builder rather than `match`.",
        },
        {
          _tag: "Paragraph",
          text: 'At the type level, `Match` tracks the remaining unhandled tag union (`Remaining`). Calling `.tag("CardDeclined", ...)` narrows `event` (or `event.error` / `event.value`) inside that arm to `"CardDeclined"` and subtracts `"CardDeclined"` from `Remaining` for every later `.tag(...)`, `.when(...)`, and `.orElse(...)`. Passing a tuple of two or more distinct tags like `.tag(["Timeout", "RateLimited"], ...)` handles both in one arm and subtracts both. Once `Remaining` reaches `never`, `.exhaustive()` becomes callable. Leave a tag unhandled and TypeScript rejects `.exhaustive()` right at the call site with `MatchMustBeExhaustive<"MissingTag">`.',
        },
        matchExplorables.errorArms,
        {
          _tag: "List",
          items: [
            {
              lead: "Single structs with literal unions:",
              detail:
                'A struct like `Schema.Struct({ _tag: Schema.Literals(["Offline", "Declined"]), code: Schema.Int })` distributes cleanly across `.tag(...)`. Matching `"Declined"` narrows `event.error._tag` to `"Declined"` in that arm and leaves `"Offline"` in the remainder.',
            },
            {
              lead: "Runtime tag variables:",
              detail:
                'If you pass a union variable `choice: "Offline" | "Declined"` to `.tag(choice, ...)`, the arm accepts either case, but Motive subtracts only statically guaranteed literal labels from `Remaining`. That keeps the unchosen label present in `.orElse(...)` instead of unsoundly erasing it.',
            },
            {
              lead: "Decoded Schema AST verification:",
              detail:
                "TypeScript is not the only checker. At assembly time, `Statechart.make` walks the decoded Schema AST for every union member and checks that `_tag` is a required string literal. With `.exhaustive()`, an optional `_tag` or an opaque `Schema.declare(...)` fails with `MatchMustBeExhaustive`, and an unrecognized label fails `UnknownMatchTag`. You can still match opaque payloads with `.when(...)` and `.orElse(...)`.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "event.cause stays full on Activity.Error",
          text: "Narrowing `event.error` with `.tag(...)` narrows only the first modeled error value. `event.cause` still carries the full `Cause` of the failure union, so logging it or forwarding it with `then.escalate()` preserves the complete failure record.",
        },
      ],
    },
    {
      id: "resource-errors-on-activity-error",
      heading: "Why Resource errors show up inside Activity.Error",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'The first time you attach a `Resource` to an `Activity`, `.exhaustive()` surprises you: you declare `error: Schema.Union([InvalidMarkup, RateLimited])` (or omit `error` altogether), wire up `on(Publish.Error, ({ match }) => ... .exhaustive())`, and TypeScript rejects `.exhaustive()` with `MatchMustBeExhaustive<"Unreadable" | "Conflict" | "ResourceUnavailable" | "ResourcePublicationRefused">`.',
        },
        {
          _tag: "Paragraph",
          text: "Nothing went wrong with inference. When `Activity.make` builds an Activity's failure type (`Activity.FailureSchemas`), it scans `input`, `success`, and `error` for `Resource.Input` and `Resource.Output` markers and widens `Activity.Error` automatically:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Every `R.Input` marker",
              detail:
                'adds `R`\'s declared `acquisitionError` (if any) plus `Resource.Unavailable(R)` (`_tag: "ResourceUnavailable"`, carrying `{ resource, key, permits, path, reason }` where `reason` is `"Busy" | "ExceedsCapacity" | "Expired" | "Unauthorized" | "Closed"`).',
            },
            {
              lead: "Every `R.Output` marker",
              detail:
                'adds `R`\'s declared `preparationError` (if any) plus `Resource.PublicationRefused(R)` (`_tag: "ResourcePublicationRefused"`, carrying `{ resource, reason }` where `reason` is `"Unauthorized" | "Closed"`).',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Those failures happen before your handler runs (admission, capacity, attenuation, expiration, output authorization, or `acquire`) or after your handler returns material (`prepare`). Modeling them directly in `Activity.Error` means the state machine decides whether a busy pool, an expired key, a revision conflict, or a refused publication should retry, block for operator review, or degrade, instead of throwing an untyped runtime defect. Once you handle all of them explicitly with `.tag(...)` (individually or grouped in a tuple like `.tag(["ResourceUnavailable", "ResourcePublicationRefused"], ...)`), `.exhaustive()` compiles cleanly and `Statechart.make` verifies the entire finite error domain.',
        },
        {
          _tag: "Code",
          filename: "match-resource-errors.ts",
          language: "ts",
          expand: false,
          code: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const InvalidMarkup = Schema.TaggedStruct("InvalidMarkup", { line: Schema.Int })
const RateLimited = Schema.TaggedStruct("RateLimited", { retryAfterSec: Schema.Int })
const Unreadable = Schema.TaggedStruct("Unreadable", { key: Schema.String })
const Conflict = Schema.TaggedStruct("Conflict", { at: Schema.Int })
const Begin = Schema.TaggedStruct("Begin", { key: Schema.String })

const Draft = Resource.make("Draft", {
  key: Schema.String,
  resource: Schema.String,
  acquisitionError: Unreadable,
})

const Archive = Resource.make("Archive", {
  key: Schema.String,
  resource: Schema.String,
  material: Schema.String,
  preparationError: Conflict,
})

const Publish = Activity.make("Publish", {
  input: Schema.Struct({ draft: Draft.Input }),
  success: Schema.Struct({ revision: Archive.Output }),
  error: Schema.Union([InvalidMarkup, RateLimited]),
})

const rules = Rules.of<typeof Publisher>()

class Publisher extends State.Compound<Publisher>()("Publisher") {
  static states = States.make(() => [Idle, Publishing, Published, NeedsEdit, InfraBlocked, ManualReview])
  static rules = rules(this, ({ provide }) => [
    provide(Draft, { capacity: 1 }),
    provide(Archive),
  ])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Begin, Publishing, ({ event }) => ({ key: event.key })),
  ])
}

class Publishing extends State.Atomic<Publishing>()("Publishing", { key: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Publish, ({ state }) => ({ draft: Draft.acquire(state.key) })),
    on(Publish.Done, Published, ({ event }) => ({ revision: event.value.revision })),
    on(Publish.Error, ({ match }) =>
      match
        .tag("InvalidMarkup", (then) =>
          then(NeedsEdit, ({ event }) => ({ detail: "line " + event.error.line })),
        )
        .tag(["ResourceUnavailable", "ResourcePublicationRefused"], (then) =>
          then(InfraBlocked, ({ event }) => ({
            resource: event.error.resource,
            reason: event.error.reason,
          })),
        )
        .tag(["RateLimited", "Unreadable", "Conflict"], (then) =>
          then(ManualReview, ({ event }) => ({ tag: event.error._tag })),
        )
        .exhaustive(),
    ),
  ])
}

class Published extends State.Done<Published>()("Published", Schema.Struct({ revision: Schema.String })) {}
class NeedsEdit extends State.Atomic<NeedsEdit>()("NeedsEdit", { detail: Schema.String }) {}
class InfraBlocked extends State.Atomic<InfraBlocked>()("InfraBlocked", {
  resource: Schema.String,
  reason: Schema.String,
}) {}
class ManualReview extends State.Atomic<ManualReview>()("ManualReview", { tag: Schema.String }) {}

export const PublisherChart = Statechart.make(Publisher, { accepts: [Begin] })`,
          caption:
            "`Publish` declares only `InvalidMarkup | RateLimited`, yet `Publish.Error` carries six tags because `Draft.Input` adds `Unreadable | ResourceUnavailable` and `Archive.Output` adds `Conflict | ResourcePublicationRefused`. Every tag is accounted for before `.exhaustive()`.",
        },
      ],
    },
    {
      id: "parallel-state-done-tuples",
      heading: "How Parallel State.done outcome tuples work",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`State.done(...)` is the one trigger that supports state-outcome patterns inside `match.when(...)`. On a `Compound` state with multiple `Done` children (for example `Approved` and `AutoApproved`), `match.when(Approved, (then) => ...)` checks that `Approved` was the settling leaf and narrows `event.value` directly to `Approved`'s result type. On a `Parallel` state, completion fires only once every region settles into a `Done` or `Error` leaf (even if one or more regions failed), and `event.value` is a record mapping each direct region tag to an `Exit.Exit<RegionSuccess, RegionFailure>`.",
        },
        {
          _tag: "Paragraph",
          text: "On `on(State.done(ParallelState), ({ match }) => ...)`, pass a nonempty tuple to `match.when([...], (then) => ...)` naming the terminal leaves you want that arm to match:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Unique outcome shapes can be named directly:",
              detail:
                "If only one region can produce `PaymentCaptured`, `match.when([PaymentCaptured], ...)` resolves that region automatically.",
            },
            {
              lead: "Identical outcome shapes require region pins:",
              detail:
                'When two regions can produce the same result shape, such as two placements of the same `Review` component (`Legal` and `Editorial`) or two void `Done` leaves, TypeScript rejects `[Legal.Approved]` with `OutcomeNeedsRegionPin<"Legal" | "Editorial">`. Pin each ambiguous leaf as a `[Region, Outcome]` pair: `[[Legal, Legal.Approved], [Editorial, Editorial.Approved]]`.',
            },
            {
              lead: "Partial tuples narrow only the claimed regions:",
              detail:
                "You do not have to claim every region on every arm. Claiming `[[Legal, Legal.Rejected]]` matches whenever `Legal` finished in `Legal.Rejected` regardless of how `Editorial` finished. Inside that arm, `event.value.Legal` is narrowed to `Exit.Failure<never, string>`, while `event.value.Editorial` stays `Exit.Exit<string, string>`. Claiming both regions narrows both keys so you can read `event.value.Legal.value` and `event.value.Editorial.value` directly without calling `Exit.isSuccess`.",
            },
            {
              lead: "Order decides overlap, and `.orElse(...)` closes the match:",
              detail:
                "If both `Legal` and `Editorial` reject, whichever partial-tuple arm comes first wins. Because outcome tuples are structural state checks rather than `.tag(...)` subtractions, a `State.done(Parallel)` match always closes with `.orElse(...)` rather than `.exhaustive()`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both TypeScript and `Statechart.make` check outcome patterns against the enclosing `Parallel` regions so duplicate region claims or mismatched outcomes fail before runtime.",
        },
        matchExplorables.parallelJoin,
        {
          _tag: "Code",
          filename: "match-parallel-done.ts",
          language: "ts",
          expand: false,
          code: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Option, Schema } from "effect"

const Approve = Schema.TaggedStruct("Approve", { note: Schema.String })
const Reject = Schema.TaggedStruct("Reject", { reason: Schema.String })

const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve, Reject]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved, Rejected])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [
      on(events.Approve, Approved, ({ event }) => event.note),
      on(events.Reject, Rejected, ({ event }) => event.reason),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved", Schema.String) {}
  class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
  return Review
})

const rules = Rules.of<typeof ReleaseGate>()

class ReleaseGate extends State.Compound<ReleaseGate>()("ReleaseGate") {
  static states = States.make(() => [Reviewing, Ship, LegalHold, EditorialRework])
  static rules = rules(this, ({ on }) => [
    on(State.done(Reviewing), ({ match }) =>
      match
        // Both placements have identical result shapes, so pin each [Region, Outcome].
        .when(
          [
            [Legal, Legal.Approved],
            [Editorial, Editorial.Approved],
          ],
          (then) =>
            then(Ship, ({ event }) => ({
              legal: event.value.Legal.value,
              editorial: event.value.Editorial.value,
            })),
        )
        // Partial tuple: matches whenever Legal rejected, even if Editorial also rejected.
        .when([[Legal, Legal.Rejected]], (then) =>
          then(LegalHold, ({ event }) => ({
            reason: Option.getOrElse(Cause.findErrorOption(event.value.Legal.cause), () => "rejected"),
          })),
        )
        .when([[Editorial, Editorial.Rejected]], (then) =>
          then(EditorialRework, ({ event }) => ({
            reason: Option.getOrElse(
              Cause.findErrorOption(event.value.Editorial.cause),
              () => "rejected",
            ),
          })),
        )
        .orElse((then) => then(LegalHold, () => ({ reason: "unexpected" }))),
    ),
  ])
}

class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial])
}

class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
class Ship extends State.Done<Ship>()("Ship", Schema.Struct({ legal: Schema.String, editorial: Schema.String })) {}
class LegalHold extends State.Atomic<LegalHold>()("LegalHold", { reason: Schema.String }) {}
class EditorialRework extends State.Atomic<EditorialRework>()("EditorialRework", { reason: Schema.String }) {}

export const ReleaseGateChart = Statechart.make(ReleaseGate, {
  accepts: [
    Legal.events.Approve,
    Legal.events.Reject,
    Editorial.events.Approve,
    Editorial.events.Reject,
  ],
})`,
          caption:
            "Because `Legal` and `Editorial` are placements of the same `Review` component, `[Legal.Approved]` alone is rejected with `OutcomeNeedsRegionPin`. Pinning `[[Legal, Legal.Approved], [Editorial, Editorial.Approved]]` narrows both `Exit`s to `Exit.Success<string>`, while the partial tuple `[[Legal, Legal.Rejected]]` gives `Legal` precedence when both regions reject.",
        },
      ],
    },
    {
      id: "diagnostics-and-siblings",
      heading: "Diagnostics and related branching forms",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "Cause and fix"],
          rows: [
            [
              "`MatchMustBeExhaustive`",
              "Type & assembly",
              "Unhandled tags remain on `.exhaustive()`, or a union member lacks a required literal `_tag` in its decoded Schema AST. Handle the named tags with `.tag(...)` or close with `.orElse(...)`.",
            ],
            [
              "`BranchesMustBeTotal`",
              "Assembly (TypeScript checks builder closing)",
              "A `match` was left unclosed without `.exhaustive()` or `.orElse(...)`, placed a fallback before another arm, or declared a second fallback.",
            ],
            [
              "`DuplicateMatchTag` / `UnknownMatchTag`",
              "Assembly (TypeScript checks `AllowedLabels` / `DuplicateDeclaration`)",
              "A tag appeared in two `.tag(...)` arms, repeated inside a tag tuple, or does not belong to the trigger's decoded domain.",
            ],
            [
              "`GuardNotAllowed`",
              "Assembly (TypeScript forbids the method)",
              "Attached `.when(...)` to a `then(...)` arm builder, combined `.tag(...)` with a guard, or guarded an `.orElse(...)` fallback.",
            ],
            [
              "`OutcomeNeedsRegionPin`",
              "Type",
              "An unpinned outcome leaf in `State.done(Parallel)` matches the result shape of two or more regions. Rewrite as `[Region, Outcome]`.",
            ],
            [
              "`OutcomeMustBelongToRegion`",
              "Type & assembly",
              "Named a state that is not a direct `Done` or `Error` child of the pinned direct region (for example `[Legal, Editorial.Approved]`).",
            ],
            [
              "`RegionClaimedTwice`",
              "Type & assembly",
              "Listed the same direct region more than once in one outcome tuple.",
            ],
            [
              "`StateDonePatternRequired`",
              "Assembly (tuples); TypeScript rejects classes and tuples",
              "Passed an outcome class or tuple to `match.when(...)` on a trigger other than `State.done(...)` (including `State.error(...)`).",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two sibling forms cover the cases around `match`: use [Guards](/docs/events-and-transitions/guards) with `Guard.active(...)` inside `match.when(...)` when an arm needs a strict `Query` proof on a conditionally active child, and use `on(Schema.Union([A, B, C]), Target).except([A], producer)` when you want a single complement rule across the chart's entire incoming alphabet excluding specific sibling edges. See also [Activity.Error](/docs/side-effects/activity-error) and [Parallel States](/docs/state-modeling/parallel-states).",
        },
      ],
    },
  ],
})

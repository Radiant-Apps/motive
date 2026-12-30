import { comparatorLab, gateLab } from "../../demos/childError/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import collapse from "./charts/error01.js"
import forward from "./charts/error02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "child-charts/child-error",
  title: "Child.Error",
  pageLayout: "reference",
  examplePrefix: "child-error",
  deck: "When a child state machine fails with a modeled error, its parent hears about it on `Site.Error` with both `event.error` and the full `event.cause`. Whether secondary reasons survive depends on whether the child enters `State.Error` or forwards the `Cause` with `.escalate()`.",
  summary:
    "Compare collapsing, translating, and escalating multi-reason child failures side by side, see how `Statechart.BoundaryFailure` shapes `Site.Error`, and trace where modeled failures stop and `Child.Defect` takes over.",
  keywords: [
    "Publication",
    "RenderJob",
    "Renderer",
    "Renderer.Defect",
    "MissingAsset",
    "translation",
    "Cause",
    "escalation",
    "interruption",
    "cancellation",
  ],
  symbols: [
    "State.Error",
    "Renderer.Error",
    "Schema.Cause",
    "Statechart.BoundaryFailure",
    ".escalate",
    "chart.error",
    "chart.boundaryError",
    "State.error",
    "MemberError",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "EscalationCannotHaveTarget",
    "EscalationMustBeOnlyAction",
    "EscalationRequiresCause",
    "ListenerNeedsProducer",
    "ChildInterruptedWithoutCancellation",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "collapse-or-escalate",
      headingAlias: "beat-1",
      heading: "What happens to a multi-reason failure at the child boundary",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose your `Publication` state machine [spawns](/docs/child-charts/child-charts-and-spawn) a `RenderJob` child under the slot name `Renderer`, and inside `RenderJob` an Activity called `RenderEdition` fails. In Effect, a failure is not always a single value. `RenderEdition` might check every graphic on the page in parallel and reject with a `Cause` holding two modeled `Fail` reasons: `MissingAsset("cover.svg")` and `MissingAsset("map.png")`.',
        },
        {
          _tag: "Paragraph",
          text: "Before `Publication` ever hears about that failure, `RenderJob` has to decide what crosses the child boundary.",
        },
        {
          _tag: "Paragraph",
          text: "Click **Fail RenderEdition** in the stage below to feed that exact `Cause` into a separate real `RenderJob` state machine for each path at the same time, then click **Deliver to Publication** to watch the outcome cross into each parent.",
        },
        comparatorLab,
        {
          _tag: "Paragraph",
          text: 'Look closely at what happened to `"map.png"` across the lanes:',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "When the child copies `event.error` into `State.Error`",
              detail:
                '`State.Error` is a terminal leaf whose single field is `error`. When `RenderJob` enters `RenderFailed` with `({ event }) => event.error`, Motive settles the child root with `Exit.fail(state.error)`. That builds a brand-new `Cause` with one `Fail` reason (`MissingAsset("cover.svg")`) and commits child status `Error`. The second reason (`"map.png"`) was dropped inside the child before `Publication` ever ran. Even if `Publication` saves `event.cause`, it can only save what crossed the boundary.',
            },
            {
              lead: "When the child maps `event.cause` into a domain `State.Error`",
              detail:
                'Sometimes you do not want the parent coupled to an internal Activity\'s raw failure list. You can inspect `event.cause.reasons` inside the child\'s transition producer, pull out every `MissingAsset` with `Cause.isFailReason`, and enter a domain `State.Error` like `AssetAuditFailed({ files: ["cover.svg", "map.png"] })`. The child still commits `Error` with one `Fail` reason, and nothing was lost by accident because the child intentionally summarized the failure into its own contract.',
            },
            {
              lead: "When the child calls `.escalate()`",
              detail:
                'Calling `on(RenderEdition.Error).escalate()` skips `State.Error` altogether. The child commits status `Escalated` with the incoming `Cause` untouched, so both `Fail(MissingAsset("cover.svg"))` and `Fail(MissingAsset("map.png"))` arrive in `Publication`\'s `event.cause` in their original order.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Here is the compact shape of the translating path on `RenderJob` and the receiving handler on `Publication`:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "translate.ts",
          foldLabel: "Full example",
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", {
  file: Schema.NonEmptyString,
})

export const AssetAuditFailed = Schema.TaggedStruct("AssetAuditFailed", {
  files: Schema.Array(Schema.NonEmptyString),
})

export const RenderResult = Schema.Struct({
  artifact: Schema.NonEmptyString,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})

export const RenderEdition = Activity.make("RenderEdition", {
  success: RenderResult,
  error: MissingAsset,
})

const renderRules = Rules.of<typeof RenderJob>()

export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}

export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = renderRules(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
    on(RenderEdition.Error, RenderFailed, ({ event }) =>
      AssetAuditFailed.make({
        files: event.cause.reasons
          .filter(Cause.isFailReason)
          .map((reason) => reason.error.file),
      }),
    ),
  ])
}

export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", AssetAuditFailed) {}

export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const pubRules = Rules.of<typeof Publication>()

export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, NeedsRevision])
}

export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = pubRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done),
    on(Renderer.Error, NeedsRevision, ({ event }) => ({
      error: event.error,
      cause: event.cause,
    })),
  ])
}

export class NeedsRevision extends State.Atomic<NeedsRevision>()("NeedsRevision", {
  error: AssetAuditFailed,
  cause: Schema.Cause(AssetAuditFailed, Schema.Defect()),
}) {}

export const PublicationChart = Statechart.make(Publication)`,
          excerpt:
            "on(RenderEdition.Error, RenderFailed, ({ event }) =>\n  AssetAuditFailed.make({\n    files: event.cause.reasons\n      .filter(Cause.isFailReason)\n      .map((reason) => reason.error.file),\n  }),\n),",
        },
        {
          _tag: "Paragraph",
          text: "Notice how `Publication` reacts once `Renderer.Error` arrives, and toggle the parent handler lever in the stage above to watch the `Renderer` slot:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Targetless handler (`on(Renderer.Error)`)",
              detail:
                "`Publication` stays in `Preparing`. The `Renderer` slot flips from `Running` to `Settled` and retains the child's terminal `Exit.failCause(...)` record until `Preparing` exits.",
            },
            {
              lead: "Transitioning out (`on(Renderer.Error, NeedsRevision, ({ event }) => ...)`)",
              detail:
                "`Publication` exits `Preparing`, retires the `Renderer` slot, and copies whatever you need onto `NeedsRevision`. If you want to keep the full failure `Cause` on `NeedsRevision`, declare the field with `Schema.Cause(ErrorSchema, Schema.Defect())`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Either way, the child's terminal commit and the parent's `Renderer.Error` commit are separate steps on separate timelines. Inspecting the child's own snapshot still shows its terminal `Error` or `Escalated` state after `Publication` has moved on.",
        },
      ],
    },
    {
      id: "escalate-intact",
      headingAlias: "beat-2",
      heading: "Forwarding the original Cause with .escalate()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Sometimes the child has no business summarizing or rewriting an error. A quota error, an upstream rate limit, or a multi-asset failure might belong directly to the parent's recovery policy. That is what `.escalate()` is for.",
        },
        {
          _tag: "Paragraph",
          text: "You can attach `.escalate()` directly to an error rule, guard it with `.when(...)`, or use `then.escalate()` inside `match.tag(...)` so the child translates the failures it owns and forwards the rest untouched:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "escalate.ts",
          foldLabel: "Full example",
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", {
  file: Schema.NonEmptyString,
})

export const QuotaExceeded = Schema.TaggedStruct("QuotaExceeded", {
  limit: Schema.Int,
})

export const RenderEditionError = Schema.Union([MissingAsset, QuotaExceeded])

export const RenderResult = Schema.Struct({
  artifact: Schema.NonEmptyString,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})

export const RenderEdition = Activity.make("RenderEdition", {
  success: RenderResult,
  error: RenderEditionError,
})

const renderRules = Rules.of<typeof RenderJob>()

export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}

export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = renderRules(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
    on(RenderEdition.Error, ({ match }) =>
      match
        .tag("MissingAsset", (then) => then(RenderFailed, ({ event }) => event.error))
        .tag("QuotaExceeded", (then) => then.escalate())
        .exhaustive(),
    ),
  ])
}

export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}

export const RenderJobChart = Statechart.make(RenderJob)

// Covers both RenderFailed (MissingAsset) and the escalated RenderEditionError union.
export type RenderFailure = Statechart.BoundaryFailure<typeof RenderJob>

const Renderer = RenderJobChart.as("Renderer")
const pubRules = Rules.of<typeof Publication>()

export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, NeedsRevision])
}

export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = pubRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done),
    on(Renderer.Error, NeedsRevision, ({ event }) => ({
      error: event.error,
      cause: event.cause,
    })),
  ])
}

export class NeedsRevision extends State.Atomic<NeedsRevision>()("NeedsRevision", {
  error: RenderEditionError,
  cause: Schema.Cause(RenderEditionError, Schema.Defect()),
}) {}

export const PublicationChart = Statechart.make(Publication)`,
          excerpt:
            'on(RenderEdition.Error, ({ match }) =>\n  match\n    .tag("MissingAsset", (then) => then(RenderFailed, ({ event }) => event.error))\n    .tag("QuotaExceeded", (then) => then.escalate())\n    .exhaustive(),\n),',
        },
        {
          _tag: "Paragraph",
          text: "What `.escalate()` actually does at runtime and in the type system:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Escalation ends the step immediately.",
              detail:
                "If any winning edge in a microstep calls `.escalate()`, Motive runs terminal exit actions inside out in place of all winning transition actions and targets for that microstep, then commits status `Escalated` with the incoming `Cause`.",
            },
            {
              lead: "`.escalate()` stands alone.",
              detail:
                "You cannot pair `.escalate()` with a target state (`EscalationCannotHaveTarget`) or chain other actions like `.emit()` or `.update()` alongside it (`EscalationMustBeOnlyAction` at compile time, `EscalationRequiresCause` at assembly). It only works on cause-bearing triggers (`Error`, `Defect`, `MemberError`, `MemberDefect`, `State.error(S)`, and `State.defect(scope)`).",
            },
            {
              lead: "`event.error` narrows in `match.tag(...)`, while `event.cause` stays wide.",
              detail:
                'Matching `.tag("QuotaExceeded", ...)` checks `event.error._tag`, which is the first `Fail` reason in the `Cause`. A secondary `Fail` reason in that same `Cause` can still be a `MissingAsset`, so TypeScript narrows `event.error` to `QuotaExceeded` while keeping `event.cause` typed over the full union, and `then.escalate()` adds the full `RenderEditionError` schema to `RenderJob`\'s boundary error contract.',
            },
            {
              lead: "Escalating a nested `State.error(Sub)` forwards `Sub`'s replacement cause.",
              detail:
                "If an inner compound state enters its own `State.Error` with a replacement value and an enclosing state listens with `on(State.error(Sub)).escalate()`, Motive escalates `Sub`'s single replacement `Cause.fail(...)`. It does not reach back past `Sub` to an earlier Activity cause that `Sub` already translated. Toggle the source failure lever in the stage above to see that happen directly.",
            },
          ],
        },
      ],
    },
    {
      id: "boundary-failure",
      heading: "What survives across the child error channel",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every child state machine exposes both `chart.error` and `chart.boundaryError`, and telling them apart avoids surprises when you wire a parent or a forward contract:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`chart.error`",
              detail:
                "describes only direct root `State.Error` leaves. If a child state machine has no root `State.Error` and only forwards an Activity error with `on(RenderEdition.Error).escalate()`, `chart.error` is `Schema.Never`.",
            },
            {
              lead: "`chart.boundaryError`",
              detail:
                "(and the type helper `Statechart.BoundaryFailure<typeof Root>`) unions direct root `State.Error` payloads with every modeled error schema forwarded out of the child by `.escalate()`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "`chart.boundaryError` is the schema that governs the parent boundary:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Channel existence",
              detail:
                "`Renderer.Error` exists on a singular child (and `Workers.MemberError` on a `.batch` or `.each` child family) if and only if `chart.boundaryError` is not `Schema.Never`. A child with no root `State.Error` and no escalated modeled errors has no `.Error` channel at all.",
            },
            {
              lead: "Forward contracts",
              detail:
                "When you declare a forward interface with `Statechart.contract({ name, output, error })`, closing the contract checks `error` against `chart.boundaryError`, not `chart.error`.",
            },
            {
              lead: "Required parent coverage",
              detail:
                "Whenever `Renderer.Error` exists on a singular child, or `Workers.MemberError` exists on an `.each` family, `Statechart.make` requires a guaranteed unconditional handler on the mounting state, an ancestor, or a guaranteed parallel peer. Leaving it unhandled or covering it only with a `.when(...)` guard fails assembly with `WorkOutcomeNeedsHandler`. Use `.orElse(...)` or `.exhaustive()` on a `match`, or add an unguarded fallback rule. On a `.batch` family, `MemberError` is optional because the required aggregate `Done` channel delivers every member's `Exit` (successes and failures alike) in `event.value`.",
            },
            {
              lead: "Schema round-trip per `Fail` reason",
              detail:
                "When the child finishes with `Error` or `Escalated` and its `Cause` has no `Die` reasons, the engine encodes every `Fail` reason with the child's `boundaryError` schema and decodes it with the parent's child contract error schema, preserving order and duplicates.",
            },
          ],
        },
      ],
    },
    {
      id: "error-vs-defect",
      heading: "Where modeled failures stop and Child.Defect takes over",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'It is tempting to assume that `Renderer.Error` catches "anything that went wrong in the child." Motive keeps a strict line between modeled failures and defects, and the engine checks the whole `Cause` before choosing a channel.',
        },
        {
          _tag: "Paragraph",
          text: "Test each child ending in the gate below to see which parent channel fires and whether `spawn(Renderer).retry(...)` would get a turn:",
        },
        gateLab,
        {
          _tag: "Paragraph",
          text: "The routing rule inside the engine is exact:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Modeled `Fail` reasons with no `Die` → `Renderer.Error`.",
              detail:
                "If the child's `Cause` contains at least one `Fail` reason and `Cause.hasDies(cause)` is false, the failure stays on the modeled error track. If the parent attached `spawn(Renderer).retry(RetryPolicy)`, the retry policy runs here. Once retries exhaust, the last `Cause` arrives on `Renderer.Error`. Even if an `Interrupt` reason sits alongside a `Fail` reason (with no `Die`), the `Fail` reason still routes to `Renderer.Error` with the full `Cause` intact.",
            },
            {
              lead: "Any `Die` anywhere in the `Cause` → `Renderer.Defect`.",
              detail:
                'Even if a modeled `Fail(MissingAsset("cover.svg"))` is the very first reason in the `Cause`, a single `Die` reason beside it disqualifies the whole `Cause` from `Renderer.Error` and bypasses retry. Motive delivers it to `Renderer.Defect` (or escalates it further if unhandled). Watch out for one subtle detail visible in the gate above: `event.defect` is computed with `Cause.squash(cause)`, which picks the first modeled failure when a mixed `Cause` contains both a `Fail` and a `Die`. Always inspect `event.incident.cause` when you need every reason.',
            },
            {
              lead: "Unexpected self-interruption → `Renderer.Defect`.",
              detail:
                "If a child terminates with an empty or interrupt-only `Cause` (no `Fail` and no `Die`) while the parent still expects it to be running, Motive wraps that cause as `ChildInterruptedWithoutCancellation` and delivers it to `Renderer.Defect`.",
            },
            {
              lead: "Parent-initiated cancellation → silent.",
              detail:
                "If `Publication` leaves `Preparing`, the child commits `Cancelled` and sends neither `Renderer.Error` nor `Renderer.Defect`.",
            },
            {
              lead: "Boundary codec mismatch → neither rule runs on a root parent.",
              detail:
                "If a child emits a modeled error that fails encoding or fails decoding against the parent's child contract, `Publication`'s `Renderer.Error` and `Renderer.Defect` rules never run for that delivery. A root parent parks so an operator can inspect the schema drift; an intermediate parent escalates to its own parent's `Defect`.",
            },
          ],
        },
        {
          _tag: "Subheading",
          text: "Diagnostics",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "When it triggers", "How to fix"],
          rows: [
            [
              "`WorkOutcomeNeedsHandler`",
              "Assembly",
              "A child exposes `.Error` (or `.MemberError` on `.each`) with no guaranteed unconditional handler on the mounting state, an ancestor, or a guaranteed parallel peer.",
              "Add an unguarded `on(Site.Error, ...)` rule, or close a `match` with `.exhaustive()` or `.orElse(...)`.",
            ],
            [
              "`EscalationCannotHaveTarget`",
              "Compile time",
              "An edge with a target state also calls `.escalate()`, as in `on(Task.Error, Failed).escalate()`.",
              "Drop the target and use `on(Task.Error).escalate()`, or enter `State.Error` without `.escalate()`.",
            ],
            [
              "`EscalationMustBeOnlyAction`",
              "Compile time",
              "Another action such as `.emit(...)` or `.update(...)` appears before `.escalate()` on the same edge.",
              "Keep `.escalate()` as the sole action on the edge.",
            ],
            [
              "`EscalationRequiresCause`",
              "Compile time / Assembly",
              "`.escalate()` is called on a trigger that carries no `Cause` (an ordinary event or `.Done`), or a handwritten edge combines `.escalate()` with targets or extra actions.",
              "Call `.escalate()` only on `Error`, `Defect`, `MemberError`, `MemberDefect`, `State.error(S)`, or `State.defect(scope)`, with no target or sibling actions.",
            ],
            [
              "`ListenerNeedsProducer`",
              "Assembly",
              "A state listens for a `.Error` channel that the child cannot produce.",
              "Confirm the child declares a root `State.Error` or escalates a modeled failure, or remove the unreachable listener.",
            ],
            [
              "`ChildInterruptedWithoutCancellation`",
              "Runtime (`Site.Defect`)",
              "A child ends with an interrupt-only `Cause` (no `Fail`, no `Die`) while its parent still owns it.",
              "Handle unexpected interruption on `Site.Defect`, or cancel the child by exiting its mounting state.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "From here, follow how child successes cross the boundary on [Child.Done](/docs/child-charts/child-done), how unhandled defects propagate and park roots on [Child.Defect](/docs/supervision/child-defect), how `spawn(Site).retry(...)` retries modeled child failures on [Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion), how `Statechart.contract` validates `boundaryError` on [Statechart.contract](/docs/recursive-systems/statechart-contract), or how `.batch` and `.each` report per-member outcomes on [Member Outcomes and Aggregate Barriers](/docs/multiplicity/member-outcomes-and-aggregate-barriers).",
        },
      ],
    },
  ],
})

export const childError: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "child-error-01",
      lessonAnchor: "collapse-or-escalate",
      title: "Child.Error · Collapse multiple failures into State.Error",
      chart: collapse,
      sourceCode: sources.error01,
      summary: "The transition copies `event.error` into `RenderFailed`.",
    },
    {
      id: "child-error-02",
      lessonAnchor: "escalate-intact",
      title: "Child.Error · Forward all reasons with .escalate()",
      chart: forward,
      sourceCode: sources.error02,
      summary: "Both report `cover.svg`, while `.escalate()` keeps both missing assets in `event.cause`.",
    },
  ].map((example) => ({
    ...example,
    lessonId: lesson.id,
    filename: "child-error.ts",
    mode: "browser",
  })),
}

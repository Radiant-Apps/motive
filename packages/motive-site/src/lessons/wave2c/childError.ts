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
  deck: "On `Site.Error`, the parent gets the first modeled failure in `event.error` and the full cause the child sent in `event.cause`.",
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
    "ContractErrorMustMatchClosure",
    "ChildInterruptedWithoutCancellation",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "collapse-or-escalate",
      headingAlias: "beat-1",
      heading: "Three ways to handle the same failure",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Publication` [spawns](/docs/child-charts/child-charts-and-spawn) a `RenderJob` in the `Renderer` slot. Its `RenderEdition` activity finds two missing files and reports both in one Effect `Cause`.",
        },
        {
          _tag: "Paragraph",
          text: "Which paths tell Publication that `map.png` is missing?",
        },
        comparatorLab,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Copy the first failure with `event.error`",
              detail:
                'Entering `RenderFailed` with `({ event }) => event.error` stores only `MissingAsset("cover.svg")`. Motive settles the child with `Exit.fail(state.error)`, which builds a new cause with one `Fail` reason. Even if Publication saves `event.cause`, it cannot recover the missing map.',
            },
            {
              lead: "Translate the cause into a domain error",
              detail:
                'RenderJob can instead collect both filenames from `event.cause.reasons` and enter `State.Error` with `AssetAuditFailed({ files: ["cover.svg", "map.png"] })`. Publication still receives one `Fail` reason, but it knows which two files need fixing.',
            },
            {
              lead: "Forward the cause with `.escalate()`",
              detail:
                "`on(RenderEdition.Error).escalate()` skips `State.Error`. RenderJob commits `Escalated` and Publication receives both `Fail` reasons in their original order.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "In the translating rule, `Cause.isFailReason` selects the modeled failures before RenderJob collects their filenames.",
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
          text: "The parent handler determines how long the Renderer slot keeps the result.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Targetless handler (`on(Renderer.Error)`)",
              detail:
                "Publication stays in `Preparing`. The Renderer slot changes from `Running` to `Settled` and retains the child's terminal `Exit.failCause(...)` record until `Preparing` exits.",
            },
            {
              lead: "Transitioning out (`on(Renderer.Error, NeedsRevision, ({ event }) => ...)`)",
              detail:
                "Publication exits `Preparing` and retires the Renderer slot. To keep the cause, copy `event.cause` into a field on `NeedsRevision` declared with `Schema.Cause(ErrorSchema, Schema.Defect())`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The state machines commit separately. Select **Before delivery** to see RenderJob already at `Error` or `Escalated` while Publication still lists Renderer as `Running`.",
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
          text: "RenderJob can handle a missing asset itself and leave quota decisions to Publication. Use `then.escalate()` inside `match.tag(...)` to forward just the quota case. You can also guard an escalation with `.when(...)` if you supply a fallback for the other failures.",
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
                "The first `Fail` determines `event.error`. In the `QuotaExceeded` arm, a later reason can still be a `MissingAsset`. TypeScript keeps the full union for `event.cause`, and `then.escalate()` adds the whole `RenderEditionError` schema to the boundary contract.",
            },
            {
              lead: "Escalating a nested `State.error(Sub)` forwards `Sub`'s replacement cause.",
              detail:
                "If a compound state enters its own `State.Error` with a replacement value, `on(State.error(Sub)).escalate()` forwards the new `Cause.fail(...)`. The original activity cause is already gone.",
            },
          ],
        },
      ],
    },
    {
      id: "boundary-failure",
      heading: "chart.error and chart.boundaryError",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A child can forward a modeled error without declaring a terminal error state. The two schemas describe different sets of failures.",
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
                "combines direct root `State.Error` payloads with every modeled error schema forwarded by `.escalate()`. Use `Statechart.BoundaryFailure<typeof Root>` for the corresponding type.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The parent uses `chart.boundaryError` to determine which errors it can receive and must handle.",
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
                "When you declare a forward interface with `Statechart.contract({ name, output, error })`, closing the contract checks `error` against `chart.boundaryError`, including escalations.",
            },
            {
              lead: "Required parent coverage",
              detail:
                "When a single child exposes `Renderer.Error` or an `.each` family exposes `Workers.MemberError`, the parent must handle it whenever the mounting state is active. Put the handler on that state, an ancestor, or a state guaranteed to be active alongside it, such as a compound’s only child or a mandatory parallel peer. A lone `.when(...)` guard leaves a gap and triggers `WorkOutcomeNeedsHandler`. Add an unguarded fallback or close a `match` with `.orElse(...)` or `.exhaustive()`. For `.batch`, `MemberError` is optional because the required aggregate `Done` carries each member’s `Exit` in `event.value`.",
            },
            {
              lead: "Schema round-trip per `Fail` reason",
              detail:
                "Cluster encodes the child’s exit before queuing delivery. The parent decodes each modeled failure against the child contract. The cause preserves reason order and duplicates.",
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
          text: "Motive checks the whole cause before it chooses a parent channel or considers `spawn(Renderer).retry(...)`. A single `Die` changes both decisions.",
        },
        gateLab,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Modeled `Fail` reasons with no `Die` → `Renderer.Error`.",
              detail:
                "With at least one `Fail` and no `Die`, the parent can retry the child. Once retries run out, `Renderer.Error` receives the last cause, including any `Interrupt` alongside the failures.",
            },
            {
              lead: "Any `Die` anywhere in the `Cause` → `Renderer.Defect`.",
              detail:
                "A mixed cause bypasses retry and reaches `Renderer.Defect`. Without a handler, the defect propagates. In the mixed example, `event.defect` still shows the missing cover because `Cause.squash(cause)` picks the first modeled failure. Inspect `event.incident.cause` to see the corrupt font too.",
            },
            {
              lead: "Unexpected self-interruption → `Renderer.Defect`.",
              detail:
                "If the parent still owns the child and receives an interrupt-only `Cause`, Motive raises `ChildInterruptedWithoutCancellation`. An empty cause fails validation earlier with `InvalidWorkCause`.",
            },
            {
              lead: "Parent-initiated cancellation → silent.",
              detail:
                "If Publication leaves `Preparing` while the child is running, the child commits `Cancelled` and sends neither `Renderer.Error` nor `Renderer.Defect`.",
            },
            {
              lead: "Parent decoding failure → neither handler runs.",
              detail:
                "If Publication cannot decode a modeled failure against its child contract, neither `Renderer.Error` nor `Renderer.Defect` runs for that delivery. If both charts are versioned and the child’s `(release, build)` matches neither the parent’s own pair nor an entry in `readsMessagesFrom`, the outcome stays pending with the child while the parent keeps running. Otherwise, a root parent parks for inspection and an intermediate parent escalates the defect to its own parent.",
            },
          ],
        },
      ],
    },
    {
      id: "diagnostics",
      heading: "Diagnostics",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "When it triggers", "How to fix"],
          rows: [
            [
              "`WorkOutcomeNeedsHandler`",
              "Compile time / Assembly",
              "A single child’s `.Error` or an `.each` family’s `.MemberError` lacks total coverage while its mounting state is active.",
              "Add an unguarded handler on the mounting state, an ancestor, a mandatory descendant, or a guaranteed parallel peer.",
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
              "`ContractErrorMustMatchClosure`",
              "Compile time / Assembly",
              "The forward contract’s `error` differs from the child’s `chart.boundaryError`.",
              "Include both direct root errors and modeled failures forwarded by `.escalate()` in the contract.",
            ],
            [
              "`ChildInterruptedWithoutCancellation`",
              "Runtime",
              "A child ends with an interrupt-only `Cause` (no `Fail`, no `Die`) while its parent still owns it.",
              "Handle unexpected interruption on `Site.Defect`, or cancel the child by exiting its mounting state.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Child.Done](/docs/child-charts/child-done) for successful results and [Child.Defect](/docs/supervision/child-defect) for unhandled defects. For recovery and delivery rules, see [Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion), [Statechart.contract](/docs/recursive-systems/statechart-contract), and [Member Outcomes and Aggregate Barriers](/docs/multiplicity/member-outcomes-and-aggregate-barriers).",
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

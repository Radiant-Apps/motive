import { breakIdentifier, breakLongIdentifier, type SiteView } from "../../components/Html.js"
import { defectDispositionsExplorable } from "../../demos/DefectDispositionsExplorable.js"
import { defineLesson } from "../authoring.js"

function tableCode<Msg>(h: SiteView<Msg>, code: string) {
  return h.code
    .class("ms-inline-code")
    .children(
      code.length < 15 || /^\w+$/u.test(code) ? breakLongIdentifier(h, code) : breakIdentifier(h, code),
    )
}

export const defectDispositions = defineLesson({
  id: "supervision/required-and-optional-defect-dispositions",
  title: "Required Outcomes and Optional Supervision",
  pageLayout: "reference",
  examplePrefix: "defect-dispositions",
  deck: "A state machine needs handlers for modeled failures. Defect listeners are optional.",
  summary:
    "Required work and state outcomes, coverage diagnostics, exact and scope listener precedence, child escalation and root parking.",
  keywords: [
    "WorkOutcomeNeedsHandler",
    "StateCompletionNeedsHandler",
    "DefectScopeNeedsProducer",
    "DuplicateDefectListener",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "State.defect",
    "Schema.Never",
    "batch",
    "each",
    "MemberError",
    "MemberDefect",
    "InstanceParked",
    "StatechartOps",
  ],
  symbols: [
    "Statechart.make",
    "State.defect",
    "State.done",
    "State.error",
    "Activity.make",
    "Timer.relative",
    "StatechartEngine.layerMemory",
    "StatechartEngine.StatechartOps",
    "InstanceParked",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "StateCompletionNeedsHandler",
    "DefectScopeNeedsProducer",
    "DuplicateDefectListener",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "EscalationRequiresCause",
    "InstanceParked",
    "ParkIncidentConflict",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "supervise-a-release",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each run starts with `Publish` and `Index` active. Choose Unhandled root and let `Index` die. Can you still read the last committed step?",
        },
        defectDispositionsExplorable,
      ],
    },
    {
      id: "required-vs-optional-matrix",
      heading: "Which outcomes require a handler?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Statechart.make` requires a total listener in every configuration where a required outcome can arrive. Missing coverage for work gives `WorkOutcomeNeedsHandler`. For a nested state completion it gives `StateCompletionNeedsHandler`. The state machine consumes its own root completion directly.",
        },
        {
          _tag: "Table",
          renderCode: tableCode,
          headers: ["Source", "Channel", "Coverage", "Runtime behavior"],
          rows: [
            [
              "`Activity` (`invoke(A)`)",
              "`A.Done`",
              "Required unless `success: Schema.Never`",
              "`Schema.Never` makes `Done` optional (useful for long-running observers that only exit with their state).",
            ],
            [
              "`Activity` (`invoke(A)`)",
              "`A.Error`",
              "Required if `error` is not `Schema.Never` or `A` uses a `Resource`",
              "Using a `Resource.Input` adds `Resource.Unavailable(R)` and `Resource.Output` adds `Resource.PublicationRefused(R)` to `Activity.Failure`, even when `error` is omitted.",
            ],
            [
              "`Activity` (`invoke(A)`)",
              "`A.Defect`",
              "Optional",
              "Unhandled defects escalate up child trees or park a root.",
            ],
            [
              "`Child` (`spawn(C)`)",
              "`C.Done`",
              "Required unless `output: Schema.Never`",
              "A child with `output: Schema.Never` cannot succeed.",
            ],
            [
              "`Child` (`spawn(C)`)",
              "`C.Error`",
              "Required if `error` is not `Schema.Never`",
              "Covers root `State.Error` outcomes and modeled escalations crossing the child contract.",
            ],
            [
              "`Child` (`spawn(C)`)",
              "`C.Defect`, `C.emits.*`",
              "Optional",
              "An unhandled defect continues up the tree. Subscriptions to child emissions are opt-in.",
            ],
            [
              "`Timer` (`arm(T)`)",
              "`T.Done`",
              "Required",
              "A spent timer cannot re-offer its firing. Use targetless `on(T.Done)` if you intentionally ignore it. Timers have no `Error` or `Defect` channels.",
            ],
            [
              "Batch (`.batch(name)`)",
              "`Batch.Done`",
              "Required",
              "Even when members cannot succeed, an empty batch finishes in the arming step with `{}`. Otherwise `event.value` maps keys to member `Exit` values.",
            ],
            [
              "Batch (`.batch(name)`)",
              "`Batch.MemberDone`, `Batch.MemberError`, `Batch.MemberDefect`",
              "Optional",
              "A modeled failure can settle as `Exit.Failure` in `Batch.Done`. An unhandled defect ends the wait.",
            ],
            [
              "Open family (`.each(name)`)",
              "`Family.MemberError`",
              "Required for `Activity` / `Child` when it can fail",
              "Same failure test as singular mounts (modeled `error` not `Schema.Never`, or `Resource`-using `Activity`). Timers have no `MemberError`.",
            ],
            [
              "Open family (`.each(name)`)",
              "`Family.MemberDone`, `Family.MemberDefect`, `MemberAdded`, `MemberRemoved`, `Settled`, `Empty`",
              "Optional",
              "Open families have no aggregate `Done` channel. Even `Timer.each` `MemberDone` is optional.",
            ],
            [
              "Nested `Compound` or `Parallel`",
              "`State.done(S)`, `State.error(S)`",
              "Required for each possible completion unless a completable `Parallel` parent consumes it",
              "A `Parallel` produces only `Done`, with an `Exit` per region. If one region can never settle, handle the other regions’ completions explicitly.",
            ],
          ],
        },
      ],
    },
    {
      id: "coverage-and-assembly-diagnostics",
      heading: "Valid and rejected wiring",
      blocks: [
        {
          _tag: "Paragraph",
          text: "For a required outcome, is the listener total? Is a total listener active wherever the producer can finish?",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Total means unconditional.",
              detail:
                "An unguarded `on(Publish.Done, Live)`, a targetless `on(Reminder.Done)`, or a `match` closed with `.orElse(...)` or `.exhaustive()` counts. Even `.when(() => true)` leaves the outcome guarded.",
            },
            {
              lead: "Coverage depends on the active states.",
              detail:
                "Place the listener on the mounting state, an ancestor, or a guaranteed parallel peer. A listener on just one alternative of a `Compound` misses the outcome when a sibling is active.",
            },
          ],
        },
        {
          _tag: "Table",
          renderCode: tableCode,
          headers: ["Diagnostic", "Assembly-rejected pattern", "Valid replacement"],
          rows: [
            [
              "`WorkOutcomeNeedsHandler`",
              '`Publishing` mounts `Publish` (`error: Schema.String`) with only `on(Publish.Error, NeedsChanges).when(({ event }) => event.error === "typo")`, or `Working` (`Compound [Unassigned, Assigned]`) arms `Reminder` and only `Assigned` declares `on(Reminder.Done)`.',
              "Close the branch with `match.when(..., (then) => then(NeedsChanges)).orElse((then) => then(Blocked))`, or move `on(Reminder.Done)` onto `Working` or a guaranteed `Parallel` peer (`Audit`).",
            ],
            [
              "`StateCompletionNeedsHandler`",
              "A nested `Review` has a direct `State.Done` child and no handler for `State.done(Review)`.",
              "Add `on(State.done(Review), Live)` on the enclosing compound. Cover a possible `State.error(Review)` separately.",
            ],
            [
              "`DefectScopeNeedsProducer`",
              "`Publishing` declares `on(State.defect(Release), IndexOffline)` (scope `Release` is above the listener), or `Cooldown` declares `on(State.defect(Cooldown), Halted)` when `Cooldown` mounts only a `Timer` (timers expose no `Defect`).",
              "Name a scope at or below the listening state (`State.defect(Publishing)` on `Publishing`, or `State.defect(Release)` on `Release`) whose subtree mounts at least one `Activity` or `Child`.",
            ],
            [
              "`DuplicateDefectListener`",
              "`Publishing` declares two separate `on(Publish.Defect, ...)` rules, or `Release` declares two separate `on(State.defect(Release), ...)` rules on the same state.",
              "Merge conditional branches into one `on(Publish.Defect, ({ match }) => ...)` rule. Distinct scopes on the same state (such as `State.defect(Publishing)` and `State.defect(Release)`) are allowed.",
            ],
            [
              "`ListenerCannotBeActive`",
              "`Blocked` (an exclusive sibling of `Publishing`) declares `on(Publish.Defect, Halted)` or `on(Publish.Done, Live)`. `Blocked` can never be active while `Publish` is mounted.",
              "Move the listener to `Publishing`, an ancestor (`Release`), or a guaranteed `Parallel` peer active alongside `Publishing`.",
            ],
            [
              "`ListenerAlwaysPreempted`",
              "`Publishing` declares total `on(Publish.Defect, Halted)` and ancestor `Release` also declares `on(Publish.Defect, Fallback)`. Even for optional exact channels, an ancestor listener that every leaf path preempts is rejected.",
              "Remove the dead ancestor rule, guard the child's `Publish.Defect` with `.when(...)`, or put `on(State.defect(Release), IndexOffline)` on `Release` as a scope fallback instead of repeating `Publish.Defect`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Here `Audit` is active whenever `Publishing` arms `Heartbeat`. It can spend the timer without leaving its state. The `.orElse(...)` branch covers every modeled failure other than a typo.",
        },
        {
          _tag: "Code",
          filename: "coverage-and-peers.ts",
          language: "ts",
          expand: false,
          code: `import {
  Activity, Rules, State, Statechart, States, Timer,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Publish = Activity.make("Publish", {
  success: Schema.String,
  error: Schema.String,
})
export const Index = Activity.make("Index", { success: Schema.Never })
export const Heartbeat = Timer.relative("Heartbeat")

const rules = Rules.of<typeof Release>()

export class Release extends State.Compound<Release>()("Release") {
  static states = States.make(() => [
    Active, Live, NeedsChanges, Blocked, IndexOffline,
  ])
  static rules = rules(this, ({ on }) => [
    on(State.defect(Release), IndexOffline),
  ])
}

export class Active extends State.Parallel<Active>()("Active") {
  static states = States.make(() => [Work, Audit])
}

export class Work extends State.Compound<Work>()("Work") {
  static states = States.make(() => [Publishing])
}

export class Publishing extends State.Atomic<Publishing>()("Publishing") {
  static rules = rules(this, ({ invoke, arm, on }) => [
    invoke(Publish),
    invoke(Index),
    arm(Heartbeat), // Audit covers Heartbeat.Done.
    on(Publish.Done, Live),
    on(Publish.Error, ({ match }) =>
      match
        .when(
          ({ event }) => event.error === "typo",
          (then) => then(NeedsChanges),
        )
        .orElse((then) => then(Blocked)),
    ),
  ])
}

export class Audit extends State.Atomic<Audit>()("Audit") {
  static rules = rules(this, ({ on }) => [
    on(Heartbeat.Done),
  ])
}

export class Live extends State.Atomic<Live>()("Live") {}
export class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}
export class IndexOffline extends State.Atomic<IndexOffline>()("IndexOffline") {}

export const ReleaseChart = Statechart.make(Release)`,
        },
        {
          _tag: "Paragraph",
          text: "Use `.escalate()` to forward a cause. At assembly, `EscalationRequiresCause` rejects it on ordinary events or `Done` channels, or alongside a target, producer, `.reenter()` or another action.",
        },
      ],
    },
    {
      id: "exact-vs-scope-precedence",
      heading: "How exact listeners and scopes compete",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An exact listener such as `on(Publish.Defect)` or `on(Jobs.MemberDefect)` names an occurrence. `on(State.defect(scope))` covers a subtree. The state where you put each listener matters.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Start at each active leaf.",
              detail:
                "Walk up to the first state with an enabled listener. A scope on a nearer state can win before an exact listener on an ancestor is considered.",
            },
            {
              lead: "On the same state, try exact listeners first.",
              detail: "The order you write the rules in does not change this priority.",
            },
            {
              lead: "If the guard declines, try scopes from narrowest to widest.",
              detail:
                "Start at the state that mounted the work, then try its ancestors. Only if no scope matches on this listening state does the search move up to the next state.",
            },
            {
              lead: "Suppress a shared fallback after a descendant handles the defect.",
              detail:
                "In the parallel example, `Audit` reaches `State.defect(Active)` while `Publishing` handles `Publish.Defect` targetlessly. Only the exact rule runs. `Index` keeps running.",
            },
          ],
        },
        {
          _tag: "Table",
          renderCode: tableCode,
          headers: ["Situation", "Winning rule", "Why"],
          rows: [
            [
              "`Publishing` has `on(State.defect(Publishing))` above `on(Publish.Defect)`",
              "`on(Publish.Defect)`",
              "Same-state exact listeners are evaluated before scope listeners regardless of written order.",
            ],
            [
              "`Publishing` has `on(Publish.Defect).when(() => false)` and `Release` has `on(State.defect(Release))`",
              "`on(State.defect(Release))`",
              "A declining guard on an exact listener falls through to scope listeners on the same state, then up to ancestors.",
            ],
            [
              "`Release` has `on(State.defect(Release))` and `Publishing` has `on(State.defect(Publishing))` (no exact listener for `Index`)",
              "`on(State.defect(Publishing))`",
              "The search stops at Publishing before it reaches Release.",
            ],
            [
              "`Active` (`Parallel [Work, Audit]`) has `on(State.defect(Active))`. `Publishing` handles `on(Publish.Defect)` targetlessly",
              "`on(Publish.Defect)` only",
              "Boundary suppression drops `State.defect(Active)` selected via `Audit` because descendant `Publishing` already handled it.",
            ],
          ],
        },
        {
          _tag: "Code",
          filename: "exact-vs-scope.ts",
          language: "ts",
          expand: false,
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Publish = Activity.make("Publish", {
  success: Schema.String,
  error: Schema.String,
})
export const Index = Activity.make("Index", { success: Schema.Never })

const rules = Rules.of<typeof Release>()

export class Release extends State.Compound<Release>()("Release") {
  static states = States.make(() => [
    Publishing, Live, Blocked, Halted, ScopeFallback, IndexOffline,
  ])
  static rules = rules(this, ({ on }) => [
    on(State.defect(Release), IndexOffline),
  ])
}

export class Publishing extends State.Atomic<Publishing>()("Publishing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Publish),
    invoke(Index),
    on(Publish.Done, Live),
    on(Publish.Error, Blocked),
    // This scope appears first. Publish.Defect still wins.
    on(State.defect(Publishing), ScopeFallback),
    on(Publish.Defect, Halted),
  ])
}

export class Live extends State.Atomic<Live>()("Live") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export class ScopeFallback extends State.Atomic<ScopeFallback>()(
  "ScopeFallback",
) {}
export class IndexOffline extends State.Atomic<IndexOffline>()("IndexOffline") {}

export const ReleaseChart = Statechart.make(Release)`,
        },
      ],
    },
    {
      id: "unhandled-defects-at-runtime",
      heading: "When a defect goes unhandled",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Leaving a defect unhandled is valid when no recovery state makes sense. The next step depends on whether the state machine has a parent.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "A child escalates.",
              detail:
                "The child runs exit actions inside out, cancels the work it owns and commits a terminal `Escalated` snapshot with its configuration and cause. Its parent receives `Child.Defect` or `Family.MemberDefect`. Follow the escalation through three levels in [Child.Defect](/docs/supervision/child-defect).",
            },
            {
              lead: "A root parks.",
              detail:
                "For an unhandled Activity defect the kernel produces `Escalated` with a `Die` in the cause. The memory engine parks the root and leaves that result uncommitted. Unexpected self-interruption also becomes a defect, `ActivityInterruptedWithoutCancellation`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Here’s what changes when a root parks.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "The last checkpoint stays put.",
              detail:
                "When `Index` dies in Unhandled root, the committed state is still `Publishing` at sequence 1. Parking interrupts the sibling `Publish` fiber.",
            },
            {
              lead: "Ordinary traffic stops.",
              detail:
                "New snapshot reads, `client.read`, `client.observe`, sends and starts fail with `InstanceParked`, which identifies the `chartName`, `instanceId` and `incidentId`.",
            },
            {
              lead: "History and operator controls stay open.",
              detail:
                '`client.timeline()` still returns the committed steps. Use `StatechartEngine.StatechartOps` and `ops.listParked("Release")` to find the incident. Pass its `target` and set `expectedIncidentId` to its `incidentId` when calling `redriveParked` or `interruptParked`. A stale incident ID gives `ParkIncidentConflict`.',
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Escalating a modeled error",
          text: "Try Escalate error. The `Publish.Error` branch calls `then.escalate()` with a pure modeled `Fail`. With no `Die` in that cause, the root commits a terminal `Escalated` snapshot at sequence 2 and the parked list stays empty.",
        },
        {
          _tag: "Paragraph",
          text: "For held deliveries, redrive, interruption and redaction, see [Incidents & Parking](/docs/operations/incidents-and-parking).",
        },
      ],
    },
  ],
})

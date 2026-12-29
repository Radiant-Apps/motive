export type DiagnosticStage = "typescript" | "assembly" | "runtime" | "lint"

export interface DiagnosticEntry {
  readonly id: string
  readonly stage: DiagnosticStage
  readonly surface: string
  readonly signature: string
  readonly guarantee: string
  readonly subsystem: string
  readonly summary: string
  readonly explanation: string
  readonly broken: string
  readonly fixed: string
  readonly docTitle: string
  readonly docHref: string
  readonly related?: ReadonlyArray<string>
  readonly searchTerms: ReadonlyArray<string>
}

export const stages = {
  all: "All",
  typescript: "TypeScript",
  assembly: "Assembly",
  runtime: "Runtime & Storage",
  lint: "Lint",
} as const

export const diagnostics: readonly DiagnosticEntry[] = [
  {
    id: "StrictReadMustBeProvablyActive",
    stage: "typescript",
    surface: "TS2379",
    signature: 'StrictReadMustBeProvablyActive<"Paused", "perspective">',
    guarantee: "Compile-time rejection in typechecked builds. Type-erased reads fail at runtime.",
    subsystem: "Queries & Typestate",
    summary: "A strict `yield* State` read cannot be proven active at this perspective or rule.",
    explanation:
      "Anchoring a selection at `Assigned` proves `Ticket`, `Working`, and `Assigned`, never the mutually exclusive sibling `Paused`. The same check fires when a rule action reads a state before a `.when(Guard.active(...))` proves it.",
    broken: `const banner = TicketChart
  .at(Assigned)
  .select(Query.gen(function* () {
    return (yield* Paused).reason
  }))`,
    fixed: `const banner = TicketChart
  .at(Ticket)
  .select(Query.gen(function* () {
    const paused =
      yield* Query.option(Paused)
    return Option.map(
      paused, (s) => s.reason,
    )
  }))`,
    docTitle: "Typestate Queries",
    docHref: "/docs/data-and-queries/query-option",
    searchTerms: [
      "Query.gen",
      "Query.option",
      "strict read",
      "perspective",
      "SnapshotStrictReadRequiresActiveState",
      "StrictReadRequiresActiveState",
    ],
    related: ["ActiveGuardIsVacuous"],
  },
  {
    id: "MissingSelf",
    stage: "typescript",
    surface: "TS2507",
    signature: 'MissingSelf<"Atomic">',
    guarantee: "Compile-time rejection in typechecked builds. Nothing emits or runs.",
    subsystem: "State Classes",
    summary: "A state class omitted its `<Self>` type parameter on the state constructor.",
    explanation:
      "`State.Atomic`, `Compound`, `Parallel`, `Done`, and `Error` require the class itself as the first type argument so decoded instances, `Query` tokens, and `Schema.TaggedClass` identity stay typed.",
    broken: `class Assigned extends State.Atomic()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {}`,
    fixed: `class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {}`,
    docTitle: "Atomic States",
    docHref: "/docs/state-modeling/atomic-states",
    searchTerms: ["State.Atomic", "State.Compound", "State.Parallel", "State.Done", "State.Error", "Self"],
    related: ["StateMountsAtMostOnce"],
  },
  {
    id: "StateMountsAtMostOnce",
    stage: "typescript",
    surface: "TS2345",
    signature:
      'StateMountsAtMostOnce<"Waiting", "Desk.Reviewing.Editorial.Waiting" | "Desk.Reviewing.Legal.Waiting", "Desk.Reviewing.Editorial.Waiting" | "Desk.Reviewing.Legal.Waiting">',
    guarantee:
      "Rejected at `Statechart.make` in typechecked builds; assembly also rejects duplicate constructors.",
    subsystem: "Topology & Components",
    summary: "Two indistinguishable state declarations share the same identity in one scope.",
    explanation:
      'Within a placement scope, Motive compares state kind, tag, decoded field shape, and identity brand. Two unbranded cousin classes named `"Waiting"` collide even if neither is ever queried.',
    broken: `class LegalWaiting extends State.Atomic<
  LegalWaiting
>()("Waiting") {}

class EditorialWaiting extends State.Atomic<
  EditorialWaiting
>()("Waiting") {}`,
    fixed: `import type { Brand } from "effect"

class LegalWaiting extends State.Atomic<
  LegalWaiting,
  Brand.Brand<"Legal">
>()("Waiting") {}

class EditorialWaiting extends State.Atomic<
  EditorialWaiting,
  Brand.Brand<"Editorial">
>()("Waiting") {}`,
    docTitle: "Repeated Placements and Occurrence Identity",
    docHref: "/docs/components/repeated-placements-and-occurrence-identity",
    searchTerms: ["Brand", "cousin", "duplicate state", "Component.make", "SiblingTagsMustBeDistinct"],
    related: ["MissingSelf"],
  },
  {
    id: "EnteredStatesNeedProducers",
    stage: "typescript",
    surface: "TS2345",
    signature: 'Problem<"EnteredStatesNeedProducers", "Ticket.Working.Assigned">',
    guarantee:
      "Compile-time rejection on the rule in typechecked builds; assembly also checks entry paths.",
    subsystem: "Transitions & Data",
    summary: "A transition enters a state with required fields without supplying a producer.",
    explanation:
      "Every state newly entered by a transition (including ancestors and initial descendants without defaults) must receive its constructor fields. When multiple entered states need fields, pass `[State, producer]` pairs.",
    broken: `class Unassigned extends State.Atomic<
  Unassigned
>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned),
  ])
}`,
    fixed: `class Unassigned extends State.Atomic<
  Unassigned
>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}`,
    docTitle: "Data & Facets",
    docHref: "/docs/data-and-queries/data-and-facets",
    searchTerms: [
      "TargetOfFieldedStateNeedsProducer",
      "producer",
      "fields",
      "InitiallyEnteredStatesNeedSeeds",
    ],
    related: [
      "InitiallyEnteredStatesNeedSeeds",
      "TransitionPropsTargetMustBeEntered",
      "ShallowHistoryRequiresDefault",
    ],
  },
  {
    id: "WorkOutcomeNeedsHandler",
    stage: "typescript",
    surface: "TS2345",
    signature: 'Problem<"WorkOutcomeNeedsHandler", "Charge.Error">',
    guarantee: "Rejected at `Statechart.make` in typechecked builds; assembly checks coverage too.",
    subsystem: "Activities, Timers & Supervision",
    summary:
      "A mounted Activity, Timer, or child state machine has a required outcome with no guaranteed handler.",
    explanation:
      "Every reachable singular `Done` or modeled `Error` (including `ResourceUnavailable` and `ResourcePublicationRefused` added by Resource fields), batch `Done`, and `.each` `MemberError` needs an unguarded handler on a guaranteed active state. A guarded `.when(...)` rule alone never satisfies coverage.",
    broken: `class Charging extends State.Atomic<Charging>()("Charging", {
  amount: Schema.Number,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge, ({ state }) => ({ amount: state.amount })),
    on(Charge.Done, Paid),
  ])
}`,
    fixed: `class Charging extends State.Atomic<Charging>()("Charging", {
  amount: Schema.Number,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge, ({ state }) => ({ amount: state.amount })),
    on(Charge.Done, Paid),
    on(Charge.Error, Declined, ({ event }) => ({
      reason: event.error.reason,
    })),
  ])
}`,
    docTitle: "Required Outcomes and Optional Supervision",
    docHref: "/docs/supervision/required-and-optional-defect-dispositions",
    searchTerms: [
      "Activity.Done",
      "Activity.Error",
      "Timer.Done",
      "Child.Error",
      "MemberError",
      "coverage",
    ],
    related: [
      "StateCompletionNeedsHandler",
      "MatchMustBeExhaustive",
      "ListenerAlwaysPreempted",
      "ListenerCannotBeActive",
    ],
  },
  {
    id: "StateCompletionNeedsHandler",
    stage: "typescript",
    surface: "TS2345",
    signature: 'Problem<"StateCompletionNeedsHandler", "Ticket/Working.Done">',
    guarantee:
      "Rejected at `Statechart.make` in typechecked builds; assembly checks completion coverage too.",
    subsystem: "Completion",
    summary:
      "A non-root Compound or Parallel state can settle without an unconditional completion listener.",
    explanation:
      "When a nested Compound has a `State.Done` or `State.Error` child, or a nested Parallel has every region completable, a guaranteed active state must consume `State.done(S)` or `State.error(S)`. Exemption: Compound (and Parallel) regions directly inside a completable Parallel parent do not need separate listeners because the Parallel consumes its regions' outcomes structurally.",
    broken: `class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [InProgress, Finished])
}`,
    fixed: `class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [InProgress, Finished])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Archived),
  ])
}`,
    docTitle: "Done",
    docHref: "/docs/completion-and-history/done",
    searchTerms: [
      "State.done",
      "State.error",
      "State.Done",
      "State.Error",
      "CompletionNeedsMountedNonRootState",
      "Parallel",
    ],
    related: ["WorkOutcomeNeedsHandler", "ContractOutputMustMatchClosure"],
  },
  {
    id: "AcceptedEventMustBelongToChart",
    stage: "typescript",
    surface: "TS2322",
    signature: 'Problem<"AcceptedEventMustBelongToChart", "Cancel">',
    guarantee:
      "Rejected at `Statechart.make` in typechecked builds; assembly rejects missing listeners and schema mismatches.",
    subsystem: "Events & Admission",
    summary: "An event listed in `accepts` has no listener using that exact Schema in the state machine.",
    explanation:
      "`accepts` selects the public subset of events the state machine actually listens for. Listing an unhandled event fails both types and assembly. Passing a separately constructed Schema with the same `_tag` fails assembly.",
    broken: `export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, Cancel], // no state listens to Cancel
})`,
    fixed: `export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign],
})`,
    docTitle: "Events & Transitions: `on`",
    docHref: "/docs/events-and-transitions/on",
    searchTerms: [
      "accepts",
      "EventAddressConflict",
      "DuplicateAcceptedEvent",
      "InternalEventCannotBeAccepted",
    ],
    related: ["EventTagMustBelongToChartAlphabet", "ListenerMustHaveSource"],
  },
  {
    id: "MatchMustBeExhaustive",
    stage: "typescript",
    surface: "TS2349",
    signature: 'Problem<"MatchMustBeExhaustive", "BankDeclined">',
    guarantee:
      "Compile-time rejection on `.exhaustive()` in typechecked builds; assembly checks tagged exhaustion too.",
    subsystem: "Match Branching",
    summary: "`.exhaustive()` was called while one or more tagged union cases remained unhandled.",
    explanation:
      "Each `.tag(...)` arm subtracts its literal `_tag` from the remaining cases; predicates in `.when(...)` subtract nothing. Close either after covering every tag or with `.orElse(...)`.",
    broken: `on(Charge.Error, ({ match }) =>
  match
    .tag("CardDeclined", (then) => then(RetryCard))
    .exhaustive(),
)`,
    fixed: `on(Charge.Error, ({ match }) =>
  match
    .tag("CardDeclined", (then) => then(RetryCard))
    .tag("BankDeclined", (then) => then(ManualReview))
    .exhaustive(),
)`,
    docTitle: "Events & Transitions: `match`",
    docHref: "/docs/events-and-transitions/match",
    searchTerms: [".exhaustive()", ".tag()", ".orElse()", "BranchesMustBeTotal", "UnknownMatchTag"],
    related: ["WorkOutcomeNeedsHandler"],
  },
  {
    id: "TransitionPropsTargetMustBeEntered",
    stage: "typescript",
    surface: "TS2375",
    signature: 'Problem<"TransitionPropsTargetMustBeEntered", "Assigned">',
    guarantee:
      "Compile-time rejection on the rule in typechecked builds; assembly checks entry targets too.",
    subsystem: "Re-entry & Updates",
    summary: "A transition supplied constructor props for a state it retains rather than enters.",
    explanation:
      "A self-target on `Assigned` is internal by default and retains `Assigned` (and its live timers and activities). Either patch fields in place with `.update(Assigned, ...)` or explicitly exit and re-enter with `.reenter()`.",
    broken: `class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}`,
    fixed: `class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
    // Or exit and restart state-scoped work with .reenter():
    // on(Assign, Assigned, makeAssignee).reenter(),
  ])
}`,
    docTitle: "Events & Transitions: `.reenter`",
    docHref: "/docs/events-and-transitions/reenter",
    searchTerms: [".reenter()", ".update()", "self-transition", "ReentryNeedsProducer"],
    related: ["EnteredStatesNeedProducers", "UpdateTargetMustRemainActive"],
  },
  {
    id: "ActiveGuardIsVacuous",
    stage: "typescript",
    surface: "TS2345",
    signature: 'Problem<"ActiveGuardIsVacuous", "Working">',
    guarantee:
      "Compile-time rejection on `.when(...)` in typechecked builds; assembly rejects vacuous guards too.",
    subsystem: "Guards",
    summary: "A structural guard tests a state that the tree already guarantees is active here.",
    explanation:
      "On `Assigned`, its ancestor `Working` is always active, so `Guard.active(Working)` is vacuous and `Guard.inactive(Working)` is impossible (`InactiveGuardIsImpossible`). Remove the redundant check or move the rule to a parent where the branch is optional.",
    broken: `class Assigned extends State.Atomic<Assigned>()("Assigned") {
  static rules = rules(this, ({ on }) => [
    on(Escalate, Urgent).when(Guard.active(Working)),
  ])
}`,
    fixed: `class Assigned extends State.Atomic<Assigned>()("Assigned") {
  static rules = rules(this, ({ on }) => [
    on(Escalate, Urgent),
  ])
}`,
    docTitle: "Guards",
    docHref: "/docs/events-and-transitions/guards",
    searchTerms: ["InactiveGuardIsImpossible", "Guard.active", "Guard.inactive", "UseActiveOrInactive"],
    related: ["StrictReadMustBeProvablyActive"],
  },
  {
    id: "InitiallyEnteredStatesNeedSeeds",
    stage: "typescript",
    surface: "TS2322",
    signature: 'Problem<"InitiallyEnteredStatesNeedSeeds", "Ticket">',
    guarantee: "Rejected at `Statechart.make` in typechecked builds; assembly and birth check seeds too.",
    subsystem: "Initialization",
    summary: "A state on the initial entry path requires fields, but `init` did not seed it.",
    explanation:
      "When the root or any initially entered descendant has required fields without `Schema.withConstructorDefault`, `Statechart.make` requires an `input` Schema and a fixed `init` tuple seeding every such state once.",
    broken: `export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign],
  init: () => [],
})`,
    fixed: `export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign],
  init: ({ input }) => [new Ticket(input)],
})`,
    docTitle: "Data & Facets",
    docHref: "/docs/data-and-queries/data-and-facets",
    searchTerms: [
      "init",
      "InitRequiresInput",
      "SeedMustBeInitiallyEntered",
      "DuplicateSeed",
      "SeedTupleMustBeFixed",
    ],
    related: ["EnteredStatesNeedProducers"],
  },
  {
    id: "ChildResourceSlotMustBeBound",
    stage: "typescript",
    surface: "TS2375",
    signature: 'Problem<"ChildResourceSlotMustBeBound", "Pool">',
    guarantee:
      "Compile-time rejection on `spawn(...)` in typechecked builds; assembly checks child slot bindings too.",
    subsystem: "Resources & Slots",
    summary: "A spawned child state machine exposes a public Resource slot that the parent did not bind.",
    explanation:
      "Every public slot declared on a child state machine must be bound once with `.bind(Child.Slot, Provider)` to an active provider (or forwarded to an outer slot on the parent).",
    broken: `class Running extends State.Atomic<Running>()("Running") {
  static rules = rules(this, ({ provide, spawn, on }) => [
    provide(Fast),
    spawn(Worker),
    on(Worker.Done, Finished),
  ])
}`,
    fixed: `class Running extends State.Atomic<Running>()("Running") {
  static rules = rules(this, ({ provide, spawn, on }) => [
    provide(Fast),
    spawn(Worker).bind(Worker.Pool, Fast),
    on(Worker.Done, Finished),
  ])
}`,
    docTitle: "Providers and Requirement Closure",
    docHref: "/docs/resource-boundaries/providers-and-requirement-closure",
    searchTerms: [
      ".bind()",
      ".using()",
      "BoundProviderMustBeActive",
      "ChildInputMustBeAttenuated",
      "InvalidChildSlotBinding",
    ],
    related: ["AmbiguousResourceProvider", "ResourceRequirementsNotClosed"],
  },
  {
    id: "ListenerAlwaysPreempted",
    stage: "assembly",
    surface: "Violation",
    signature:
      'Violation { _tag: "ListenerAlwaysPreempted", context: [{ path: "", detail: "Tick.Done" }] }',
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "Graph Analysis",
    summary:
      "An ancestor listener for a work or completion channel can never run because descendants always preempt it.",
    explanation:
      "Dispatch walks upward from each active leaf. When every reachable leaf under `Clock` unconditionally handles `Tick.Done`, the rule on `Clock` is provably dead code and fails assembly.",
    broken: `class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ arm, on }) => [
    arm(Tick),
    on(Tick.Done),
  ])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}
class Right extends State.Atomic<Right>()("Right") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}`,
    fixed: `class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ arm, on }) => [
    arm(Tick),
    on(Tick.Done),
  ])
}
class Left extends State.Atomic<Left>()("Left") {}
class Right extends State.Atomic<Right>()("Right") {}`,
    docTitle: "Events & Transitions: `on`",
    docHref: "/docs/events-and-transitions/on",
    searchTerms: ["preempted", "unreachable", "dead listener", "Timer.Done", "Activity.Done"],
    related: ["WorkOutcomeNeedsHandler", "ListenerCannotBeActive", "ShadowedHandler"],
  },
  {
    id: "ListenerCannotBeActive",
    stage: "assembly",
    surface: "Violation",
    signature:
      'Violation { _tag: "ListenerCannotBeActive", context: [{ path: "Paused", detail: "Reminder.Done" }] }',
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "Graph Analysis",
    summary:
      "A listener sits on a state that can never be active at the same time as the work or state producing the event.",
    explanation:
      "`Working` and `Paused` are mutually exclusive children of `Ticket`. Listening for `Reminder.Done` inside `Paused` when `Working` arms `Reminder` can never fire because exiting `Working` cancels `Reminder`.",
    broken: `class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done),
    on(Pause, Paused),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [
    on(Reminder.Done, Escalated),
  ])
}`,
    fixed: `class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done, Escalated),
    on(Pause, Paused),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused") {}`,
    docTitle: "Timer.Done",
    docHref: "/docs/time/timer-done",
    searchTerms: ["exclusive sibling", "unreachable listener", "ListenerNeedsProducer"],
    related: ["ListenerAlwaysPreempted", "WorkOutcomeNeedsHandler"],
  },
  {
    id: "ShallowHistoryRequiresDefault",
    stage: "assembly",
    surface: "Violation",
    signature:
      'Violation { _tag: "ShallowHistoryRequiresDefault", context: [{ path: "Working.LastWorking", detail: "Working.Dispatch.Assigned" }] }',
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "History",
    summary:
      "A shallow history route can re-enter a nested child whose initial descendant lacks constructor defaults.",
    explanation:
      "Shallow history restores only direct children and enters deeper descendants fresh along their initial path. Because a history transition supplies no fresh producers for those deeper states, every newly entered descendant needs constructor defaults (or use `State.DeepHistory` to restore the active leaf and its data).",
    broken: `class LastWorking extends State.ShallowHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}`,
    fixed: `class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}`,
    docTitle: "Shallow History",
    docHref: "/docs/completion-and-history/shallow-history",
    searchTerms: [
      "State.ShallowHistory",
      "State.DeepHistory",
      "HistoryFallbackNeedsProducer",
      "HistoryDefault",
    ],
    related: ["EnteredStatesNeedProducers"],
  },
  {
    id: "HostArmMustNotShadowDefinitionArm",
    stage: "assembly",
    surface: "Violation",
    signature: "HostArmMustNotShadowDefinitionArm (Reviewing.Legal)",
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "Components",
    summary:
      "An unguarded host rule on a Component placement root shadows a rule declared on the component's own root.",
    explanation:
      "Host rules on a placement root run before the component definition's root rules. An unguarded host handler for the same event would silently replace the component's behavior, so assembly requires guarding the override or narrowing a union with `.except(...)`.",
    broken: `class Legal extends Review.as<Legal>()("Legal") {
  static rules = rules(this, ({ on }) => [
    // shadows Review root Approve arm:
    on(Legal.events.Approve, OverrideDone),
  ])
}`,
    fixed: `class Legal extends Review.as<Legal>()("Legal") {
  static rules = rules(this, ({ on }) => [
    on(Legal.events.Approve, OverrideDone).when(
      isExecutiveOverride,
    ),
  ])
}`,
    docTitle: "Component Definitions and Placements",
    docHref: "/docs/components/component-definitions-and-placements",
    searchTerms: ["Component.make", ".as()", "placement", "override", "shadow"],
    related: ["ShadowedHandler"],
  },
  {
    id: "RaisedEventNeedsListener",
    stage: "assembly",
    surface: "Violation",
    signature: "RaisedEventNeedsListener (Verified)",
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "Internal Events",
    summary:
      "A `.raise(Event)` action (or an Activity's `sends` list) targets an event with no listener anywhere in the state machine.",
    explanation:
      "Raising an event that no state listens to is always a dead send. The same check runs for Activity `sends` declarations as `ActivitySendNeedsListener`.",
    broken: `class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ entry }) => [
    entry().raise(Verified), // no state has on(Verified, ...)
  ])
}`,
    fixed: `class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ entry, on }) => [
    entry().raise(Verified),
    on(Verified, Ready),
  ])
}`,
    docTitle: "Actions: `.raise`",
    docHref: "/docs/actions/raise",
    searchTerms: ["ActivitySendNeedsListener", ".raise()", "sends", "private event"],
    related: ["ListenerMustHaveSource"],
  },
  {
    id: "AmbiguousResourceProvider",
    stage: "assembly",
    surface: "Violation",
    signature:
      'Violation { _tag: "AmbiguousResourceProvider", context: [{ path: "Working", detail: "Fast, Slow" }] }',
    guarantee: "Thrown by `Statechart.make`. No state machine is created.",
    subsystem: "Resources",
    summary:
      "Two guaranteed-active providers for the same Resource can both satisfy an unslotted Activity use.",
    explanation:
      "Motive resolves an unslotted Resource use automatically only when exactly one compatible provider is guaranteed active. When two providers are active together, name a slot with `R.slot(...)`, attach `.using(Slot)` on the `invoke`, and bind the intended provider explicitly.",
    broken: `class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Working, Done, Failed])
  static rules = rules(this, ({ provide }) => [
    provide(Fast),
    provide(Slow),
  ])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Fetch, makeClaim), // both Fast and Slow match
    on(Fetch.Done, Done),
    on(Fetch.Error, Failed),
  ])
}`,
    fixed: `class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Working, Done, Failed])
  static rules = rules(this, ({ provide }) => [provide(Fast)])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Fetch, makeClaim),
    on(Fetch.Done, Done),
    on(Fetch.Error, Failed),
  ])
}`,
    docTitle: "Providers and Requirement Closure",
    docHref: "/docs/resource-boundaries/providers-and-requirement-closure",
    searchTerms: ["Resource", "provide", "slot", ".using()", ".bind()"],
    related: [
      "ChildResourceSlotMustBeBound",
      "ResourceProviderDisciplineRequired",
      "ResourceRequirementsNotClosed",
    ],
  },
  {
    id: "ResourceProviderDisciplineRequired",
    stage: "assembly",
    surface: "TS2554 / Violation",
    signature:
      'TS2554: Expected 2 arguments, but got 1\nViolation { _tag: "ResourceProviderDisciplineRequired", context: [{ path: "", detail: "Pool" }] }',
    guarantee:
      "TypeScript rejects missing options with `TS2554` in typechecked builds; type-erased calls throw `Violation` at `Statechart.make` before any state machine is created.",
    subsystem: "Resource Scheduling",
    summary:
      "A classified Resource was mounted without a scheduling discipline (`TS2554` at compile time, `Violation` if types are erased).",
    explanation:
      "Calling `R.classify(...)` makes the provider options object mandatory, so `provide(Pool)` fails TypeScript with `TS2554` first in typechecked builds. When types are erased or assembled dynamically, `Statechart.make` throws `ResourceProviderDisciplineRequired`. Supply `fifo`, `strictPriority`, `boundedPriority`, or `weightedFair`. An unclassified Resource rejects an explicit discipline with `UnclassifiedProviderCannotTakeDiscipline`.",
    broken: `// Pool is classified as Urgent or Routine.
provide(Pool)`,
    fixed: `provide(Pool, {
  discipline: Resource.Discipline.strictPriority,
})`,
    docTitle: "Contention and Weighted Capacity",
    docHref: "/docs/capacity-and-settlement/contention-and-weighted-capacity",
    searchTerms: [
      "TS2554",
      "Resource.classify",
      "Resource.Discipline",
      "UnclassifiedProviderCannotTakeDiscipline",
      "ResourceWeightsMustCoverClasses",
    ],
    related: ["AmbiguousResourceProvider", "ResourceRequirementsNotClosed"],
  },
  {
    id: "ContractOutputMustMatchClosure",
    stage: "assembly",
    surface: "TS2345 / Violation",
    signature:
      'TS2345: Problem<"ContractOutputMustMatchClosure">\nViolation: ContractOutputMustMatchClosure (Planner)',
    guarantee:
      "TypeScript rejects closure with `TS2345` in typechecked builds; type-erased calls throw `Violation` at `contract.make` while leaving the contract handle open.",
    subsystem: "Forward Contracts & Recursion",
    summary:
      "Closing a `Statechart.contract` produced an output Schema that disagrees with the declared contract (`TS2345` at compile time, `Violation` if types are erased).",
    explanation:
      "A forward contract freezes the public interface before closing the root. TypeScript rejects an output mismatch with `TS2345` first in typechecked builds; dynamic or type-erased closure hits the assembly guard and throws `ContractOutputMustMatchClosure`. Use `Schema.Never` for a state machine that cannot complete, and match `error` to `chart.boundaryError` (including escalated errors). Closing the same contract twice throws `ContractMayCloseOnce`.",
    broken: `const PlannerContract = Statechart.contract({
  name: "Planner",
  output: Schema.String, // Planner has no Done state
  error: Schema.Never,
})
export const PlannerChart = PlannerContract.make(Planner)`,
    fixed: `const PlannerContract = Statechart.contract({
  name: "Planner",
  output: Schema.Never,
  error: Schema.Never,
})
export const PlannerChart = PlannerContract.make(Planner)`,
    docTitle: "`Statechart.contract`",
    docHref: "/docs/recursive-systems/statechart-contract",
    searchTerms: [
      "TS2345",
      "Statechart.contract",
      "ContractErrorMustMatchClosure",
      "ContractMissingPublicEvent",
      "ContractResourcesMustMatchClosure",
      "ContractMayCloseOnce",
    ],
    related: ["StateCompletionNeedsHandler"],
  },
  {
    id: "UpdateTargetMustRemainActive",
    stage: "runtime",
    surface: "StepDefect",
    signature: 'StepDefect { phase: "Decision", law: "UpdateTargetMustRemainActive" }',
    guarantee:
      "Macrostep rolls back to the last committed snapshot; caller sends receive `StepDefect`, while engine-driven steps escalate or park the root.",
    subsystem: "Macrosteps & Parallel Regions",
    summary:
      "A winning `.update(...)` targeted a state that another winning transition in the same microstep exited.",
    explanation:
      "Single-edge exit conflicts are caught by TypeScript, but two parallel regions reacting to the same event can conflict only at runtime: one region leaves the parallel parent while its peer runs a targetless `.update(...)` on a departing state.",
    broken: `// Reviewing
on(Rush, Shipped)
// Stock
on(Rush).update(Stock, ({ target }) => ({
  reserved: target.reserved + 1,
}))`,
    fixed: `// Reviewing
on(Rush, Shipped)
// Stock
on(Rush).update(Order, ({ target }) => ({
  reserved: target.reserved + 1,
}))`,
    docTitle: "Atomic Publication and Rollback",
    docHref: "/docs/understand/macrosteps-and-atomic-publication",
    searchTerms: ["StepDefect", "rollback", "parallel conflict", ".update()", "UpdateTargetMustBeActive"],
    related: ["TransitionPropsTargetMustBeEntered", "MicrostepLimitExceeded"],
  },
  {
    id: "MicrostepLimitExceeded",
    stage: "runtime",
    surface: "StepDefect",
    signature: 'StepDefect { phase: "Decision", law: "MicrostepLimitExceeded" }',
    guarantee:
      "Macrostep rolls back with nothing committed or published; caller sends receive `StepDefect`, while engine-driven steps escalate or park the root.",
    subsystem: "Run-to-Completion",
    summary:
      "Initial birth or a single external event triggered more than 256 microsteps without reaching rest.",
    explanation:
      "Initial entry counts toward the 256-microstep cap, so the broken `Ping`/`Pong` cycle below aborts during initial birth before any external event arrives. Unbounded `always` cycles, mutual `.raise(...)` ping-pong, or dynamic `.each` mappings that keep toggling keys abort cleanly instead of wedging the mailbox.",
    broken: `class Ping extends State.Atomic<Ping>()("Ping") {
  static rules = rules(this, ({ always }) => [
    always(Pong),
  ])
}
class Pong extends State.Atomic<Pong>()("Pong") {
  static rules = rules(this, ({ always }) => [
    always(Ping),
  ])
}`,
    fixed: `class Ping extends State.Atomic<Ping>()("Ping") {
  static rules = rules(this, ({ on }) => [on(Step, Pong)])
}
class Pong extends State.Atomic<Pong>()("Pong") {
  static rules = rules(this, ({ on }) => [on(Step, Ping)])
}
export const Relay = Statechart.make(Cycle, {
  accepts: [Step],
})`,
    docTitle: "Macrosteps and Microsteps",
    docHref: "/docs/understand/macrostep",
    searchTerms: ["256", "infinite loop", "always", ".raise()", "CascadeLimitExceeded"],
    related: ["UpdateTargetMustRemainActive", "UnconditionalSelfLoop"],
  },
  {
    id: "MalformedEvent",
    stage: "runtime",
    surface: "Fault",
    signature: "MalformedEvent { chartName, instanceId, address?, field? }",
    guarantee: "Rejected before transition selection. Sequence and timeline stay unchanged.",
    subsystem: "Engine Admission",
    summary: "An incoming command failed Schema decoding or carried a `PrimaryKey` mismatch.",
    explanation:
      "`field` names the first failing schema path (omitting private values) or `PrimaryKey.symbol` when `messageId` disagrees with the decoded event's `PrimaryKey`. At raw engine boundaries, pass JSON-encoded wire payloads rather than decoded class instances.",
    broken: `// Sending an empty summary against Schema.NonEmptyString:
yield* engine.send(TicketChart.name, id, {
  _tag: "Resolve", summary: "",
})`,
    fixed: 'yield* ticket.send.Resolve({ summary: "Fixed in build 42" })',
    docTitle: "Events, Selection, and Refusal",
    docHref: "/docs/understand/events-selection-and-refusal",
    searchTerms: ["MalformedInput", "PrimaryKey", "decode", "Schema", "wire payload"],
    related: ["EventTagMustBelongToChartAlphabet", "KeyTooLong"],
  },
  {
    id: "EventTagMustBelongToChartAlphabet",
    stage: "runtime",
    surface: "Fault",
    signature: "EventTagMustBelongToChartAlphabet { chartName, instanceId, address }",
    guarantee: "Rejected at engine admission. Sequence and timeline stay unchanged.",
    subsystem: "Engine Admission",
    summary: "A raw send used an event tag that is unknown or not listed in the chart's public `accepts`.",
    explanation:
      "Private raised events (such as `Verified`) and unqualified tags for namespaced components (`Approve` instead of `Legal/Approve`) are excluded from public admission unless listed in `accepts`.",
    broken: `// Verified is only raised internally, not listed in accepts:
yield* engine.send(TicketChart.name, id, { _tag: "Verified" })`,
    fixed: `yield* engine.send(TicketChart.name, id, {
  _tag: "Assign", assignee: "Sam",
})`,
    docTitle: "Events, Selection, and Refusal",
    docHref: "/docs/understand/events-selection-and-refusal",
    searchTerms: ["accepts", "private event", "qualified tag", "namespace", "alphabet"],
    related: ["AcceptedEventMustBelongToChart", "MalformedEvent"],
  },
  {
    id: "Conflict",
    stage: "runtime",
    surface: "Fault",
    signature: "Conflict { chartName, instanceId, address, key }",
    guarantee: "Rejected against the retained receipt; original committed step stays intact.",
    subsystem: "Receipts & Idempotency",
    summary: "A keyed command reused a `PrimaryKey` with different payload bytes.",
    explanation:
      "Within the receipt retention window, resending the exact same keyed command recovers its original receipt. Changing the payload under the same key fails with `Conflict` instead of silently overwriting or replaying stale data.",
    broken: `yield* chat.send.PostMessage({
  editId: "edit-7", body: "First draft",
})
// Reusing editId "edit-7" with new text fails Conflict:
yield* chat.send.PostMessage({
  editId: "edit-7", body: "Second draft",
})`,
    fixed: `// Retry with original bytes, or mint a new key:
yield* chat.send.PostMessage({
  editId: "edit-8", body: "Second draft",
})`,
    docTitle: "Determinism, Canonical Form, and Identity",
    docHref: "/docs/understand/determinism-canonical-ir-and-identity",
    searchTerms: ["PrimaryKey", "idempotency", "duplicate", "receipt", "InputMismatch"],
    related: ["ReceiptExpired", "KeyTooLong"],
  },
  {
    id: "ReceiptExpired",
    stage: "runtime",
    surface: "Fault",
    signature: "ReceiptExpired { chartName, instanceId, address, key }",
    guarantee: "No new step committed. Prior outcome is unknown because the receipt aged out.",
    subsystem: "Receipts & Idempotency",
    summary: "A keyed retry arrived after the chart's receipt retention window pruned that key.",
    explanation:
      "Rather than guessing that an old keyed command never ran and duplicating work, Motive returns `ReceiptExpired`. Read the current snapshot or timeline to verify whether the earlier business edit landed before deciding to send a fresh keyed command.",
    broken: `// Blindly retrying a stale keyed
// command after receipt pruning:
yield* Effect.retry(
  chat.send.PostMessage(original),
  Schedule.spaced("1 hour"),
)`,
    fixed: `yield* chat.send
  .PostMessage(original)
  .pipe(
    Effect.catchTag(
      "ReceiptExpired",
      () => chat.snapshot,
    ),
  )`,
    docTitle: "Determinism, Canonical Form, and Identity",
    docHref: "/docs/understand/determinism-canonical-ir-and-identity",
    searchTerms: ["retention", "pruned", "lost reply", "retry", "idempotency"],
    related: ["Conflict", "CheckpointIncompatible"],
  },
  {
    id: "ResourceRequirementsNotClosed",
    stage: "runtime",
    surface: "Fault",
    signature: "ResourceRequirementsNotClosed { chartName, instanceId, requirements: [...] }",
    guarantee: "`start()` fails before birth; no instance is created.",
    subsystem: "Resources & Registration",
    summary:
      "Starting a root chart failed because one or more Resource requirements have no bound provider.",
    explanation:
      "A chart with open Resource requirements can register for spawning by a parent, but starting it directly as a root requires every need (even in states entered later) to be closed by a local `provide(...)` or a cross-root slot binding in `toLayer`.",
    broken: `// Worker requires Pool slot, registered without binding it:
const Live = WorkerChart.toLayer(handlers)
// worker.start() fails with ResourceRequirementsNotClosed`,
    fixed: `const PoolHandle = PoolChart.resource(Fast)
const Live = WorkerChart.toLayer(handlers, {
  slots: { Pool: PoolHandle.instance(() => poolInstanceId) },
})`,
    docTitle: "Providers and Requirement Closure",
    docHref: "/docs/resource-boundaries/providers-and-requirement-closure",
    searchTerms: ["slots", "toLayer", "Unresolved", "Ambiguous", "start()"],
    related: [
      "ChildResourceSlotMustBeBound",
      "AmbiguousResourceProvider",
      "ResourceProviderDisciplineRequired",
    ],
  },
  {
    id: "InstanceParked",
    stage: "runtime",
    surface: "Fault",
    signature: "InstanceParked { chartName, instanceId, incidentId }",
    guarantee: "Root instance is frozen at its last committed sequence; timeline stays readable.",
    subsystem: "Operations & Supervision",
    summary: "An unhandled defect parked the root instance, blocking fresh commands and snapshot reads.",
    explanation:
      "When an Activity or child defect escapes supervision (or a root cannot admit an outcome), Motive parks the root with a durable incident record. List parked roots via `StatechartOps.listParked`, fix the underlying fault, and pass the current `incidentId` to `redriveParked` or `interruptParked` (stale IDs fail with `ParkIncidentConflict`).",
    broken: `// Sending directly while the root is parked
// fails with InstanceParked:
yield* ticket.send.Assign({ assignee: "Sam" })`,
    fixed: `const ops = yield* StatechartEngine.StatechartOps
const incidents = yield* ops.listParked(TicketChart.name)
const parked = incidents.find(
  (entry) => entry.incidentId === error.incidentId,
)
if (parked) {
  yield* ops.redriveParked({
    target: parked.target,
    expectedIncidentId: parked.incidentId,
  })
}`,
    docTitle: "Incidents & Parking",
    docHref: "/docs/operations/incidents-and-parking",
    searchTerms: [
      "StatechartOps",
      "listParked",
      "redriveParked",
      "interruptParked",
      "ParkIncidentConflict",
      "Incident",
    ],
    related: ["MigrationParkedInstance"],
  },
  {
    id: "CheckpointIncompatible",
    stage: "runtime",
    surface: "Fault",
    signature:
      'CheckpointIncompatible { chartName, instanceId, seq, artifact, phase: "BeforeCommit" | "Reply" | "Read", evidence }',
    guarantee:
      "`BeforeCommit` and `Read` committed no new step. For `CheckpointIncompatible`, `Reply` means the step committed but the reply could not be decoded.",
    subsystem: "Persistence, Recovery & Upgrades",
    summary: "Motive could not decode data, or a storage operation failed (`StorageError`).",
    explanation:
      "For `StorageError`, restore the connection or resolve the lock or transaction failure. After `BeforeCommit` or `Read`, retry without migrating the chart. Inspect saved state if the phase is `Unknown` or if `AfterCommit` reports `ReplyUnavailable`. For `CheckpointIncompatible`, check `artifact`. Deploy a compatible decoder for a checkpoint, resume plan, or committed reply, or run a live migration for incompatible state. If a queued `Event` fails to decode, fix the event codec. This can happen at `seq: 0`, before any checkpoint exists. To recover a committed reply, retry only within the receipt window with the original `PrimaryKey` and encoded content.",
    broken: `// Blindly retrying PostMessage without checking phase
// (and unsafe if PostMessage has no PrimaryKey):
yield* Effect.retry(
  chat.send.PostMessage(original),
  Schedule.recurs(2),
)`,
    fixed: `// With a PrimaryKey on PostMessage, retry only on Reply
// to recover the saved receipt:
yield* chat.send.PostMessage(original).pipe(
  Effect.catchTag("CheckpointIncompatible", (error) =>
    error.phase === "Reply"
      ? chat.send.PostMessage(original)
      : Effect.fail(error),
  ),
)`,
    docTitle: "Persistence & Recovery",
    docHref: "/docs/run-and-observe/persistence-and-recovery",
    searchTerms: [
      "StorageError",
      "phase",
      "BeforeCommit",
      "AfterCommit",
      "Reply",
      "ChangesHistoryGap",
      "GenerationOutcomeUnknown",
    ],
    related: ["ReceiptExpired", "MigrationParkedInstance"],
  },
  {
    id: "KeyTooLong",
    stage: "runtime",
    surface: "Fault",
    signature:
      'KeyTooLong { chartName, instanceId, kind: "FamilyKey" | "MessageId" | "ResourceKey" | "RequestId" | "MigrationId" | "MigrationEpoch", site?, bytes, limit }',
    guarantee:
      "Rejected before commit; key value is omitted from the error message to protect private data.",
    subsystem: "Engine & Database Limits",
    summary:
      "A dynamic key exceeded Motive's cross-engine JSON index limit (1,100 bytes; 700 bytes for paths and migration IDs).",
    explanation:
      "Every engine enforces the same limits so state machines portable to PostgreSQL never fail index width checks (2,704-byte index row cap). Hash long external keys or store full payloads in state fields or behind a Resource.",
    broken: `// Using an unbounded raw prompt as a dynamic family key:
invoke(Workers, ({ state }) => [
  [state.rawPrompt, { prompt: state.rawPrompt }] as const,
])`,
    fixed: `// Key by a short stable ID or SHA-256 hex digest;
// keep the full text in input:
invoke(Workers, ({ state }) => [
  [state.promptId, { prompt: state.rawPrompt }] as const,
])`,
    docTitle: "Keys and Incarnation Identity",
    docHref: "/docs/multiplicity/keys-and-incarnation-identity",
    searchTerms: ["FamilyKey", "MessageId", "ResourceKey", "RequestId", "MigrationId", "1100", "700"],
    related: ["MalformedEvent", "Conflict"],
  },
  {
    id: "MigrationParkedInstance",
    stage: "runtime",
    surface: "MigrationError",
    signature: "MigrationParkedInstance { chartName, instanceId }",
    guarantee: "Rejected during preflight before any fence commits or checkpoint changes.",
    subsystem: "Live Migrations",
    summary:
      "`migrate` or `migrateTree` refused to upgrade a tree while the root or a descendant is parked.",
    explanation:
      "Live migration preflight scans running and retrying members for parked incidents and open fences (`MigrationFenceActive`). Resolve parked incidents through `StatechartOps` first, or close an orphaned epoch with `abort({ epoch })` / `recoverOrphaned`.",
    broken: `// Running migrateTree while the root is parked:
yield* StatechartMigration.migrateTree({
  declaration, rootId, child,
})`,
    fixed: `const ops = yield* StatechartEngine.StatechartOps
const parked = yield* ops.listParked(declaration.from.name)
if (!parked.some((p) => p.target.instanceId === rootId)) {
  yield* StatechartMigration.migrateTree({
    declaration, rootId, child,
  })
}`,
    docTitle: "Migrations",
    docHref: "/docs/versioning-and-migrations/migrations",
    searchTerms: [
      "MigrationFenceActive",
      "MissingAncestorFence",
      "StaleMigrationEpoch",
      "migrateTree",
      "StatechartMigration",
    ],
    related: ["InstanceParked", "CheckpointIncompatible"],
  },
  {
    id: "ListenerMustHaveSource",
    stage: "lint",
    surface: "motive-lint",
    signature: "Resolve has no source in Ticket. Accept it, raise it or send it from a mounted Activity.",
    guarantee: "Static advisory only. Does not block `Statechart.make` unless enforced in CI.",
    subsystem: "Lint Advisories",
    summary:
      "A state listens for an event that is neither in `accepts`, raised internally, nor sent by a mounted Activity.",
    explanation:
      "Leaving a public command out of `accepts` is valid for private listeners, so `Statechart.make` allows it. Turn on `--unsourced-listeners` or `analyzeChart(chart, { unsourcedListeners: true })` to catch forgotten public commands.",
    broken: `// Assigned listens to Resolve, but Resolve is not in accepts:
export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign],
})`,
    fixed: `export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, Resolve],
})`,
    docTitle: "Chart Style & Linting",
    docHref: "/docs/lint/overview",
    searchTerms: ["--unsourced-listeners", "analyzeChart", "accepts", "forgotten command"],
    related: ["AcceptedEventMustBelongToChart", "RaisedEventNeedsListener", "ShadowedHandler"],
  },
  {
    id: "ShadowedHandler",
    stage: "lint",
    surface: "motive-lint",
    signature: "Assign in rule 2 is already handled by rule 1",
    guarantee: "Static advisory only. Written rule order picks the first match at runtime.",
    subsystem: "Lint Advisories",
    summary:
      "An earlier unconditional rule on the same state always handles the trigger before a later rule is reached.",
    explanation:
      "Motive picks the first enabled rule in written order on a state. Placing a guarded specialty arm after an unguarded catch-all for the same event makes the second arm unreachable.",
    broken: `static rules = rules(this, ({ on }) => [
  on(Assign, Assigned, makeAssignee),
  on(Assign, Escalated).when(isVip), // shadowed by rule 1
])`,
    fixed: `static rules = rules(this, ({ on }) => [
  on(Assign, Escalated).when(isVip),
  on(Assign, Assigned, makeAssignee),
])`,
    docTitle: "Chart Style & Linting",
    docHref: "/docs/lint/overview",
    searchTerms: ["--shadowed-handlers", "analyzeChart", "rule order", "unreachable"],
    related: ["ListenerAlwaysPreempted", "HostArmMustNotShadowDefinitionArm", "ListenerMustHaveSource"],
  },
  {
    id: "UnconditionalSelfLoop",
    stage: "lint",
    surface: "motive-lint",
    signature: "always targets Polling. Add a guard or wait for an event.",
    guarantee:
      "Static advisory flagging a potential infinite self-loop before runtime can hit `MicrostepLimitExceeded`.",
    subsystem: "Lint Advisories",
    summary:
      "An unguarded `always` rule targets its own state, risking a 256-microstep abort unless an earlier rule leaves first.",
    explanation:
      "Eventless `always` edges drain immediately after entry. An unguarded self-target creates a potential infinite loop (an earlier `always` edge can still settle or leave before this rule fires, so the check stays an opt-in advisory rather than an assembly error). Add a guard or wait for an accepted event.",
    broken: `class Polling extends State.Atomic<Polling>()("Polling") {
  static rules = rules(this, ({ always }) => [
    always(Polling),
  ])
}`,
    fixed: `class Polling extends State.Atomic<Polling>()("Polling") {
  static rules = rules(this, ({ on }) => [
    on(Step, Polling),
  ])
}
export const Poller = Statechart.make(Polling, {
  accepts: [Step],
})`,
    docTitle: "Chart Style & Linting",
    docHref: "/docs/lint/overview",
    searchTerms: ["--unconditional-self-loops", "analyzeChart", "always", "MicrostepLimitExceeded"],
    related: ["MicrostepLimitExceeded"],
  },
]

export function filterDiagnostics(
  entries: readonly DiagnosticEntry[],
  query: string,
  stage: keyof typeof stages,
): readonly DiagnosticEntry[] {
  const tokens = query.toLowerCase().trim().split(/\s+/u)
  return entries.filter((entry) => {
    if (stage !== "all" && stage !== entry.stage) return false
    const text = [
      entry.id,
      entry.surface,
      entry.signature,
      stages[entry.stage],
      entry.subsystem,
      entry.summary,
      entry.explanation,
      entry.guarantee,
      entry.broken,
      entry.fixed,
      ...entry.searchTerms,
    ]
      .join(" ")
      .toLowerCase()
    return tokens.every((token) => text.includes(token))
  })
}

import { onExplorable } from "../../demos/on/OnExplorable.js"
import { defineLesson } from "../authoring.js"

export const on = defineLesson({
  id: "events-and-transitions/on",
  title: "on",
  pageLayout: "reference",
  examplePrefix: "on",
  deck: "Use `on(...)` to choose a trigger, a target and the data each state needs on entry.",
  summary:
    "Reference for on(...) overloads in Rules.of, producers, tuple triggers, tagged unions, .except(...) complements, match branches, re-entry and diagnostics.",
  keywords: [
    "on",
    "Rules.of",
    "transitions",
    "producer",
    "tuple trigger",
    "except",
    "complement",
    "TaggedUnion",
    "targetless",
    "multi-target",
    "reenter",
    "when",
    "match",
    "History",
    "Refused",
  ],
  symbols: [
    "on",
    "Rules.of",
    ".except",
    ".when",
    ".reenter",
    ".update",
    "match",
    "Schema.TaggedUnion",
    "Schema.Union",
    "State.done",
    "State.error",
    "State.defect",
  ],
  diagnostics: [
    "EnteredStatesNeedProducers",
    "TargetOfFieldedStateNeedsProducer",
    "TransitionPropsTargetMustBeEntered",
    "ExactConstructorInputRequired",
    "ParallelTargetsNeedProducerPairs",
    "TargetsMustBeOrthogonal",
    "DuplicateEntryProducer",
    "UnionEdgeProducerBelongsToExcept",
    "UnionNeedsRemainingMember",
    "InvalidUnionExclusions",
    "UnionMustCoverAlphabet",
    "UnionExclusionsMustMatchSiblings",
    "OneUnionPerTransitionList",
    "ReentryNeedsTarget",
    "ReentryNeedsProducer",
    "ReentryMustTargetSourceOrDescendant",
    "ReenterOnce",
    "GuardMayAppearOnce",
    "UseActiveOrInactive",
    "StateCannotBeEvent",
    "AcceptedEventMustBelongToChart",
    "ListenerMustHaveSource",
    "TargetMustBelongToChart",
    "InertStateCannotDeclareRules",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "how-on-dispatches",
      heading: "How on(...) dispatches",
      blocks: [
        {
          _tag: "Paragraph",
          text: "On the source state, declare `static rules = rules(this, ({ on }) => [...])`. For example, `on(Unlock, Open, makeOpen)` enters `Open` with data from `makeOpen`.",
        },
        {
          _tag: "Paragraph",
          text: "From each active leaf in document order, Motive walks up to the first enabled rule in written order. If none applies, the send returns `Refused` and the sequence stays put.",
        },
      ],
    },
    {
      id: "live-lab",
      heading: "Vault dispatch and producers",
      blocks: [
        {
          _tag: "Explorable",
          ...onExplorable,
          outcome:
            "Sending Lock or Ping while Sealed returns Refused with seq unchanged. Unlock enters Open with required badge data. Ping runs targetless without leaving Open. Repeating Unlock re-enters Open with fresh data. Lock and EmergencySeal share a tuple rule back to Sealed. Audit enters Inspecting with both parallel regions via a producer pair list. In Inspecting, the Unlock guard declines and .except([Unlock]) excludes it. Ping, Lock, EmergencySeal and Audit match the complement.",
        },
        {
          _tag: "Paragraph",
          text: "The lab runs `Simulator.make(VaultChart)`. In `Open`, compare the exits and entries for `Ping` and `Unlock`. In `Inspecting`, `Unlock` fails its guard and `Ping` matches the complement.",
        },
      ],
    },
    {
      id: "signature-reference",
      heading: "Annotated on(...) signatures",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The first argument chooses the trigger set. The second chooses a target state, parallel targets or a `match` builder. The third supplies entry data. With a plain `Schema.Union`, put the producer on `.except(...)` so TypeScript can narrow `event` to the remaining members.",
        },
        {
          _tag: "Paragraph",
          text: "Bind `Rules.of<typeof Root>()` to `rules` once per state machine. Declare public commands in `Statechart.make(Root, { accepts: [...] })`. Use `.raise(...)` or an Activity’s declared `sends` to reach private listeners.",
        },
        {
          _tag: "Paragraph",
          text: "A trigger can also be a completion like `State.done(S)` or `State.error(S)`, a scoped defect via `State.defect(S)`, a work outcome like `Reminder.Done` or a child emission like `Child.emits.Progress`. These channels come from the state machine itself and stay out of `accepts`.",
        },
        {
          _tag: "Paragraph",
          text: "`on-signatures.ts` extends the lab’s `Vault` with a badge guard, an `Audit` decision using `match`, history and `Schema.TaggedUnion` quick actions. It adds the new commands to `AllVaultEvents` and exports `ExtendedVaultChart`.",
        },
        {
          _tag: "Code",
          filename: "on-signatures.ts",
          language: "ts",
          expand: false,
          code: `import {
  HistoryDefault,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Unlock = Schema.TaggedStruct("Unlock", { badge: Schema.NonEmptyString })
const Ping = Schema.TaggedStruct("Ping", {})
const Audit = Schema.TaggedStruct("Audit", { inspector: Schema.NonEmptyString })
const Lock = Schema.TaggedStruct("Lock", {})
const EmergencySeal = Schema.TaggedStruct("EmergencySeal", {
  reason: Schema.NonEmptyString,
})
const Resume = Schema.TaggedStruct("Resume", {})
const QuickAction = Schema.TaggedUnion({ ResetPings: {}, Touch: {} })

// Schema.Union (members, no .cases) triggers the .except(...) complement builder.
const AllVaultEvents = Schema.Union([
  Unlock,
  Ping,
  Audit,
  Lock,
  EmergencySeal,
  Resume,
  QuickAction.cases.ResetPings,
  QuickAction.cases.Touch,
])

const rules = Rules.of<typeof Vault>()

export class Vault extends State.Compound<Vault>()("Vault", {
  pings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Sealed, Open, Inspecting, LastActive])
}

export class Sealed extends State.Atomic<Sealed>()("Sealed", {
  note: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("initial")),
  ),
}) {
  static rules = rules(this, ({ on }) => [
    // 1. Open requires a badge. Supply it with a positional producer.
    on(Unlock, Open, ({ event }) => ({ badge: event.badge }))
      .when(({ event }) => event.badge.length > 1),

    // 2. Supply both parallel targets and their parent with a pair list.
    on(
      Audit,
      [DoorCheck, SensorCheck],
      [
        [Inspecting, ({ event }) => ({ inspector: event.inspector })],
        [DoorCheck, () => ({ bolt: "checked" })],
        [SensorCheck, () => ({ seal: "armed" })],
      ],
    ),

    // 3. HistoryDefault owns the fallback data for a history target.
    on(Resume, LastActive),

    // 4. Single case picked from a Schema.TaggedUnion via .cases.<Tag>.
    on(QuickAction.cases.Touch).update(Vault, ({ target }) => ({
      pings: target.pings + 1,
    })),
  ])
}

export class Open extends State.Atomic<Open>()("Open", {
  badge: Schema.NonEmptyString,
  unlocks: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) {
  static rules = rules(this, ({ on }) => [
    // 5. Targetless Ping updates Vault and keeps Open’s badge and unlocks.
    on(Ping).update(Vault, ({ target }) => ({ pings: target.pings + 1 })),

    // 6. Handle both cases of a Schema.TaggedUnion without .except(...).
    on(QuickAction).update(Vault, ({ target, event }) => ({
      pings: event._tag === "ResetPings" ? 0 : target.pings + 1,
    })),

    // 7. Re-entry exits Open and constructs a fresh instance.
    on(Unlock, Open, ({ state, event }) => ({
      badge: event.badge,
      unlocks: state.unlocks + 1,
    })).reenter(),

    // 8. The tuple gives event the type Lock | EmergencySeal.
    on([Lock, EmergencySeal], Sealed, ({ event }) => ({
      note: event._tag === "EmergencySeal" ? event.reason : "locked",
    })),

    // 9. The first match wins. Close the decision with .orElse(...).
    on(Audit, ({ match }) =>
      match
        .when(
          ({ event }) => event.inspector === "Lead",
          (then) =>
            then(
              [DoorCheck, SensorCheck],
              [
                [Inspecting, ({ event }) => ({ inspector: event.inspector })],
                [DoorCheck, () => ({ bolt: "checked" })],
                [SensorCheck, () => ({ seal: "armed" })],
              ],
            ),
        )
        .orElse((then) => then(Sealed)),
    ),
  ])
}

export class Inspecting extends State.Parallel<Inspecting>()("Inspecting", {
  inspector: Schema.NonEmptyString,
}) {
  static states = States.make(() => [DoorCheck, SensorCheck])
  static rules = rules(this, ({ on }) => [
    // Unlock stays excluded even when its guard declines.
    on(Unlock).when(() => false),

    // 10. The producer sees the remaining events after .except(...).
    on(AllVaultEvents, Sealed).except([Unlock], ({ event }) => ({
      note: "complement:" + event._tag,
    })),
  ])
}

export class DoorCheck extends State.Atomic<DoorCheck>()("DoorCheck", {
  bolt: Schema.String,
}) {}
export class SensorCheck extends State.Atomic<SensorCheck>()("SensorCheck", {
  seal: Schema.String,
}) {}

export class LastActive extends State.DeepHistory()("LastActive") {
  static default = HistoryDefault.make(this, () => Sealed)
}

export const ExtendedVaultChart = Statechart.make(Vault, {
  accepts: AllVaultEvents,
})`,
          caption: "In Open, only the lead inspector can start an audit. Other inspectors seal the vault.",
        },
        {
          _tag: "Table",
          headers: ["Form", "Active states and data", "Producer rule", "Details"],
          rows: [
            [
              "`on(E)`",
              "Stops ancestor lookup on this path. The rule itself exits and enters nothing. A rule in another parallel region can still exit both regions.",
              "Forbidden (no target). Use `.update(S, ...)` to patch active state fields.",
              "[Targetless on](/docs/events-and-transitions/targetless-on)",
            ],
            [
              "`on(E, Target)`",
              "Enters the target path and its defaults. Self-targets and moves from a compound state to its descendants retain the source.",
              "Omit if no entered state needs input. A terminal whose decoded result excludes `undefined` still needs a producer in TypeScript.",
              "[Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions)",
            ],
            [
              "`on(E, Target, produce)`",
              "Same topology as `on(E, Target)`, constructing `Target` from `produce`. For `State.Done` / `State.Error`, return `value` / `error` directly.",
              "Supply required fields on entry. A retained self-target takes no producer unless you chain `.reenter()`.",
              "[Data & Facets](/docs/data-and-queries/data-and-facets)",
            ],
            [
              "`on(E, Target, [[A, pA], [B, pB]])`",
              "Enters `Target` along with fielded ancestors or default descendants, constructing each named state once.",
              "Use pairs if another entered state needs input. Name each state at most once.",
              "[Compound States](/docs/state-modeling/compound-states)",
            ],
            [
              "`on(E, [A, B], [[Parent, p], [A, a], [B, b]])`",
              "Enters two or more orthogonal targets together. Other parallel regions enter by default.",
              "Use pairs for entry data. Omit the list if no entered state needs input.",
              "[Parallel States](/docs/state-modeling/parallel-states)",
            ],
            [
              "`on(E, History)`",
              "Restores recorded data and states when available. Otherwise the history default supplies the fallback path and actions.",
              "Supply pairs for any newly entered ancestors that need input, including the history owner. Give the fallback target its data in `HistoryDefault.make(...)`.",
              "[Deep History](/docs/completion-and-history/deep-history)",
            ],
            [
              "`on([A, B], ...)`",
              "Shares a rule across two or more distinct triggers. `event` is the union of decoded payloads.",
              "Follows the target form chosen on the rule.",
              "[Event Schemas](/docs/events-and-transitions/event-schemas)",
            ],
            [
              "`on(TaggedUnion, ...)`",
              "Handles every case of a `Schema.TaggedUnion`. Pick one with `Action.cases.Tag`.",
              "Follows the target form directly. No `.except(...)` required.",
              "[Event Schemas](/docs/events-and-transitions/event-schemas)",
            ],
            [
              "`on(All, Target).except([X], produce)`",
              "Handles the remaining members of a plain `Schema.Union`. A declined sibling stays excluded.",
              "Omit the producer for default entry or use `on(All).except([X])` to stay in place.",
              "[Complements](/docs/events-and-transitions/on#tuples-unions-and-except)",
            ],
            [
              "`on(E, ({ match }) => ...)`",
              "Tries branches in order. The first match chooses its own target, producer and actions.",
              "Supply data in `then(Target, produce)`. Close with `.orElse(...)` or `.exhaustive()`.",
              "[match](/docs/events-and-transitions/match)",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For an external transition, Motive exits active states below the nearest compound state strictly above the source and all targets. If there is no such state, the root exits too. A composite self-target can reset its children even when it retains the source. A targetless rule causes no exits of its own.",
        },
        {
          _tag: "Paragraph",
          text: "In parallel regions, a targetless rule can run alongside a transition that exits both regions. A shared ancestor rule runs once. If two rules exit overlapping sets of states, the descendant source wins. Otherwise, among conflicting peers the earlier region wins.",
        },
      ],
    },
    {
      id: "producers-and-reentry",
      heading: "When a producer is required, optional or forbidden",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Explicit entry producers run after exit and transition actions, before any entry action (including defaults for omitted fields on that state). When a child has no explicit producer, its constructor defaults run when Motive installs that child, after the parent’s entry actions. A producer can be a callback `({ state, event, meta }) => input`, a `Query`, a `Query.fn` or a callback returning a `Query`. A positional producer must justify strict reads from the source configuration. In a `match.when` arm it can also use the guard’s proof.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Required fields.",
              detail:
                "Supply input for every entered state with required fields, including intervening ancestors and default descendants. TypeScript reports `EnteredStatesNeedProducers`. Assembly checks the same path for `TargetOfFieldedStateNeedsProducer`.",
            },
            {
              lead: "Optional input.",
              detail:
                "Ordinary states need no producer if every field is optional (`Schema.optionalKey`) or has a constructor default (`Schema.withConstructorDefault`). You can override defaults with a producer. Void terminals need no input.",
            },
            {
              lead: "Terminal payloads.",
              detail:
                "For a terminal whose decoded result type excludes `undefined`, supply a producer even if the schema has a constructor default. A `State.Done` with a defaulted `Schema.String` result can be constructed at runtime, but omitting its producer gives `EnteredStatesNeedProducers` in TypeScript (whereas a defaulted `Schema.UndefinedOr(Schema.String)` or void terminal can omit it).",
            },
            {
              lead: "Exact shape.",
              detail:
                "For ordinary states, return the constructor input `State.PropsOf<typeof Target>`. Missing, mistyped or extra fields can trigger `ExactConstructorInputRequired`. For `State.Done` and `State.Error`, return the result or error directly, without a `{ value }` or `{ error }` wrapper.",
            },
            {
              lead: "Single producer or pairs.",
              detail:
                "`on(E, Target, produce)` constructs only `Target`. If a parent or default child needs input too, use `[[Parent, makeParent], [Target, makeTarget]]`. With multiple targets, always use pairs for entry data. Supply each state at most once.",
            },
            {
              lead: "Retained states.",
              detail:
                "On `Open`, a self-target retains `Open`. Use `.update(Open, ...)` to patch its fields and keep its work alive. To replace it with fresh data, chain `.reenter()` after `on(Unlock, Open, makeOpen)`. A producer for a state that never enters fails `TransitionPropsTargetMustBeEntered`.",
            },
            {
              lead: "History.",
              detail:
                "`State.ShallowHistory` and `State.DeepHistory` never become active. If entering the history owner `Working` requires data, use `on(Resume, LastWorking, [[Working, makeWorking]])`. With no saved record, `HistoryDefault.make(this, () => Fallback, produce)` supplies the fallback target’s data.",
            },
          ],
        },
      ],
    },
    {
      id: "tuples-unions-and-except",
      heading: "Tuple triggers, tagged unions, namespaces and .except(...)",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              lead: "Tuple triggers.",
              detail:
                "Pass at least two distinct triggers as a tuple to `on([A, B], ...)`. You can mix event schemas, addressed events, completions and work outcomes. Callbacks receive their decoded union in `event`. A Query can read `Query.event([A, B])`. Use a fixed tuple (`FixedTupleRequired`). Repeated trigger identities fail `DuplicateDeclaration`.",
            },
            {
              lead: "Tagged unions.",
              detail:
                "`Schema.TaggedUnion({ Increment: {}, Decrement: {} })` exposes `.cases`. Listen for both with `on(Action, ...)` or pick one with `on(Action.cases.Increment, ...)`. Neither needs exclusions.",
            },
            {
              lead: "Namespaces.",
              detail:
                'With `Namespace.make("App", ...)`, `on(App, ...)` handles every member of that namespace and `on(App.SetCount, ...)` handles one qualified address.',
            },
            {
              lead: "Alphabet complements.",
              detail:
                "A plain `Schema.Union` exposes `.members` without `.cases`. Call `on(All, Target).except([X], produce)` before chaining guards or actions. Putting the producer on `on` gives `UnionEdgeProducerBelongsToExcept`. Adding one to a targetless complement gives `TargetRequired`.",
            },
            {
              lead: "Coverage.",
              detail:
                "Each rule list can have one complement. Its union must cover every incoming event in the state machine, including private listeners. Exclude exactly the event addresses handled by siblings on this state, once each, leaving at least one member. Even `on(Unlock).when(() => false)` counts. When its guard declines, `Unlock` cannot fall through to `.except([Unlock])`.",
            },
          ],
        },
      ],
    },
    {
      id: "modifiers-and-match",
      heading: "Chaining .when(...), .reenter(), actions and match",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An arm from `on(...)` or `.except(...)` can chain actions in written order, including `.update`, `.raise`, `.emit`, `.send`, `.restart`, `.cancel` and `.acknowledge`. On a failure channel that supports it, `.escalate()` forwards the cause alone, without a target or other actions.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`.when(guard)`",
              detail:
                "Pass a boolean callback, a boolean `Query`, a callback returning one or a structural guard. Place the guard before actions that rely on its proof. A false guard lets the next rule try, then ancestors.",
            },
            {
              lead: "Combining guards.",
              detail:
                "`Guard.and` and `Guard.or` take at least two structural guards or boolean `Query` values. TypeScript rejects plain callbacks here. To negate `Guard.active(S)`, use `Guard.inactive(S)` and vice versa. Wrapping either in `Guard.not` gives `UseActiveOrInactive`. You can negate `Guard.done(S)` with `Guard.not`. See [Guards](/docs/events-and-transitions/guards).",
            },
            {
              lead: "`.reenter()`",
              detail:
                "Every target must be the source or a descendant. Re-entering a fielded source requires fresh input for its required fields. You cannot patch that source with `.update` on the way out (`UpdateTargetMustRemainActive`). See [.reenter](/docs/events-and-transitions/reenter).",
            },
            {
              lead: "`on(E, ({ match }) => ...)`",
              detail:
                "The first matching `.when` or `.tag` arm wins. A literal `.tag` removes its case from later arms. Only `State.done(...)` supports outcome patterns such as `match.when([[Legal, Legal.Approved]], ...)`. Use `then(Target, produce)`, stay with `then()` or start with `then.update(...)` or `then.emit(...)`. Put guards inside the decision. An outer guard is invalid (`GuardNotAllowed`). Close with `.orElse(...)` or, after covering every tag, `.exhaustive()` (`BranchesMustBeTotal`, `MatchMustBeExhaustive`). See [match](/docs/events-and-transitions/match).",
            },
          ],
        },
      ],
    },
    {
      id: "diagnostics",
      heading: "Compile-time, assembly and lint diagnostics",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Only atomic, compound and parallel states can declare rules. Each table needs at least one entry (`NonEmptyTransitionTable`). TypeScript checks arguments as you write them. When `Statechart.make` evaluates declarations, it also compiles and checks the whole graph. Optional lint can flag a listener with no sender. See [Diagnostics](/docs/understand/laws) for checks across the state machine.",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "Triggering mistake", "Repair"],
          rows: [
            [
              "`EnteredStatesNeedProducers`",
              "TypeScript",
              "A producer is missing for a required field or a terminal payload whose decoded type excludes `undefined`.",
              "Pass a single producer for the target or a pair list covering every entered state that needs input.",
            ],
            [
              "`TargetOfFieldedStateNeedsProducer`",
              "Assembly",
              "Dynamic assembly bypasses the type check and leaves required data missing.",
              "Supply constructor input for the named state path, or add defaults via `Schema.withConstructorDefault`.",
            ],
            [
              "`TransitionPropsTargetMustBeEntered`",
              "TypeScript, assembly, execution",
              "A producer names a state the transition never enters, such as a retained source.",
              "Patch a retained state with `.update(...)`, rebuild the source with `.reenter()` or remove the extra pair.",
            ],
            [
              "`ExactConstructorInputRequired`",
              "TypeScript",
              "A producer returns missing, mistyped or excess fields, or erases the result type.",
              "Return exact constructor input for the state or the raw terminal payload.",
            ],
            [
              "`ParallelTargetsNeedProducerPairs`",
              "TypeScript",
              "Positional single producer passed to a multi-target transition `on(E, [A, B], produce)`.",
              "Pass a pair list keyed by the entered state classes.",
            ],
            [
              "`TargetsMustBeOrthogonal`",
              "TypeScript, assembly",
              "Targets overlap or meet first at a compound state. Assembly also rejects history in a target tuple.",
              "Target distinct states in separate regions of an enclosing `State.Parallel`.",
            ],
            [
              "`DuplicateEntryProducer`",
              "TypeScript, assembly",
              "Pair list names the same entered state more than once.",
              "Keep one `[State, produce]` entry per entered state.",
            ],
            [
              "`UnionEdgeProducerBelongsToExcept`",
              "TypeScript, declaration",
              "A plain union gets a positional producer. The declaration also rejects a union with fewer than two members.",
              "Move the producer to `.except([Excluded], produce)` so `event` narrows to the complement.",
            ],
            [
              "`UnionNeedsRemainingMember`",
              "TypeScript",
              "The exclusions remove every member of the union.",
              "Exclude only the sibling-handled members, leaving at least one complement member.",
            ],
            [
              "`InvalidUnionExclusions`",
              "Rule declaration",
              "The exclusion list is empty, repeats a member, includes a foreign schema or removes every member.",
              "Use distinct members of this union and leave at least one.",
            ],
            [
              "`UnionMustCoverAlphabet`",
              "Assembly",
              "The union omits a public or private event with a listener elsewhere.",
              "Include every incoming event schema in the union.",
            ],
            [
              "`UnionExclusionsMustMatchSiblings`",
              "Assembly",
              "`.except([...])` misses a sibling listener on the same state or excludes an event with no sibling listener.",
              "Exclude the distinct event addresses of all siblings, including guarded rules.",
            ],
            [
              "`OneUnionPerTransitionList`",
              "Assembly",
              "Two `.except(...)` complement rules appear on the same state.",
              "Use one complement and branch on the remaining event in the producer.",
            ],
            [
              "`ReentryNeedsTarget`",
              "TypeScript",
              "`.reenter()` called on a targetless `on(E)`.",
              "Specify a self or descendant target, or remove `.reenter()`.",
            ],
            [
              "`ReentryNeedsProducer`",
              "TypeScript",
              "`.reenter()` called on a source state with required fields without supplying fresh source input.",
              "Supply a producer for the source, either directly or in a pair list.",
            ],
            [
              "`ReentryMustTargetSourceOrDescendant`",
              "TypeScript, compilation",
              "`.reenter()` called on a transition whose target is outside the source state.",
              "Remove `.reenter()` on external transitions. External targets already exit the source.",
            ],
            [
              "`ReenterOnce`",
              "TypeScript",
              "`.reenter()` chained twice on the same edge.",
              "Call `.reenter()` once.",
            ],
            [
              "`GuardMayAppearOnce`",
              "TypeScript, declaration, compilation",
              "A rule chains more than one `.when(...)`.",
              "Combine structural guards or boolean `Query` values with `Guard.and` or `Guard.or`. Combine plain predicates inside one callback.",
            ],
            [
              "`UseActiveOrInactive`",
              "TypeScript, declaration",
              "`Guard.not(Guard.active(S))` or `Guard.not(Guard.inactive(S))`.",
              "Use `Guard.inactive(S)` for the first case and `Guard.active(S)` for the second.",
            ],
            [
              "`StateCannotBeEvent`",
              "TypeScript, assembly",
              "A state class passed as the trigger to `on(...)`.",
              "Pass an event schema, a completion such as `State.done(S)` or a work outcome.",
            ],
            [
              "`TargetMustBelongToChart`",
              "TypeScript",
              "Target state is not mounted in `Root`’s `States.make` tree.",
              "Mount the state in `States.make` or target an existing state. Assembly reports `ReferenceMustBelongToChart`.",
            ],
            [
              "`InertStateCannotDeclareRules`",
              "TypeScript",
              "`rules(this, ...)` declared on `State.Done`, `State.Error`, or a History state.",
              "Move the rule to an enclosing `Compound` or `Parallel` state.",
            ],
            [
              "`AcceptedEventMustBelongToChart`",
              "TypeScript, assembly",
              "A public command has no listener. Assembly also compares schema identity at the same address.",
              "Add a listener for that exact schema or remove it from `accepts`.",
            ],
            [
              "`ListenerMustHaveSource`",
              "Optional lint",
              "A private listener has no matching `.raise(E)` or Activity send.",
              "List public commands in `accepts`. For a private event, wire a raise or an Activity send. Check with `motive-lint --unsourced-listeners`.",
            ],
          ],
        },
      ],
    },
  ],
})

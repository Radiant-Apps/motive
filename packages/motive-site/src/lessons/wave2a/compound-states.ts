import { sessionPlate, compoundCutaway } from "../../demos/compound-states/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const sessionCode = `import { Guard, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Subscribe = Schema.TaggedStruct("Subscribe", { topic: Schema.NonEmptyString })
const Drain = Schema.TaggedStruct("Drain", { pending: Schema.Int })
const Reset = Schema.TaggedStruct("Reset", {})
const Disconnect = Schema.TaggedStruct("Disconnect", { reason: Schema.NonEmptyString })
const Reconnect = Schema.TaggedStruct("Reconnect", { leaseId: Schema.NonEmptyString })

const Heartbeat = Timer.relative("Heartbeat")
const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session", {
  sessionId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Online, Offline])
}

export class Online extends State.Compound<Online>()("Online", {
  leaseId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Channel, Draining])
  static rules = rules(this, ({ arm, on }) => [
    arm(Heartbeat),
    on(Heartbeat.Done).restart(Heartbeat),
    on(Reset, Online).when(Guard.inactive(Standby)),
    on(Disconnect, Offline, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Channel extends State.Compound<Channel>()("Channel") {
  static states = States.make(() => [Standby, Streaming])
}

export class Standby extends State.Atomic<Standby>()("Standby") {
  static rules = rules(this, ({ on }) => [
    on(Subscribe, Streaming, ({ event }) => ({ topic: event.topic })),
  ])
}

export class Streaming extends State.Atomic<Streaming>()("Streaming", {
  topic: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Drain, Draining, ({ event }) => ({ pending: event.pending })),
  ])
}

export class Draining extends State.Atomic<Draining>()("Draining", {
  pending: Schema.Int,
}) {}

export class Offline extends State.Atomic<Offline>()("Offline", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Reconnect, Online, ({ event }) => ({ leaseId: event.leaseId })),
  ])
}

export const SessionChart = Statechart.make(Session, {
  input: Schema.Struct({
    sessionId: Schema.NonEmptyString,
    leaseId: Schema.NonEmptyString,
  }),
  accepts: [Subscribe, Drain, Reset, Disconnect, Reconnect],
  init: ({ input }) => [
    new Session({ sessionId: input.sessionId }),
    new Online({ leaseId: input.leaseId }),
  ],
})`

const deepInitialCode = `class Online extends State.Compound<Online>()("Online", {
  leaseId: Schema.NonEmptyString,
}) {
  // Channel defaults to Probing when targeted directly, while Online
  // enters Channel -> Standby directly on birth and internal Reset.
  static states = States.make(() => [Channel, Draining], {
    initial: () => Standby,
  })
}

class Channel extends State.Compound<Channel>()("Channel") {
  static states = States.make(() => [Probing, Standby, Streaming])
}

class Probing extends State.Atomic<Probing>()("Probing") {}`

const entryPairsCode = `const ReconnectStream = Schema.TaggedStruct("ReconnectStream", {
  leaseId: Schema.NonEmptyString,
  topic: Schema.NonEmptyString,
})

// From Offline, targeting Streaming enters Online, Channel, and Streaming.
// Supply a [State, producer] pair for every newly entered state with required fields.
on(ReconnectStream, Streaming, [
  [Online, ({ event }) => ({ leaseId: event.leaseId })],
  [Streaming, ({ event }) => ({ topic: event.topic })],
])`

const bubblingAndDomainCode = `const Renew = Schema.TaggedStruct("Renew", { leaseId: Schema.NonEmptyString })
const ForceDrain = Schema.TaggedStruct("ForceDrain", { pending: Schema.Int })

class Online extends State.Compound<Online>()("Online", {
  leaseId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Channel, Draining])
  static rules = rules(this, ({ arm, on }) => [
    arm(Heartbeat),
    on(Heartbeat.Done).restart(Heartbeat),
    // Internal self-target: Online stays active while its children reset to the initial path.
    on(Reset, Online).when(Guard.inactive(Standby)),
    // Internal descendant target: Online stays active while Channel exits and Draining enters.
    on(ForceDrain, Draining, ({ event }) => ({ pending: event.pending })),
    // External re-entry: Online exits, cancels Heartbeat, constructs a new leaseId, and re-arms.
    on(Renew, Online, ({ event }) => ({ leaseId: event.leaseId })).reenter(),
    // Shared fallback for any descendant that does not handle Disconnect itself.
    on(Disconnect, Offline, ({ event }) => ({ reason: event.reason })),
  ])
}

class Draining extends State.Atomic<Draining>()("Draining", {
  pending: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    // While pending > 0, this targetless rule consumes Disconnect and stops bubbling to Online.
    on(Disconnect).when(({ state }) => state.pending > 0),
  ])
}`

const typedReadsCode = `import { Query } from "@radiantops/motive"
import { Online, Session, SessionChart, Streaming } from "./session.js"

// At Streaming, TypeScript proves Channel, Online, and Session are all active.
export const streamBanner = SessionChart.at(Streaming).select(
  Query.gen(function* () {
    return {
      sessionId: (yield* Session).sessionId,
      leaseId: (yield* Online).leaseId,
      topic: (yield* Streaming).topic,
    }
  }),
)

// Query.compound pairs Online's own data with its active immediate child (Channel | Draining).
export const onlineStatus = SessionChart.at(Online).select(
  Query.gen(function* () {
    const { state, substate } = yield* Query.compound(Online)
    return { leaseId: state.leaseId, branch: substate._tag }
  }),
)

// Bare at(Online).select() derives the same { state, substate } shape automatically.
export const onlineSnapshot = SessionChart.at(Online).select()

// Outside Online, wrap substate or compound reads in Query.option.
export const optionalOnlineChild = SessionChart.select(Query.option(Query.substate(Online)))`

const { lesson } = defineLesson({
  id: "state-modeling/compound-states",
  title: "Compound States",
  examplePrefix: "compound-states",
  pageLayout: "reference",
  deck: "A compound state keeps one exclusive child active at a time while owning fields, rules, timers, Activities, and child machines shared across its descendants.",
  summary:
    "How State.Compound controls initial paths with tuple order and deep initial targets, separates parent and child lifetimes, resolves events leaf-to-root across transition domains, distinguishes internal targets from .reenter(), and supports typed reads with Query.substate and Query.compound.",
  keywords: [
    "compound state",
    "state machine",
    "States.make",
    "initial path",
    "event bubbling",
    "transition domain",
    "reenter",
    "Query.substate",
    "Query.compound",
  ],
  symbols: [
    "State.Compound",
    "States.make",
    "Rules.of",
    "Guard.inactive",
    "Query.substate",
    "Query.compound",
    "Query.option",
    "Statechart.make",
  ],
  diagnostics: [
    "FixedTupleRequired",
    "SiblingTagsMustBeDistinct",
    "CompoundNeedsInitial",
    "InvalidStateTopology",
    "InitialMustBeDeepDescendant",
    "InitiallyEnteredStatesNeedSeeds",
    "EnteredStatesNeedProducers",
    "TransitionPropsTargetMustBeEntered",
    "ReentryMustTargetSourceOrDescendant",
    "ReentryNeedsProducer",
    "UpdateTargetMustRemainActive",
    "StrictReadMustBeProvablyActive",
    "HierarchyReadRequiresExpectedStateKind",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "entry-follows-an-initial-path",
      heading: "Ordered children and initial paths",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `State.Compound` owns a nonempty tuple of mutually exclusive child states declared with `static states = States.make(() => [...])`. Reading the parent class tells you every direct alternative in one place without searching child files for parent pointers. Tuple order is behavioral: index `0` is the default initial child.",
        },
        sessionPlate,
        {
          _tag: "Paragraph",
          text: "When a compound state is entered without a deeper target, Motive walks outside-in through index `0` at every nested compound until it reaches a leaf. A `Session` enters `Session -> Online -> Channel -> Standby` in a single atomic boot step. Because both `Session` and `Online` declare required fields, `Statechart.make` checks that `init` returns an exact seed tuple covering every initially entered state that needs arguments (`InitiallyEnteredStatesNeedSeeds`).",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "session.ts",
          expand: true,
          code: sessionCode,
        },
        {
          _tag: "Paragraph",
          text: "When a compound needs to start deeper than its direct child's own index `0`, pass `{ initial: () => Descendant }` as the second argument to `States.make`. The target must be a proper descendant at least two levels below the owner. Passing a direct child fails typechecking with `InvalidStateTopology` and assembly with `InitialMustBeDeepDescendant`, because tuple order already chooses direct children. Entry still installs every intervening state on the path, so entering `Online` below activates `Online`, `Channel`, and `Standby` in order.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "deep-initial.ts",
          expand: true,
          code: deepInitialCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Fixed, distinct child tuples:",
              detail:
                "Widening the tuple to a plain array loses the static count (`FixedTupleRequired`), and two siblings cannot share a tag (`SiblingTagsMustBeDistinct`).",
            },
            {
              lead: "History never takes index 0:",
              detail:
                "Place `State.ShallowHistory` or `State.DeepHistory` after the first occupiable child (`CompoundNeedsInitial`). A history state also cannot be used as an `{ initial }` target.",
            },
            {
              lead: "Lazy root-first declarations:",
              detail:
                "Wrapping the tuple in `() => [...]` lets you order classes from root to leaves while keeping static topology checks at `Rules.of<typeof Session>()` and `Statechart.make`.",
            },
          ],
        },
      ],
    },
    {
      id: "test-the-boundary",
      heading: "Parent lifetimes versus child lifetimes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Put every field, timer, Activity, Resource provider, and child state machine on the narrowest compound that needs it to survive. Switching between siblings inside a compound leaves that parent untouched. Leaving the compound unwinds its active subtree inside-out, dropping every nested field and cancelling every nested timer, Activity, and child automatically.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Sibling move inside a sub-compound:",
              detail:
                "`Subscribe` moves from `Standby` to `Streaming`. Both `Channel` and `Online` stay active, `Online`'s `leaseId` remains unchanged, and `Heartbeat` keeps its committed deadline.",
            },
            {
              lead: "Exiting an inner compound inside an outer one:",
              detail:
                "`Drain` moves from `Streaming` to `Draining`. `Streaming` and `Channel` exit inside-out and `topic` drops, while `Online` stays active so `leaseId` and `Heartbeat` survive.",
            },
            {
              lead: "Leaving the outer compound:",
              detail:
                "`Disconnect` moves from `Online` to `Offline`. Motive exits the active leaf, `Channel` if active, and `Online` in reverse order, dropping both child data and `leaseId` and cancelling `Heartbeat` before entering `Offline`.",
            },
            {
              lead: "Entering across multiple compound levels:",
              detail:
                "A transition targeting a deep descendant constructs every newly entered state along the path. When more than one newly entered state requires arguments, pass a `[State, producer]` pair list (`EnteredStatesNeedProducers`).",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "entry-pairs.ts",
          expand: true,
          code: entryPairsCode,
        },
      ],
    },
    {
      id: "bubbling-and-domains",
      heading: "Leaf-to-root bubbling and transition domains",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an event arrives, Motive walks upward from the active leaf through its enclosing compound parents in written rule order and picks the first enabled rule. If a leaf has no matching rule, or its `.when(...)` guard returns `false`, lookup continues to the parent. If a nearer state handles the event with a targetless `on(Event)`, the event is consumed as `Handled`, no states exit or enter, and bubbling stops before any ancestor rule runs.",
        },
        compoundCutaway,
        {
          _tag: "Paragraph",
          text: "Once a transition is selected, its **transition domain** decides what exits and what stays alive. A targetless edge exits nothing. An internal self-target on a compound (`on(Reset, Online)`) or an internal descendant target (`on(ForceDrain, Draining)` declared on `Online`) keeps the compound itself as the domain: `Online` stays active with its `leaseId` and `Heartbeat` intact while its descendants exit inside-out and re-enter along the target or `{ initial }` path. Chaining `.reenter()` moves the domain above `Online` so `Online` exits, cancels its work, constructs fresh data, runs `entry()`, and re-arms.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "bubbling-and-domain.ts",
          expand: true,
          code: bubblingAndDomainCode,
        },
        {
          _tag: "Table",
          headers: ["Rule on Online", "Transition domain", "What exits", "Online data and Heartbeat"],
          rows: [
            ["`on(Ping)`", "None (targetless)", "Nothing", "Preserved; children stay where they are"],
            [
              "`on(Reset, Online)`",
              "`Online` (retained)",
              "Active descendants below `Online`",
              "Preserved; children reset along `Online`'s initial path",
            ],
            [
              "`on(ForceDrain, Draining)`",
              "`Online` (retained)",
              "Active descendants below `Online`",
              "Preserved; enters `Draining` directly",
            ],
            [
              "`on(Renew, Online, make).reenter()`",
              "`Session` (above `Online`)",
              "Active descendants and `Online`",
              "Dropped and rebuilt; `Heartbeat` cancels and re-arms",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "Domain errors are caught before runtime",
          text: "Supplying a producer for a retained self-target without `.reenter()` fails with `TransitionPropsTargetMustBeEntered`. Calling `.reenter()` on a target outside the source subtree fails with `ReentryMustTargetSourceOrDescendant`, and omitting a producer when re-entering a fielded state fails with `ReentryNeedsProducer`. Patching a state with `.update(S, ...)` on an edge that exits or re-enters `S` fails with `UpdateTargetMustRemainActive`.",
        },
      ],
    },
    {
      id: "typed-compound-reads",
      heading: "Typed reads across a compound tree",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every perspective proves its entire ancestor chain active. Inside `SessionChart.at(Streaming).select(...)`, yielding `Channel`, `Online`, and `Session` returns their decoded instances directly with no optional checks or boolean flags. Yielding a sibling such as `Offline` or `Draining` is a compile-time error (`StrictReadMustBeProvablyActive`) unless you explicitly ask for `Query.option(...)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "reads.ts",
          expand: true,
          code: typedReadsCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Discriminated child reads with Query.substate:",
              detail:
                "`Query.substate(Online)` returns the active immediate child as an exact union (`Channel | Draining`). History children never appear in this union, and adding a new child updates the type so exhaustive switches catch it.",
            },
            {
              lead: "Parent plus child with Query.compound:",
              detail:
                "`Query.compound(Online)` returns `{ state: Online, substate: Channel | Draining }`. Calling `SessionChart.at(Online).select()` with no argument derives the exact same selection.",
            },
            {
              lead: "Kind-checked optional hierarchy reads:",
              detail:
                "Outside `Online`, `Query.option(Query.substate(Online))` and `Query.option(Query.compound(Online))` return `Option<...>`. Passing an Atomic or Parallel state to `Query.substate` or `Query.compound` fails typechecking and throws `HierarchyReadRequiresExpectedStateKind` at evaluation.",
            },
          ],
        },
      ],
    },
    {
      id: "where-to-read-next",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Leaf states, schemas, and field lifetimes",
              "[Atomic States](/docs/state-modeling/atomic-states)",
            ],
            [
              "Running independent regions at once",
              "[Parallel States](/docs/state-modeling/parallel-states)",
            ],
            [
              "Returning to a remembered direct child",
              "[Shallow History](/docs/completion-and-history/shallow-history)",
            ],
            [
              "Restoring a full nested configuration",
              "[Deep History](/docs/completion-and-history/deep-history)",
            ],
            [
              "Consuming events without moving states",
              "[Targetless on](/docs/events-and-transitions/targetless-on)",
            ],
            [
              "Targeting descendants while retaining the parent",
              "[Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions)",
            ],
            [
              "Forcing exit and rebuild on self or descendant targets",
              "[.reenter](/docs/events-and-transitions/reenter)",
            ],
            [
              "Strict ancestor proofs and optional reads",
              "[Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "Complete topology, completion, and history rules",
              "[State Topology and History](/docs/understand/state-topology-and-history)",
            ],
            ["Compile-time, assembly, and runtime errors", "[Diagnostics](/docs/understand/laws)"],
          ],
        },
      ],
    },
  ],
})

export const compoundStates: PublishedLesson = {
  lesson,
  examples: [],
}

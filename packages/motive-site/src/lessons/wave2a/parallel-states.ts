import { dispatchCutaway, releaseGatePlate } from "../../demos/parallel-states/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const releaseGateCode = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const PassScan = Schema.TaggedStruct("PassScan", {
  reportId: Schema.NonEmptyString,
})
const FailScan = Schema.TaggedStruct("FailScan", {
  finding: Schema.NonEmptyString,
})
const SignAudit = Schema.TaggedStruct("SignAudit", {
  reviewer: Schema.NonEmptyString,
})
const RejectAudit = Schema.TaggedStruct("RejectAudit", {
  reason: Schema.NonEmptyString,
})
const Abort = Schema.TaggedStruct("Abort", {
  reason: Schema.NonEmptyString,
})

const rules = Rules.of<typeof Release>()

export class Release extends State.Compound<Release>()("Release", {
  version: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Gate, Shipped, Blocked, Cancelled])
  static rules = rules(this, ({ on }) => [
    on(State.done(Gate), ({ match }) =>
      match
        .when(
          [
            [Security, ScanPassed],
            [Compliance, AuditSigned],
          ],
          (then) =>
            then(Shipped, ({ event }) => ({
              reportId: event.value.Security.value.reportId,
              reviewer: event.value.Compliance.value.reviewer,
            })),
        )
        .orElse((then) => then(Blocked)),
    ),
  ])
}

class Gate extends State.Parallel<Gate>()("Gate") {
  static states = States.make(() => [Security, Compliance])
  static rules = rules(this, ({ on }) => [
    on(Abort, Cancelled, ({ event }) => ({ reason: event.reason })),
  ])
}

class Security extends State.Compound<Security>()("Security") {
  static states = States.make(() => [ScanPending, ScanPassed, ScanFailed])
}
class ScanPending extends State.Atomic<ScanPending>()("ScanPending") {
  static rules = rules(this, ({ on }) => [
    on(PassScan, ScanPassed, ({ event }) => ({ reportId: event.reportId })),
    on(FailScan, ScanFailed, ({ event }) => ({ finding: event.finding })),
  ])
}
class ScanPassed extends State.Done<ScanPassed>()(
  "ScanPassed",
  Schema.Struct({ reportId: Schema.NonEmptyString }),
) {}
class ScanFailed extends State.Error<ScanFailed>()(
  "ScanFailed",
  Schema.Struct({ finding: Schema.NonEmptyString }),
) {}

class Compliance extends State.Compound<Compliance>()("Compliance") {
  static states = States.make(() => [AuditPending, AuditSigned, AuditRejected])
}
class AuditPending extends State.Atomic<AuditPending>()("AuditPending") {
  static rules = rules(this, ({ on }) => [
    on(SignAudit, AuditSigned, ({ event }) => ({ reviewer: event.reviewer })),
    on(RejectAudit, AuditRejected, ({ event }) => ({ reason: event.reason })),
  ])
}
class AuditSigned extends State.Done<AuditSigned>()(
  "AuditSigned",
  Schema.Struct({ reviewer: Schema.NonEmptyString }),
) {}
class AuditRejected extends State.Error<AuditRejected>()(
  "AuditRejected",
  Schema.Struct({ reason: Schema.NonEmptyString }),
) {}

class Shipped extends State.Done<Shipped>()(
  "Shipped",
  Schema.Struct({
    reportId: Schema.NonEmptyString,
    reviewer: Schema.NonEmptyString,
  }),
) {}
class Blocked extends State.Atomic<Blocked>()("Blocked") {}
class Cancelled extends State.Atomic<Cancelled>()("Cancelled", {
  reason: Schema.NonEmptyString,
}) {}

export const ReleaseChart = Statechart.make(Release, {
  input: Schema.Struct({ version: Schema.NonEmptyString }),
  accepts: [PassScan, FailScan, SignAudit, RejectAudit, Abort],
  init: ({ input }) => [new Release({ version: input.version })],
})`

const multiTargetCode = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Reopen = Schema.TaggedStruct("Reopen", {
  attempt: Schema.Int,
  scanner: Schema.NonEmptyString,
  auditor: Schema.NonEmptyString,
})

const rules = Rules.of<typeof Release>()

class Release extends State.Compound<Release>()("Release", {
  version: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Gate, Blocked])
}

class Gate extends State.Parallel<Gate>()("Gate", {
  attempt: Schema.Int,
}) {
  static states = States.make(() => [Security, Compliance])
}

class Security extends State.Compound<Security>()("Security") {
  static states = States.make(() => [QuickScan, DeepScan])
}
class QuickScan extends State.Atomic<QuickScan>()("QuickScan", {
  scanner: Schema.NonEmptyString,
}) {}
class DeepScan extends State.Atomic<DeepScan>()("DeepScan", {
  scanner: Schema.NonEmptyString,
}) {}

class Compliance extends State.Compound<Compliance>()("Compliance") {
  static states = States.make(() => [AuditPending])
}
class AuditPending extends State.Atomic<AuditPending>()("AuditPending", {
  auditor: Schema.NonEmptyString,
}) {}

class Blocked extends State.Atomic<Blocked>()("Blocked") {
  static rules = rules(this, ({ on }) => [
    on(
      Reopen,
      [DeepScan, AuditPending],
      [
        [Gate, ({ event }) => ({ attempt: event.attempt })],
        [DeepScan, ({ event }) => ({ scanner: event.scanner })],
        [AuditPending, ({ event }) => ({ auditor: event.auditor })],
      ],
    ),
  ])
}

export const SeededReleaseChart = Statechart.make(Release, {
  input: Schema.Struct({
    version: Schema.NonEmptyString,
    scanner: Schema.NonEmptyString,
    auditor: Schema.NonEmptyString,
  }),
  accepts: [Reopen],
  init: ({ input }) => [
    new Release({ version: input.version }),
    new Gate({ attempt: 1 }),
    new QuickScan({ scanner: input.scanner }),
    new AuditPending({ auditor: input.auditor }),
  ],
})`

const dispatchConflictCode = `const Freeze = Schema.TaggedStruct("Freeze", {})
const Pause = Schema.TaggedStruct("Pause", {})

class Gate extends State.Parallel<Gate>()("Gate") {
  static states = States.make(() => [Security, Compliance])
  static rules = rules(this, ({ on }) => [
    // Shared parent rule: exits all of Gate when no descendant preempts it
    on(Pause, Held),
  ])
}

class ScanPending extends State.Atomic<ScanPending>()("ScanPending") {
  static rules = rules(this, ({ on }) => [
    // Independent local move: runs alongside AuditPending in one macrostep
    on(Freeze, ScanFrozen),
    // Descendant rule: preempts Gate's Pause rule while ScanPending is active
    on(Pause, ScanPaused),
  ])
}

class AuditPending extends State.Atomic<AuditPending>()("AuditPending") {
  static rules = rules(this, ({ on }) => [
    // Independent local move: disjoint exit set from ScanPending
    on(Freeze, AuditFrozen),
  ])
}`

const parallelJoinCode = `import { Cause, Exit, Schema } from "effect"

class Release extends State.Compound<Release>()("Release", {
  version: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Gate, Shipped, Blocked, Cancelled])
  static rules = rules(this, ({ on }) => [
    on(State.done(Gate), ({ match }) =>
      match
        .when(
          [
            [Security, ScanPassed],
            [Compliance, AuditSigned],
          ],
          (then) =>
            then(Shipped, ({ event }) => ({
              reportId: event.value.Security.value.reportId,
              reviewer: event.value.Compliance.value.reviewer,
            })),
        )
        .when([[Security, ScanFailed]], (then) =>
          then(Blocked, ({ event }) => {
            const first = event.value.Security.cause.reasons.find(Cause.isFailReason)
            return { detail: first ? first.error.finding : "security scan failed" }
          }),
        )
        .orElse((then) =>
          then(Blocked, ({ event }) => {
            const reason = Exit.isFailure(event.value.Compliance)
              ? event.value.Compliance.cause.reasons.find(Cause.isFailReason)?.error.reason
              : undefined
            return { detail: reason ?? "compliance audit rejected" }
          }),
        ),
    ),
  ])
}

class Blocked extends State.Atomic<Blocked>()("Blocked", {
  detail: Schema.String,
}) {}`

const crossRegionQueryCode = `import { Query } from "@radiantops/motive"
import { Option } from "effect"

// Anchored inside Security: Gate and its sibling region Compliance are provably active
export const scanStatus = ReleaseChart.at(ScanPending).select(
  Query.gen(function* () {
    const release = yield* Release
    const compliance = yield* Compliance
    const audit = yield* Query.substate(Compliance)
    const signed = yield* Query.option(AuditSigned)

    return {
      version: release.version,
      complianceTag: compliance._tag,
      auditStage: audit._tag,
      hasSignoff: Option.isSome(signed),
    }
  }),
)

// Query.parallel(Gate) pairs Gate's own data with every immediate region
export const gateOverview = ReleaseChart.at(Gate).select(
  Query.gen(function* () {
    const { state, substates } = yield* Query.parallel(Gate)
    return {
      gate: state._tag,
      regions: [substates.Security._tag, substates.Compliance._tag] as const,
    }
  }),
)

// Omitting the query on at(Gate).select() derives Query.parallel(Gate) automatically
export const defaultGateView = ReleaseChart.at(Gate).select()

// From outside Gate (at root Release), wrap Query.substates in Query.option
export const activeRegions = ReleaseChart.select(Query.option(Query.substates(Gate)))`

const entryOrderCode = `import { Query, State, States } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

const pending = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending")))

// Gate.states lists Security before Compliance.
// During initial entry, Security.entry() runs before Compliance is installed.
class Security extends State.Compound<Security>()("Security", {
  peerAtEntry: pending,
}) {
  static states = States.make(() => [ScanPending, ScanPassed, ScanFailed])
  static rules = rules(this, ({ entry }) => [
    entry().update(
      Security,
      Query.map(Query.option(Compliance), (peer) => ({
        peerAtEntry: Option.isSome(peer) ? peer.value._tag : "not-entered-yet",
      })),
    ),
  ])
}`

const simulatorTestCode = `import { Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"

const start = Effect.runSync(
  Simulator.make(ReleaseChart, { input: { version: "2.4.0" } }),
)

// 1. Both regions succeed: Gate stays Running after Security passes, then joins on SignAudit
const afterScan = Result.getOrThrow(start.send(PassScan.make({ reportId: "sec-104" })))
const shipped = Result.getOrThrow(afterScan.send(SignAudit.make({ reviewer: "lin" })))
// afterScan.snapshot._tag === "Running"
// shipped.snapshot._tag === "Done"
// shipped.snapshot.value === { reportId: "sec-104", reviewer: "lin" }

// 2. Partial failure still joins: FailScan settles Security as Exit.Failure,
//    then SignAudit completes Gate and routes through .orElse into Blocked
const afterFail = Result.getOrThrow(start.send(FailScan.make({ finding: "CVE-4412" })))
const blocked = Result.getOrThrow(afterFail.send(SignAudit.make({ reviewer: "lin" })))
// afterFail.snapshot._tag === "Running"
// blocked.snapshot.configuration includes "Blocked"

// 3. Shared parent exit: Abort exits both Security and Compliance together
const cancelled = Result.getOrThrow(afterScan.send(Abort.make({ reason: "superseded" })))
// cancelled.snapshot.configuration includes "Cancelled"`

const { lesson } = defineLesson({
  id: "state-modeling/parallel-states",
  title: "Parallel States",
  examplePrefix: "parallel-states",
  pageLayout: "reference",
  deck: "Declare orthogonal regions under State.Parallel so independent concerns advance concurrently, join on a typed record of Exits, and cancel together when their parent exits.",
  summary:
    "How State.Parallel eliminates state-product explosion, enters and seeds all regions in document order, resolves simultaneous multi-region dispatch and exit-set conflicts, joins settled regions into keyed Effect Exits via State.done, and proves cross-region reads.",
  keywords: [
    "parallel states",
    "orthogonal regions",
    "State.Parallel",
    "multi-target transition",
    "conflict resolution",
    "exit set",
    "State.done",
    "Exit",
    "Query.substates",
    "Query.parallel",
  ],
  symbols: [
    "State.Parallel",
    "States.make",
    "State.done",
    "Rules.of",
    "Query.substates",
    "Query.parallel",
    "Query.substate",
    "Query.option",
    "Simulator.make",
  ],
  diagnostics: [
    "InvalidStateTopology",
    "ParallelNeedsRegions",
    "TargetsMustBeOrthogonal",
    "ParallelTargetsNeedProducerPairs",
    "EnteredStatesNeedProducers",
    "InitiallyEnteredStatesNeedSeeds",
    "UpdateTargetMustRemainActive",
    "StateCannotComplete",
    "StateCannotError",
    "StateCompletionNeedsHandler",
    "OutcomeNeedsRegionPin",
    "OutcomeMustBelongToRegion",
    "RegionClaimedTwice",
    "StrictReadMustBeProvablyActive",
    "StrictReadRequiresActiveState",
    "StateMountsAtMostOnce",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "every-region",
      heading: "One parent, every region active",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A release gate has to wait for two independent checks before shipping: a security scan (`ScanPending`, `ScanPassed`, `ScanFailed`) and a compliance audit (`AuditPending`, `AuditSigned`, `AuditRejected`). Modeling both inside a single flat `State.Compound` multiplies their phases into 9 combined states (`ScanPendingAuditPending`, `ScanPassedAuditPending`, and so on). Adding a third 3-state check jumps the count to 27.",
        },
        {
          _tag: "Paragraph",
          text: "`State.Parallel` removes that state product. Declare each independent concern as its own region inside a `State.Parallel` parent, and Motive keeps every region active at the same time while their parent is active. Each region advances on its own events, and exiting the parent cancels every region together.",
        },
        releaseGatePlate,
        {
          _tag: "Code",
          language: "ts",
          filename: "release-gate.ts",
          expand: true,
          code: releaseGateCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "At least two occupiable regions:",
              detail:
                "`States.make(() => [Security, Compliance])` on a `State.Parallel` requires a fixed tuple containing at least two live regions (`Atomic`, `Compound`, or nested `Parallel`). Fewer than two regions fails typechecking (`InvalidStateTopology`) and assembly (`ParallelNeedsRegions`).",
            },
            {
              lead: "No direct terminal regions:",
              detail:
                "`State.Done` and `State.Error` cannot be direct children of a `State.Parallel`. Place terminal leaves inside each `State.Compound` region instead.",
            },
            {
              lead: "History does not count as a region:",
              detail:
                "A `State.DeepHistory` or `State.ShallowHistory` child may sit directly under a `State.Parallel` alongside its regions to bookmark all regions at once, but it never counts toward the two-region minimum and never appears as an active region key.",
            },
            {
              lead: "Shared parent lifetime:",
              detail:
                "Rules on `Gate` (like `on(Abort, Cancelled)`) apply across every active combination inside the parallel tree. Leaving `Gate` exits all regions together, dropping their state fields and cancelling any timers, Activities, or child machines mounted inside them.",
            },
          ],
        },
      ],
    },
    {
      id: "entry-seeding-and-targets",
      heading: "Entry order, seeding, and multi-target transitions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Entering a `State.Parallel` always enters every region in the exact tuple order declared in `States.make`. In `Release`, entering `Gate` activates `Gate`, then `Security` and `ScanPending`, then `Compliance` and `AuditPending`. Leaving `Gate` unwinds in exact reverse (`AuditPending`, `Compliance`, `ScanPending`, `Security`, `Gate`).",
        },
        {
          _tag: "Paragraph",
          text: "Because every region enters together, every entered state with required fields across every region must receive its data. At birth, `init` in `Statechart.make` returns a fixed tuple seeding every initially entered fielded state across all regions (`InitiallyEnteredStatesNeedSeeds` if any is missing). On a later transition into a parallel tree, pass a tuple of `[State, producer]` pairs covering each newly entered fielded state (`EnteredStatesNeedProducers` otherwise).",
        },
        {
          _tag: "Paragraph",
          text: "To enter specific non-default descendants in multiple regions at once, pass a multi-target array `[DeepScan, AuditPending]` paired with a producer list. Multi-target arrays also work in a `State.Compound` parent's `{ initial: () => [DeepScan, AuditPending] }` option.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "reentry-targets.ts",
          expand: true,
          code: multiTargetCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Orthogonality requirement:",
              detail:
                "A multi-target array `[A, B]` must contain at least two distinct targets where no target is an ancestor of another and every pair meets at a `State.Parallel` lowest common ancestor. Targeting two siblings inside the same `State.Compound` fails with `TargetsMustBeOrthogonal`.",
            },
            {
              lead: "Producer pairs are mandatory for multi-target edges:",
              detail:
                "A single positional producer cannot map to several targets; TypeScript rejects it with `ParallelTargetsNeedProducerPairs`. Supply `[[StateA, makeA], [StateB, makeB]]` with at most one entry per state.",
            },
            {
              lead: "Untargeted regions take their defaults:",
              detail:
                "If a `State.Parallel` has three regions and a transition targets descendants in only one or two of them, the remaining regions still enter along their default initial paths (and must still be seeded if they carry required fields).",
            },
            {
              lead: "Producers run before entry:",
              detail:
                "Every producer in the pair list evaluates against the source configuration before any target state is installed. Child `entry()` actions see the newly constructed parent, while producers see only states active before the transition.",
            },
          ],
        },
      ],
    },
    {
      id: "simultaneous-dispatch",
      heading: "Simultaneous dispatch and conflict resolution",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a single event arrives while a `State.Parallel` is active, Motive walks upward from every active leaf in document order to select the first enabled rule for each leaf. All selected rules that do not conflict execute together inside one atomic microstep.",
        },
        dispatchCutaway,
        {
          _tag: "Paragraph",
          text: "Whether two selected rules conflict depends strictly on their exit sets (the states each transition leaves). A `State.Parallel` can never act as a transition's retained domain; leaving a region to reach a sibling outside the parallel always has the nearest enclosing `State.Compound` as its domain and exits the entire `State.Parallel`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "dispatch-conflict.ts",
          expand: true,
          code: dispatchConflictCode,
        },
        {
          _tag: "Table",
          headers: ["Competing rules on one event", "Exit sets", "Resolution"],
          rows: [
            [
              "`ScanPending` -> `ScanFrozen` and `AuditPending` -> `AuditFrozen`",
              "Disjoint (`Security` vs `Compliance`)",
              "Both transitions run in one microstep. Exits run in reverse document order, actions and entries run in document order (`Security` before `Compliance`).",
            ],
            [
              "`ScanPending` -> `Blocked` and `AuditPending` -> `Cancelled`",
              "Both exit all of `Gate`",
              "Exit sets overlap among peers. The earlier region in `States.make` order (`Security`) wins; `Compliance`'s rule is dropped.",
            ],
            [
              "`ScanPending` -> `ScanPaused` and `Gate` -> `Held`",
              "`ScanPending` is inside `Gate`'s exit set",
              "The descendant rule (`ScanPending`) preempts the enclosing ancestor (`Gate`), even if another region walked up to `Gate` first.",
            ],
            [
              "Targetless `on(Event)` in one region and exiting rule in a peer",
              "Targetless edge exits nothing",
              "Both are selected. If the targetless edge calls `.update(...)` on a state being exited by the peer, the step fails with `UpdateTargetMustRemainActive` and rolls back completely.",
            ],
          ],
        },
      ],
    },
    {
      id: "parallel-completion",
      heading: "Joining regions with State.done",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `State.Parallel` emits only `State.done(Gate)`, never `State.error(Gate)` (calling `State.error(Gate)` fails with `StateCannotError`). `State.done(Gate)` fires only after every direct region has settled into a terminal state (`State.Done` or `State.Error`, or a completed nested `State.Parallel`).",
        },
        {
          _tag: "Paragraph",
          text: "Entering `State.Error` in one region does not abort sibling regions. When `Security` enters `ScanFailed`, `Security` settles with `Exit.fail({ finding })` and waits while `Compliance` finishes its audit. Once `Compliance` settles too, `State.done(Gate)` fires with `event.value` keyed by region tag, mapping each direct region to an Effect `Exit` (`{ Security: Exit<...>, Compliance: Exit<...> }`). Handle `State.done(Gate)` on the enclosing `Release` compound (as shown below) to route the combined result cleanly. History children contribute no key.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "parallel-join.ts",
          expand: true,
          code: parallelJoinCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Pinning outcomes in match.when:",
              detail:
                "Pass a nonempty tuple of `[Region, Outcome]` pairs to `match.when` on `State.done(Gate)`. Each matched pair narrows `event.value[Region]` directly to `Exit.Success<...>` (for a `State.Done`) or `Exit.Failure<never, ...>` (for a `State.Error`), while unpinned regions keep their full `Exit.Exit` union. Pinning avoids ambiguity (`OutcomeNeedsRegionPin`) when two regions share an identical result shape such as `void`, rejects claiming the same region twice (`RegionClaimedTwice`), and verifies that every outcome belongs to its region (`OutcomeMustBelongToRegion`).",
            },
            {
              lead: "Structural consumption of regional outcomes:",
              detail:
                "When every region in a `State.Parallel` can settle, Motive treats `Gate` as structurally consuming each region's `Done` and `Error` channels. You handle `State.done(Gate)` once rather than writing separate listeners for `State.done(Security)` and `State.error(Security)`.",
            },
            {
              lead: "Perpetually open regions prevent completion:",
              detail:
                "If even one region has no terminal state (for example, an always-open telemetry or heartbeat region), the `State.Parallel` can never complete. Calling `State.done(Gate)` fails with `StateCannotComplete`, and any sibling region that can settle must handle its own `Done` or `Error` completion explicitly (`StateCompletionNeedsHandler`).",
            },
          ],
        },
      ],
    },
    {
      id: "cross-region-queries",
      heading: "Cross-region reads and the entry-order caveat",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive's typestate proofs walk upward from the anchored state to its ancestors, then downward through every direct region of any active `State.Parallel` and any single-child `State.Compound`, stopping at the first multi-child choice. Because `Gate` guarantees that `Security` and `Compliance` are always active together, a rule or perspective anchored inside `Security` can strictly `yield* Compliance` without an option wrapper.",
        },
        {
          _tag: "Paragraph",
          text: "Inside `Compliance`, however, three children compete (`AuditPending`, `AuditSigned`, `AuditRejected`). Strictly yielding `AuditSigned` from `ScanPending` fails typechecking with `StrictReadMustBeProvablyActive`. Read the sibling region's current branch with `Query.substate(Compliance)` or check one specific child with `Query.option(AuditSigned)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "cross-region-queries.ts",
          expand: true,
          code: crossRegionQueryCode,
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Entry actions run one region at a time",
          text: "Static activation proofs describe settled configurations, not mid-entry snapshots. Regions enter in document order (`Security` before `Compliance`). A strict `yield* Compliance` inside `Security`'s `entry()` action passes typechecking and assembly, then throws `StrictReadRequiresActiveState` at birth because `Compliance` has not entered yet. On a full re-entry of `Gate`, `Query.option(Compliance)` inside `Security.entry()` observes the departing `Compliance` instance until `Compliance` installs its fresh state. Read a sibling region from the later region's `entry()`, from a post-entry rule, or through `Query.option(...)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "entry-order.ts",
          code: entryOrderCode,
        },
        {
          _tag: "Paragraph",
          text: 'If two parallel regions both want a child tagged `Waiting` with identical fields, declaring two unbranded classes with the same shape fails `Statechart.make` with `StateMountsAtMostOnce`. Distinguish them with a brand in the second type parameter (`State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting")`), or factor the shared workflow into a reusable component with `Component.make` so each placement exposes its own typed paths and namespaced events.',
        },
      ],
    },
    {
      id: "test-the-topology",
      heading: "Verifying parallel topologies",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `Simulator.make` produces an immutable simulator on every step, you can branch from the same initial `Gate` snapshot to test every completion order, partial error join, simultaneous dispatch, and shared-parent cancellation deterministically without timers or external handlers.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "release-gate.test.ts",
          expand: true,
          code: simulatorTestCode,
        },
        {
          _tag: "Paragraph",
          text: "When a parallel machine grows beyond a handful of regions or combines guarded rules with history and child outcomes, pair targeted `Simulator` scenarios with exhaustive state-space exploration via `ModelCheck` to verify that no interleaving deadlocks a join or leaves an unintended conflict winner.",
        },
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Exclusive substate hierarchies and initial paths",
              "[Compound States](/docs/state-modeling/compound-states)",
            ],
            ["Terminal success states and State.done", "[Done](/docs/completion-and-history/done)"],
            ["Modeled failure leaves and State.error", "[Error](/docs/completion-and-history/error)"],
            [
              "Bookmarking every region across parent exit",
              "[Deep History](/docs/completion-and-history/deep-history)",
            ],
            ["Pattern matching completions with match.when", "[match](/docs/events-and-transitions/match)"],
            [
              "Strict reads, Query.option, and perspectives",
              "[Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "Reusing one review workflow across parallel regions",
              "[Component Definitions and Placements](/docs/components/component-definitions-and-placements)",
            ],
            [
              "Microstep selection, ordering, and rollback",
              "[Macrosteps and Microsteps](/docs/understand/macrostep)",
            ],
            [
              "Deterministic branching and trace inspection",
              "[Simulation & Trace](/docs/run-and-observe/simulation-and-trace)",
            ],
            ["Exhaustive interleaving checks", "[Model Checking](/docs/run-and-observe/model-checking)"],
            ["Compile-time, assembly, and runtime diagnostics", "[Diagnostics](/docs/understand/laws)"],
          ],
        },
      ],
    },
  ],
})

export const parallelStates: PublishedLesson = {
  lesson,
  examples: [],
}

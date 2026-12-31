import { escrowExplorerPlate, openSlotWitnessPlate } from "../demos/model-checking/plates.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const escrowCheckCode = `import { Effect, Schema } from "effect"
import { ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"

const Release = Schema.TaggedStruct("Release", {})
const OpenDispute = Schema.TaggedStruct("OpenDispute", {})
const Freeze = Schema.TaggedStruct("Freeze", {})
const AwardRefund = Schema.TaggedStruct("AwardRefund", {})

const rules = Rules.of<typeof Escrow>()

export class Escrow extends State.Compound<Escrow>()("Escrow") {
  static states = States.make(() => [Funded, Disputed, Frozen, Released, Refunded])
}
class Funded extends State.Atomic<Funded>()("Funded") {
  static rules = rules(this, ({ on }) => [
    on(Release, Released),
    on(OpenDispute, Disputed),
  ])
}
class Disputed extends State.Atomic<Disputed>()("Disputed") {
  static rules = rules(this, ({ on }) => [
    on(Freeze, Frozen),
    on(AwardRefund, Refunded),
  ])
}
class Frozen extends State.Atomic<Frozen>()("Frozen") {
  // Omitting an exit rule here traps every frozen escrow in Running Frozen.
  static rules = rules(this, ({ on }) => [on(AwardRefund, Refunded)])
}
class Released extends State.Done<Released>()("Released") {}
class Refunded extends State.Done<Refunded>()("Refunded") {}

export const EscrowChart = Statechart.make(Escrow, {
  accepts: [Release, OpenDispute, Freeze, AwardRefund],
})

const events = [
  Release.make({}),
  OpenDispute.make({}),
  Freeze.make({}),
  AwardRefund.make({}),
]

const report = Effect.runSync(
  ModelCheck.verify(EscrowChart, {
    events,
    deadlocks: true,
    eventually: { settled: (snapshot) => snapshot._tag === "Done" },
    forbidUnreachable: true,
  }),
)
// report.status === "Passed", report.exhaustive === true, report.reachability.coverage === 1`

const replayRegressionCode = `import { Effect, Result } from "effect"
import { ModelCheck, Snapshot } from "@radiantops/motive"

const report = Effect.runSync(
  ModelCheck.explore(BuggyEscrowChart, {
    events,
    deadlocks: true,
    stopOnFirstViolation: false,
  }),
)

if (report.status === "Violated") {
  const violation = report.violations[0]!
  console.error(ModelCheck.formatCounterexample(violation))
  // Deadlock (No committing stimulus) at depth 2
  //   0. boot Escrow
  //   1. send OpenDispute
  //   2. send Freeze
  //   Running Frozen

  // Keep the discovered witness as a fast deterministic regression test.
  const atTrap = Effect.runSync(ModelCheck.replay(FixedEscrowChart, violation.trace))
  const settled = Result.getOrThrow(atTrap.send(AwardRefund.make({})))
  if (settled.snapshot._tag !== "Done" || !Snapshot.isStateActive(settled.snapshot, Refunded)) {
    throw new Error("Expected Frozen escrow to settle on AwardRefund")
  }
}`

const untriedEventsCode = `import { Effect, Exit, Schema } from "effect"
import { Activity, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"

const Start = Schema.TaggedStruct("Start", {})
// Private event: Socket declares sends: [Disconnect], omitted from accepts.
const Disconnect = Schema.TaggedStruct("Disconnect", {})
const Socket = Activity.make("Socket", { success: Schema.Void, sends: [Disconnect] })

const rules = Rules.of<typeof Stream>()

class Stream extends State.Compound<Stream>()("Stream") {
  static states = States.make(() => [Idle, Connected, Closed])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Start, Connected)])
}
class Connected extends State.Atomic<Connected>()("Connected") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Socket),
    on(Socket.Done, Closed),
    on(Disconnect, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}

const StreamChart = Statechart.make(Stream, { accepts: [Start] })

const report = Effect.runSync(
  ModelCheck.explore(StreamChart, {
    events: [Start.make({})],
    activities: { Socket: [Exit.void] },
    deadlocks: true,
  }),
)
// report.status === "Partial"
// report.exhaustive === false
// report.untried === [{ event: "Disconnect", from: "Socket", kind: "Activity" }]
// report.violations === [] (Connected is not falsely flagged as a Deadlock)`

const stateKeyCode = `import { Effect, Option, Schema } from "effect"
import { ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"

const Retry = Schema.TaggedStruct("Retry", {})
const Succeed = Schema.TaggedStruct("Succeed", {})

const rules = Rules.of<typeof Upload>()

class Upload extends State.Compound<Upload>()("Upload") {
  static states = States.make(() => [Uploading, Complete])
}
class Uploading extends State.Atomic<Uploading>()("Uploading", {
  attempts: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Retry).update(Uploading, ({ target }) => ({ attempts: target.attempts + 1 })),
    on(Succeed, Complete).when(({ state }) => state.attempts < 3),
  ])
}
class Complete extends State.Done<Complete>()("Complete") {}

const UploadChart = Statechart.make(Upload, { accepts: [Retry, Succeed] })

// Without stateKey, attempts grows without bound until maxStates or maxDepth stops the search.
// Preserve every value that affects the guard (0, 1, 2) and collapse all values >= 3 together.
const report = Effect.runSync(
  ModelCheck.verify(UploadChart, {
    events: [Retry.make({}), Succeed.make({})],
    stateKey: (snapshot) => {
      const uploading = Option.getOrUndefined(snapshot.at(Uploading))
      const bucket = uploading ? Math.min(uploading.attempts, 3) : "done"
      return snapshot._tag + ":" + snapshot.configuration.join(".") + ":" + bucket
    },
  }),
)
// report.status === "Passed", report.exhaustive === true`

const openSlotPatternCode = `import { Effect, Exit, Schema } from "effect"
import { Activity, ModelCheck, Resource, Rules, State, Statechart, States } from "@radiantops/motive"

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const LocalPool = Pool.as("LocalPool")
const PoolSlot = Pool.slot("Pool")
const RunJob = Activity.make("RunJob", {
  input: Schema.Struct({ permit: Pool.Input }),
  success: Schema.String,
})
const Retry = Schema.TaggedStruct("Retry", {})
const Abort = Schema.TaggedStruct("Abort", {})

const claimPermit = () => ({ permit: Pool.acquire("job-1") })

// 1. Share events, Activity, and claim helper between the production chart
//    (which attaches .using(PoolSlot)) and a closed WorkerModel (which provides LocalPool).
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Working, Blocked, Finished, Failed])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(RunJob, claimPermit).using(PoolSlot),
    on(RunJob.Done, Finished, ({ event }) => event.value),
    on(RunJob.Error, Blocked, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class Blocked extends State.Atomic<Blocked>()("Blocked", { reason: Schema.String }) {
  static rules = workerRules(this, ({ on }) => [
    on(Retry, Working),
    on(Abort, Failed, ({ state }) => state.reason),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.String) {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const WorkerChart = Statechart.make(Worker, { accepts: [Retry, Abort] })

const modelRules = Rules.of<typeof ClosedWorker>()
class ClosedWorker extends State.Compound<ClosedWorker>()("Worker") {
  static states = States.make(() => [ModelWorking, ModelBlocked, ModelFinished, ModelFailed])
}
class ModelWorking extends State.Atomic<ModelWorking>()("Working") {
  static rules = modelRules(this, ({ provide, invoke, on }) => [
    provide(LocalPool),
    invoke(RunJob, claimPermit),
    on(RunJob.Done, ModelFinished, ({ event }) => event.value),
    on(RunJob.Error, ModelBlocked, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class ModelBlocked extends State.Atomic<ModelBlocked>()("Blocked", { reason: Schema.String }) {
  static rules = modelRules(this, ({ on }) => [
    on(Retry, ModelWorking),
    on(Abort, ModelFailed, ({ state }) => state.reason),
  ])
}
class ModelFinished extends State.Done<ModelFinished>()("Finished", Schema.String) {}
class ModelFailed extends State.Error<ModelFailed>()("Failed", Schema.String) {}
const WorkerModel = Statechart.make(ClosedWorker, { accepts: [Retry, Abort] })

// Part A: verify the closed child model directly with success and Resource.Unavailable.
const busy = Resource.Unavailable(Pool).make({
  resource: "Pool",
  key: "job-1",
  permits: 1,
  path: ["permit"],
  reason: "Busy",
})

Effect.runSync(
  ModelCheck.verify(WorkerModel, {
    events: [Retry.make({}), Abort.make({})],
    activities: { RunJob: [Exit.succeed("ok"), Exit.fail(busy)] },
    deadlocks: true,
    forbidUnreachable: true,
  }),
)

// Part B: verify the parent harness with BOTH Exit.succeed and Exit.fail.
const coordinatorRules = Rules.of<typeof Coordinator>()
class Coordinator extends State.Compound<Coordinator>()("Coordinator") {
  static states = States.make(() => [Running, Complete, NeedsAttention])
  static rules = coordinatorRules(this, ({ provide }) => [provide(LocalPool)])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = coordinatorRules(this, ({ spawn, on }) => [
    spawn(WorkerChart).bind(WorkerChart.Pool, LocalPool),
    on(WorkerChart.Done, Complete, ({ event }) => event.value),
    on(WorkerChart.Error, NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Schema.String) {}
class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}

const CoordinatorChart = Statechart.make(Coordinator)

// Checking only Exit.succeed("ok") reports Passed and hides the deadlock in NeedsAttention.
// Including Exit.fail("Busy") produces a 1-step failing-child witness we can replay.
const parentReport = Effect.runSync(
  ModelCheck.explore(CoordinatorChart, {
    children: { Worker: [Exit.succeed("ok"), Exit.fail("Busy")] },
    deadlocks: true,
  }),
)

if (parentReport.status === "Violated") {
  const witness = parentReport.violations[0]!
  // witness.trace -> [{ op: "child", site: "Worker", exit: Exit.fail("Busy"), ... }]
  const replayed = Effect.runSync(ModelCheck.replay(CoordinatorChart, witness.trace))
  // replayed.snapshot.configuration -> ["", "NeedsAttention"]
  void replayed
}`

const { lesson } = defineLesson({
  id: "run-and-observe/model-checking",
  title: "Model Checking",
  examplePrefix: "model-checking",
  pageLayout: "reference",
  deck: "Opt-in bounded graph exploration over Motive's real synchronous kernel, with minimal counterexample traces and honest partial verdicts.",
  summary:
    "How ModelCheck.explore and ModelCheck.verify check deadlocks, invariants, liveness, and unreachable states, when bounds or report.untried produce a Partial verdict, how stateKey folds state spaces, and how to test state machines with open Resource slots.",
  keywords: [
    "model checking",
    "bounded exploration",
    "counterexample",
    "deadlock",
    "invariant",
    "liveness",
    "eventually",
    "stateKey",
    "untried",
    "resource slot",
    "replay",
  ],
  symbols: [
    "ModelCheck.explore",
    "ModelCheck.verify",
    "ModelCheck.replay",
    "ModelCheck.formatCounterexample",
    "ModelCheck.formatStep",
    "ModelCheck.canonicalStateKey",
    "ModelCheck.ModelCheckFailure",
    "Resource.Unavailable",
    "Simulator.make",
  ],
  diagnostics: [
    "ModelCheckFailure",
    "ModelCheckNeedsStateKey",
    "ResourceRequirementsNotClosed",
    "NonCommittingReplay",
    "InvalidModelCheckStep",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "the-three-answers",
      heading: "Bounded exploration and the three answers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`ModelCheck` is opt-in bounded graph exploration built directly on Motive's synchronous `Simulator` kernel. It executes your real compiled rules, guards, actions, virtual timers, and Resource ledgers without running live Activity or emit handlers. It explores only the finite commands, outcomes, and limits you supply, so it never claims an automatic proof for an unbounded state space or for external runtime scheduling.",
        },
        escrowExplorerPlate,
        {
          _tag: "Paragraph",
          text: 'Every run returns a `Report` with one of three `status` values: `"Passed"`, `"Violated"`, or `"Partial"`. Breadth-first search (`strategy: "bfs"`, the default) discovers shortest counterexample traces first; depth-first search (`strategy: "dfs"`) can trade trace minimality for a different traversal order while still propagating shorter depth budgets when a vertex is revisited.',
        },
        {
          _tag: "Table",
          headers: ["Report.status", "Meaning", "What ModelCheck.verify does"],
          rows: [
            [
              '`"Passed"`',
              "`exhaustive: true`, `bounds: []`, `untried: []`, and `violations: []`. Every state reachable under the supplied stimuli, timer mode, and `stateKey` satisfied all checks.",
              "Succeeds with the `Report`.",
            ],
            [
              '`"Violated"`',
              "`violations` is non-empty. Each violation carries `kind`, `name`, `depth`, minimal `trace`, failing `snapshot`, live `simulator`, and an optional `cycle` for looping liveness failures.",
              "Fails with `ModelCheckFailure` whose `message` is `ModelCheck.formatCounterexample(violations[0])`.",
            ],
            [
              '`"Partial"`',
              "`violations` is empty, but `exhaustive: false` because the search hit `maxStates` (default `10_000`, including boot), hit `maxDepth` (default `64` stimuli from boot), or recorded entries in `report.untried`.",
              "Fails with `ModelCheckFailure` naming the bound or untried events, unless `requireExhaustive: false` is set.",
            ],
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "escrow-check.ts",
          expand: true,
          code: escrowCheckCode,
        },
      ],
    },
    {
      id: "choose-a-check",
      heading: "Deadlocks, invariants, liveness, and replay",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Use `ModelCheck.explore(chart, options)` when you want property violations and partial bounds returned as plain `Report` data; only invalid options (`InvalidMaxStates`, `InvalidMaxDepth`), simulator or Schema errors, and unkeyable values (`ModelCheckNeedsStateKey`) fail the `Effect`. Use `ModelCheck.verify(chart, options)` inside tests when any violation or non-exhaustive search should fail the `Effect` with `ModelCheck.ModelCheckFailure` (pass `requireExhaustive: false` only when you intentionally accept a `"Partial"` report).',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "State invariants (`invariants` -> `InvariantViolation`):",
              detail:
                "Predicates `(snapshot) => boolean` checked at boot (depth `0`) and on every newly discovered state.",
            },
            {
              lead: "Transition invariants (`transitionInvariants` -> `TransitionViolation`):",
              detail:
                "Predicates `(before, after, step) => boolean` checked on every committing edge, including edges back into already-visited states.",
            },
            {
              lead: "Deadlocks (`deadlocks: true` -> `Deadlock`):",
              detail:
                "Flags any `Running` state where no supplied step commits. Even when `allowInterrupt: true`, an interrupt does not clear a deadlock. Use `allowDeadlock: (snapshot) => boolean` to exempt intentional resting states.",
            },
            {
              lead: "Liveness (`eventually` -> `LivenessViolation`):",
              detail:
                "Predicates `(snapshot) => boolean` requiring every maximal execution from boot to visit the goal at least once, with no fairness assumption (so an avoidable loop with an exit edge can still violate liveness). Produces either a finite non-goal dead end (`cycle: undefined`) or a lasso witness (`trace` prefix plus repeating `cycle` suffix).",
            },
            {
              lead: "Unreachable states (`forbidUnreachable: true` -> `UnreachableState`):",
              detail:
                "Flags any non-`History` state path absent from `report.reachability.reached`. Enforced only when `exhaustive` is `true`, because an unseen state on a partial run may simply lie past the search bound.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Exploration stops at the first violation by default (`stopOnFirstViolation: true`); set `stopOnFirstViolation: false` to collect every violation across the explored graph. Once a search finds a witness, turn `violation.trace` (and `violation.cycle` for a lasso) into a permanent regression test with `ModelCheck.replay(chart, trace, options)`. Replay runs the exact native `Step` values from boot with the same `simulator` input and timer bindings without re-running `events` or outcome generators, failing with `NonCommittingReplay` if a step no longer commits or `InvalidModelCheckStep` if a site no longer matches.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "replay-regression.ts",
          expand: true,
          code: replayRegressionCode,
        },
      ],
    },
    {
      id: "what-it-covers",
      heading: "What the checker covers and where it stops",
      blocks: [
        {
          _tag: "Paragraph",
          text: "From each expanded `Running` state, `ModelCheck` tries the finite stimuli configured in `options` and keeps only steps that commit a macrostep.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`events`:",
              detail:
                "A static list or state-dependent function `(snapshot) => readonly Command<C>[]` of accepted commands, including `Namespace.prepare(...)` values for placed components. Refused commands add no edges.",
            },
            {
              lead: "`activities`:",
              detail:
                "Keyed by Activity occurrence name (including `.as(...)` aliases and `.batch(...)` or `.each(...)` family names). Supply a static array of `Exit.succeed`, `Exit.fail`, or `Exit.die` values, or `(snapshot, member) => readonly Exit[]`.",
            },
            {
              lead: "`children`:",
              detail:
                "Keyed by spawn occurrence name (`Child`, `.as(...)`, `.batch(...)`, or `.each(...)`). Supplies child `Exit` outcomes directly at the parent boundary without stepping inside the child state machine.",
            },
            {
              lead: '`timers` (`"fire" | "advance" | "none"`, default `"fire"`):',
              detail:
                '`"fire"` triggers each armed timer (`fireTimer`) and expiring Resource key (`expire`) individually in any order while keeping the virtual clock fixed. `"advance"` jumps virtual time to the next earliest deadline (`advance`), firing all simultaneous due timers and expiries in mount and arming order. `"none"` ignores timers and expiries.',
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Clock advances and intermediate commits",
          text: 'Under `timers: "advance"`, one `advance` step runs every timer and Resource expiry due at that deadline (including zero-millisecond cascades) inside `Simulator.advanceTo` before returning a single settled snapshot. State `invariants` and `transitionInvariants` run only on that post-advance snapshot, so an intermediate commit between two simultaneous firings is not checked between steps. Neither `"fire"` nor `"advance"` explores arbitrary pauses between deadlines, and exploration stops at terminal states even if a retained Resource key can still expire.',
        },
        {
          _tag: "Paragraph",
          text: "When an expanded state has a running Activity or child that can deliver an event an active rule listens for, and the search has no step to send it, `ModelCheck` records it in `report.untried` rather than pretending the search was complete. This covers two exact cases: an Activity `sends` event omitted from `events` (including any private `sends` event not in `chart.accepts`), and any subscribed child emission (`on(child.emits.X, ...)`), which `ModelCheck` has no external step to inject even if `accepts` includes `X`.",
        },
        {
          _tag: "Paragraph",
          text: 'Any entry in `report.untried` sets `exhaustive: false`, so an otherwise clean run reports `status: "Partial"`. At the same time, `deadlocks: true` and `eventually` never treat a state with an untried event as a dead end, preventing false deadlock claims when running work could still advance the state machine. Broken invariants and loops around that state are still reported.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "untried-events.ts",
          expand: true,
          code: untriedEventsCode,
        },
      ],
    },
    {
      id: "when-two-states-are-the-same",
      heading: "State deduplication with stateKey",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'By default, `ModelCheck.canonicalStateKey(snapshot, now?)` encodes the active configuration, lifecycle status, result, state data, history bookmarks, work cohorts (including remaining timer deadlines under `timers: "advance"`), and Resource provider ledgers while normalizing away fresh grant IDs and monotonic ledger arrival counters. It handles plain data, arrays, `Date`, `URL`, `Map`, `Set`, built-in errors, `Schema` and `Data` classes, and Effect data types (`Option`, `Result`, `Exit`, `Cause` without stack traces, `DateTime`, `Duration`, `BigDecimal`, `Chunk`, `HashMap`, `HashSet`, and `Redacted` via a one-way digest). Unknown classes, private fields, getters, functions, symbols, buffers, regexes, or circular graphs fail with `ModelCheckNeedsStateKey`.',
        },
        {
          _tag: "Paragraph",
          text: 'Supply a custom `stateKey: (snapshot, now) => string` in two situations. First, when state fields grow without bound (monotonic counters, sequence-derived IDs, wall-clock timestamps, or append-only logs), every transition mints a new canonical key until `maxStates` or `maxDepth` forces a `"Partial"` verdict; folding equivalent values into a finite bucket lets exploration finish exhaustively. Second, when a guard or invariant reads something `canonicalStateKey` omits by default: `meta.receivedAt` (on machines without an absolute timer), `meta.seq`, or a member `ref`. In those cases, append that dependency to `ModelCheck.canonicalStateKey(snapshot, now)` so distinct behaviors stay separate.',
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Soundness tradeoff in custom stateKey functions",
          text: '`ModelCheck` expands outgoing steps from only the first state discovered under a given key. If your `stateKey` omits a field that a guard, producer, or invariant depends on, the explorer can merge a safe state with an unsafe state and report a false `"Passed"`. Only collapse fields that cannot change future enabled transitions or checked properties.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "state-key.ts",
          expand: true,
          code: stateKeyCode,
        },
      ],
    },
    {
      id: "open-resource-slots",
      heading: "State machines with open Resource slots",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Calling `ModelCheck.explore`, `ModelCheck.verify`, or `Simulator.make` directly on a state machine whose Activity attaches `.using(Slot)` fails at boot with `ResourceRequirementsNotClosed`. Mounting a local `provide(...)` inside that same machine does not satisfy an explicit `.using(Slot)` requirement, because an explicit slot always requires a parent `.bind(Child.Slot, Provider)` or a cross-root slot binding on a live engine.",
        },
        openSlotWitnessPlate,
        {
          _tag: "Paragraph",
          text: 'Wrapping the open-slot child in a parent harness that calls `provide(LocalPool)` and `spawn(WorkerChart).bind(WorkerChart.Pool, LocalPool)`, then running `ModelCheck.verify` with only `children: { Worker: [Exit.succeed("ok")] }`, returns `"Passed"` while letting two real bugs slip straight past. First, `ModelCheck` never steps inside spawned child machines; it injects only the `Exit` values listed under `children`, so a deadlock or invariant violation inside `WorkerChart` goes completely unchecked. Second, omitting `Exit.fail(...)` never executes the parent\'s `on(WorkerChart.Error, ...)` branch, leaving an unhandled failure state like `NeedsAttention` invisible.',
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Verify the child rules through a closed model:",
              detail:
                "Share the events, Activity, and claim helper between the production machine (which attaches `.using(PoolSlot)`) and a closed `WorkerModel` (which mounts `provide(LocalPool)` without `.using(PoolSlot)`). Run `ModelCheck.verify` on `WorkerModel` with both `Exit.succeed(...)` and `Exit.fail(Resource.Unavailable(Pool).make(...))`.",
            },
            {
              lead: "Verify the parent harness across both success and failure:",
              detail:
                "Bind `WorkerChart.Pool` in the parent harness and supply both `Exit.succeed(...)` and `Exit.fail(...)` under `children`. When a failing child reveals a parent bug, capture the failing-child witness (`rejectChild Worker ...`) and lock it down with `ModelCheck.replay`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "open-slot-check.ts",
          expand: true,
          code: openSlotPatternCode,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Where ModelCheck stops for Resources",
          text: "Even after both checks pass, `ModelCheck` runs over the synchronous `Simulator` without executing Effect `Layer`s. Live `acquire`, `release`, and `releaseGrant` hooks, multi-child contention across concurrent fibers, `Resource.attenuate` scope narrowing, and cross-root `authorize` policies still require a real engine test on `StatechartEngine.layerMemory` or Cluster.",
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
              "Step-by-step deterministic execution and branching traces",
              "[Simulation & Trace](/docs/run-and-observe/simulation-and-trace)",
            ],
            [
              "Relative and absolute deadlines on the virtual clock",
              "[Virtual Time](/docs/run-and-observe/virtual-time)",
            ],
            [
              "Injecting Activity and child Exits in simulation",
              "[Activity & Child Outcomes](/docs/run-and-observe/activity-and-child-outcomes)",
            ],
            [
              "Providers, slots, and Resource requirement closure",
              "[Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure)",
            ],
            [
              "Attenuation policies and cross-root Resource authority",
              "[Delegating Resource Authority with Attenuation](/docs/resource-boundaries/delegating-resource-authority-with-attenuation)",
            ],
            [
              "Testing live Layers on memory, browser, and Cluster engines",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "Full engine conformance suite and semantic comparisons",
              "[Testing, Simulation, and Conformance](/docs/understand/testing-simulation-and-conformance)",
            ],
            [
              "Compile-time, assembly, and runtime error diagnostics",
              "[Diagnostics](/docs/understand/laws)",
            ],
          ],
        },
      ],
    },
  ],
})

export const modelChecking: PublishedLesson = {
  lesson,
  examples: [],
}

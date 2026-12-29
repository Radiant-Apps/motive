import type { PlaygroundExample } from "../../contracts.js"
import { explorables } from "../../demos/RunAndObserveHubExplorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { observed, valueOf } from "../runtime.js"
import { TicketChart } from "./charts/ticket.js"
import { DocumentChart } from "./charts/document.js"
import { DoorChart } from "./charts/door.js"
import { ServiceWindowChart } from "./charts/serviceWindow.js"
import { CoordinatorChart } from "./charts/coordinator.js"
import { documents } from "./engines.js"
import { cluster, memory, readiness, resident } from "./hostPrograms.js"
import { doors, outcomes, windows } from "./simulations.js"
import { sources } from "./sources.js"
import { tickets } from "./tickets.js"
import { migrationCommit } from "./durable.js"
import { page, shows, paragraph, snippet } from "./page.js"
import { inspection, tracing } from "./observability.js"
import { administration } from "./administration.js"

const ticket = { source: sources.ticket }
const door = { source: sources.door, createRuntime: doors }
const clock = { source: sources.serviceWindow, createRuntime: windows }
const work = { source: sources.coordinator, createRuntime: outcomes }

const runAndObserve: readonly PublishedLesson[] = [
  defineLesson({
    id: "run-and-observe/overview",
    title: "Run & Observe",
    pageLayout: "hub",
    examplePrefix: "run-and-observe-overview",
    beats: [],
    exercises: [],
    deck: "Take a compiled state machine from `Statechart.make` to running instances, durable checkpoint recovery, typed client reads, and isolated `Simulator` rehearsals.",
    summary:
      "Follow one Ticket instance across live execution, encoded timeline snapshots and planned emits, trusted selections and scoped Views, and side-effect-free Simulator forks.",
    keywords: [
      "Run",
      "Persist",
      "Recover",
      "Read",
      "Rehearse",
      "Ticket",
      "Layer",
      "checkpoint",
      "View",
      "Simulator",
      "timeline",
    ],
    symbols: [
      "Statechart.make",
      "Statechart.id",
      "StatechartEngine.layerMemory",
      "View.make",
      "View.client",
      "Selection.option",
      "client.timeline",
      "Simulator.fromSnapshot",
      "ModelCheck",
    ],
    diagnostics: ["InstanceNotStarted", "InstanceEnded", "ChangesHistoryGap"],
    proseSections: [
      {
        id: "from-value-to-live",
        heading: "From Statechart.make to a running system",
        blocks: [
          paragraph(
            "`Statechart.make` hands you an immutable description. It has no running fibers, no open database connections, and no active instances. Drive `Ticket/42` live on the in-memory engine below and switch across all four lenses to inspect the same instance through Run, Persist, Read, and Rehearse.",
          ),
          {
            _tag: "Explorable",
            ...explorables["ticket-lifecycle"],
            outcome:
              'One `TicketChart` instance (`Ticket/42`) runs live on `StatechartEngine.layerMemory` across four lenses: Run reports `SendResult` outcomes (`NotStarted`, `Handled` with `position`, and `Refused`) and `InstanceEnded` failures after completion; Persist shows the encoded timeline snapshot from `client.timeline()` alongside the planned `AssignedNotice` emit from the transition; Read compares full `Selection.option(details, frame)` (including the private `note`) against scoped `View.client(surface, "42")` positioned reads (`position #3`, `owner: "Mina"`) and retained timeline rows; and Rehearse forks the live snapshot via `Simulator.fromSnapshot` to test `Resolve` locally (`Done #3`) while leaving the live instance `Running` at `#2` with zero side effects.',
          },
        ],
      },
      {
        id: "run-and-recover",
        heading: "Run on any engine and recover from checkpoints",
        blocks: [
          paragraph(
            "Wiring a state machine to an engine takes two Layers: `chart.toLayer(...)` registers the machine and its bindings by definition tag, and the engine Layer supplies the execution and storage host. Swap `StatechartEngine.layerMemory` for `BrowserStatechartEngine.layer` (SharedWorker plus IndexedDB) or `ClusterStatechartEngine.layerSingle` (Effect Cluster plus SQLite or PostgreSQL) without rewriting your states, queries, or rules.",
          ),
          paragraph(
            'Binding a handle with `(yield* TicketChart.client)(Statechart.id("42"))` never creates an instance on its own. When a state machine declares `input` (even when every field is optional), reading `client.snapshot` before `client.start()` fails with `InstanceNotStarted`. An awaited send succeeds with a three-case `SendResult`:',
          ),
          {
            _tag: "List",
            items: [
              {
                lead: "`Handled`",
                detail: "includes `position` (`{ chart, instance, seq }`) after the macrostep commits.",
              },
              {
                lead: "`Refused`",
                detail:
                  "means no active state had an enabled rule for that command; `seq` stays put and nothing is written to the timeline.",
              },
              {
                lead: "`NotStarted`",
                detail:
                  "means the state machine declares `input` and has not been started with `client.start()` yet.",
              },
            ],
          },
          paragraph(
            "Terminal instances use the Effect failure channel rather than `SendResult`: a fresh send to an ended instance fails with `InstanceEnded`, while a retained keyed replay of a previously accepted command can still return its original `Handled` result.",
          ),
          paragraph(
            "For host wiring across all three runtimes, see [Engines](/docs/run-and-observe/engines). For deciding which machines belong in Memory, a browser worker, or Cluster (and how `PrimaryKey` handles lost network replies), continue to [Choose an Engine](/docs/run-and-observe/choose-an-engine).",
          ),
          paragraph(
            "When an accepted command commits on a durable engine, the updated checkpoint head (active states, state-scoped data, history bookmarks, and armed timers or child work) commits in the same transaction as its planned outbox duties (wired emits, child births, child sends, and timer wakeups). Side-effect handlers run only after that transaction succeeds. If the process crashes mid-flight, a successor loads the committed checkpoint and drains unfinished duties rather than replaying every past event from `#1`, so recovery still works even when old timeline rows have been pruned.",
          ),
          paragraph(
            "See [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery) for transaction boundaries, `stepRetention`, and `RecoveryReadiness`, [Infrastructure as Effects](/docs/deployment/overview) for turnkey Node and cloud hosts, and [Versioning & Migrations](/docs/versioning-and-migrations/overview) when a new release changes persisted state shapes.",
          ),
        ],
      },
      {
        id: "read-and-rehearse",
        heading: "Read cleanly across trust boundaries and rehearse safely",
        blocks: [
          paragraph("Not every caller should see the full snapshot. Keep two read surfaces separate:"),
          {
            _tag: "List",
            items: [
              {
                lead: "Trusted in-process reads.",
                detail:
                  "`client.snapshot`, `client.changes`, `client.read(selection)`, `client.observe(selection)`, and `client.timeline({ fromSeq, limit })` expose the full state tree and retained step history. Anchor queries at a specific state with `TicketChart.at(Assigned).select(...)` so TypeScript proves the fields exist, and keep the outer `Option` (is `Assigned` active?) distinct from any inner `Option` (does `note` have text?).",
              },
              {
                lead: "Scoped client Views.",
                detail:
                  'Wrap public selections in `View.make(TicketChart).withView("owner", owner, ...)` and serve them over `ViewRpc` for remote callers or bind `View.client` in-process. Over `ViewRpc`, the server evaluates the projection before encoding, so unprojected fields such as the private `note` never cross the network wire. (By contrast, the resident browser client receives full snapshots from the SharedWorker and runs `View.client` projections locally in the tab.) Unchanged projections suppress duplicate stream frames, and `view.read("owner", { after: { chart: TicketChart.name, instance: view.id, seq: noted.position.seq }, positioned: true })` confirms a commit at `#3` even when `owner` stayed `"Mina"`.',
              },
            ],
          },
          paragraph(
            "See [Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline) and [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for cursor recovery, nested `Option` reads, and `awaitPresent`, [Views & RPC](/docs/views-and-rpc/overview) and [Effect UI & ChartUI](/docs/effect-ui/overview) for remote transport and UI binding, and [Observability](/docs/observability/overview) when you need end-to-end delivery provenance or cold storage inspection without waking idle instances.",
          ),
          paragraph(
            "To test edge cases before deploying, run the exact same kernel in `Simulator.make(chart, options)`. No Activity or emit handlers execute, virtual time advances only when you call `advance` or `advanceTo` (`fireTimer` fires a timer immediately at the current virtual instant), and every operation returns a fresh immutable simulator value so you can branch competing races from one saved state. When investigating a live bug, `Simulator.fromSnapshot(TicketChart, frame, options)` forks any compatible decoded snapshot (passing `timers` bindings whenever timers are armed) into a local sandbox without touching the running instance. Keep one difference in mind: `fromSnapshot` restarts relative timer durations from its start instant and resolves absolute timer bindings to their specified UTC instant, whereas a recovering durable engine preserves the original committed deadlines.",
          ),
          paragraph(
            "When targeted unit tests are not enough, add `ModelCheck` to explore reachable states within your bounds and return a concrete counterexample trace for deadlocks, broken invariants, or unfinished paths.",
          ),
          snippet(
            "run-and-observe-lifecycle",
            `import {
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
} from "@radiantops/motive"
import { Effect, Layer, Option, Result, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
const Resolve = Schema.TaggedStruct("Resolve", {})
const AssignedNotice = Schema.TaggedStruct("AssignedNotice", { assignee: Schema.String })
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", { subject: Schema.String }) {
  static states = States.make(() => [Unassigned, Assigned, Resolved])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee, note: Option.none() })).emit(
      AssignedNotice,
      ({ event }) => ({ assignee: event.assignee }),
    ),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddNote).update(Assigned, ({ event }) => ({ note: Option.some(event.text) })),
    on(Resolve, Resolved, ({ state }) => state.assignee),
  ])
}
class Resolved extends State.Done<Resolved>()("Resolved", Schema.String) {}

const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, AddNote, Resolve],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [new Ticket({ subject: input.subject ?? "Missing receipt" })],
})

const details = TicketChart.at(Assigned).select()
const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

const live = TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const lifecycle = Effect.gen(function* () {
  // 1. Run: address an instance, start it, and send typed commands.
  const client = (yield* TicketChart.client)(Statechart.id("42"))
  const view = yield* View.client(surface, "42")
  yield* client.start()
  yield* client.send.Assign({ assignee: "Mina" })
  const noted = yield* client.send.AddNote({ text: "Call after lunch" })

  // 2. Persist & 3. Read: inspect the committed snapshot, scoped View, and timeline.
  const frame = yield* client.snapshot
  const trusted = Selection.option(details, frame)
  const confirmed =
    noted.outcome === "Handled"
      ? yield* view.read("owner", {
          after: { chart: TicketChart.name, instance: view.id, seq: noted.position.seq },
          positioned: true,
        })
      : undefined
  const history = yield* client.timeline({ fromSeq: 1, limit: 10 })

  // 4. Rehearse: fork the live snapshot locally without touching Ticket/42.
  const fork = yield* Simulator.fromSnapshot(TicketChart, frame)
  const resolved = Result.getOrThrow(fork.send(Resolve.make({})))

  return {
    liveSeq: frame.seq,
    trusted,
    confirmed,
    snapshotAtHead: history.entries.at(-1)?.snapshot,
    forkStatus: resolved.snapshot._tag,
  }
}).pipe(Effect.provide(live), Effect.scoped)`,
          ),
        ],
      },
      {
        id: "roadmap",
        heading: "Lifecycle and operations roadmap",
        blocks: [
          paragraph(
            "Follow each stage from live execution through persistence, reads, and rehearsal, then continue into production observability and incident operations.",
          ),
          {
            _tag: "Table",
            headers: ["Stage", "Topic", "What you get there"],
            rows: [
              [
                "Run",
                "[Engines](/docs/run-and-observe/engines)",
                "Runnable Layer setups for Memory, Cluster plus SQLite or PostgreSQL, and the browser SharedWorker runtime.",
              ],
              [
                "Run",
                "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
                "How to split an app across all three engines and retry commands safely with `PrimaryKey` after lost replies.",
              ],
              [
                "Recover",
                "[Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
                "Crash-before vs. crash-after commit boundaries, delta checkpoints, `stepRetention`, `RecoveryReadiness`, and `ProviderFence`.",
              ],
              [
                "Recover",
                "[Versioning & Migrations](/docs/versioning-and-migrations/overview) and [Infrastructure as Effects](/docs/deployment/overview)",
                "Safe schema evolution across deploys (`Migration.Manifest`, `Migration.make`) and host deployment Layers.",
              ],
              [
                "Read",
                "[Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
                "Startup rules, `Engine.Driver.changes` cursors, `ChangesHistoryGap` recovery, inclusive `client.timeline` paging, and causal `view.read`.",
              ],
              [
                "Read",
                "[Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives)",
                "Compile-time `at()` and `when()` proofs, nested `Option<Option<T>>` reads, `awaitPresent`, and `ChartUI.render`.",
              ],
              [
                "Read",
                "[Views & RPC](/docs/views-and-rpc/overview) and [Effect UI & ChartUI](/docs/effect-ui/overview)",
                "Authorized remote View transports (WebSocket, NDJSON, unary HTTP) and shared reactive UI subscriptions.",
              ],
              [
                "Rehearse",
                "[Simulation & Trace](/docs/run-and-observe/simulation-and-trace)",
                "Immutable branching on `Simulator.make`, `Simulator.TraceEntry`, and forking retained snapshots via `Simulator.fromSnapshot`.",
              ],
              [
                "Rehearse",
                "[Virtual Time](/docs/run-and-observe/virtual-time) and [Activity & Child Outcomes](/docs/run-and-observe/activity-and-child-outcomes)",
                "Deterministic timer advancement, tie-breaking, ref fencing, and injecting Activity or child completions without running handlers.",
              ],
              [
                "Rehearse",
                "[Model Checking](/docs/run-and-observe/model-checking)",
                "Exhaustive state-space checks for deadlocks, invariants, and liveness with concrete counterexample witnesses.",
              ],
              [
                "Observe & Operate",
                "[Observability](/docs/observability/overview), [Inspect an Instance](/docs/observability/inspect-an-instance), [Explorer](/docs/observability/explorer), and [Operations](/docs/operations/overview)",
                "End-to-end provenance and outbox tracking, cold storage inspection, visual timeline scrubbing, and authorized incident repair.",
              ],
            ],
          },
        ],
      },
    ],
  }),
  page({
    slug: "engines",
    title: "Engines",
    chart: DocumentChart,
    deck: "Compare how Memory, Cluster + SQL, and the Browser SharedWorker engine persist committed state and pending outbox duties across crashes.",
    summary:
      "Model a crash or reload after Publish commits and before indexing finishes across all three Motive engines.",
    keywords: ["SQL", "SharedWorker", "IndexedDB", "Scope", "Document", "outbox"],
    symbols: [
      "StatechartEngine.layerMemory",
      "ClusterStatechartEngine.layerSingle",
      "BrowserStatechartEngine.layer",
      "runResident",
      "BrowserStatechartClient.layerResident",
    ],
    diagnostics: ["GenerationProtocolFailure"],
    steps: [
      {
        source: memory,
        createRuntime: documents("Memory"),
        title: "In-memory engine scoped to one process",
        body: "Click `Publish`. The transition plans `IndexRequested`. The Memory engine keeps state, receipts, and a bounded timeline inside its Effect `Scope`, so simulating a process crash leaves a fresh engine with no record of the edition.",
        focus: ["StatechartEngine.layerMemory", "on(Publish"],
        prompt: "Click `Publish`, then model a process crash.",
        expected:
          "`Plan` shows `IndexRequested`, `Failure` is `Process crash`, and `Surviving head` is `Lost`.",
        check: shows({ Plan: "IndexRequested", Failure: "Process crash", "Surviving head": "Lost" }),
      },
      {
        source: cluster,
        mode: "host",
        createRuntime: documents("Cluster"),
        title: "Cluster and SQL durable recovery model",
        body: "Click `Publish` and model a process crash after commit. On a durable SQLite or PostgreSQL store, the next runner recovers both `Published` and the pending `IndexRequested` outbox duty.",
        focus: ["ClusterStatechartEngine.layerSingle", "StatechartStorage.layerSqlite"],
        prompt: "Model a process crash after `Publish` on the Cluster engine.",
        expected: "`Surviving head` stays `Published` and `Outbox` keeps `IndexRequested owed`.",
        check: shows({
          Failure: "Process crash",
          "Surviving head": "Published",
          Outbox: "IndexRequested owed",
        }),
      },
      {
        source: resident,
        mode: "host",
        createRuntime: documents("Resident"),
        title: "Browser SharedWorker and IndexedDB model",
        body: "Click `Publish` and model a tab reload. A resident SharedWorker writes the committed head and pending duty in one IndexedDB transaction, surviving reloads until site data is cleared.",
        focus: [
          "runResident(generation",
          "locks: navigator.locks",
          "BrowserStatechartClient.layerResident",
        ],
        prompt: "Model a tab reload while edition 1 is waiting for indexing.",
        expected: "`Surviving head` stays `Published` and `Outbox` keeps `IndexRequested owed`.",
        check: shows({
          Failure: "Tab reload",
          "Surviving head": "Published",
          Outbox: "IndexRequested owed",
        }),
      },
    ],
    proseSections: [
      {
        id: "boundaries",
        heading: "What commits inside the database transaction",
        blocks: [
          paragraph(
            "Memory defaults to `timelineRetention: 100` within its `Scope`. For durable server restarts, back Cluster with a disk SQLite file or PostgreSQL database.",
          ),
          paragraph(
            "`StatechartStorage.layerSqlite` or `layerPostgres` supplies one `SqlClient` to `ClusterStatechartEngine.layerSingle`, which installs `TimelySqlMessageStorage`. The checkpoint, changed family members, timeline step, receipt, outbox duties, timer wakeups, and Cluster reply all commit in one SQL transaction; external handlers such as search indexing execute afterward.",
          ),
          paragraph(
            "For a turnkey server, register charts with `@radiantops/motive-alchemy` and import `@radiantops/motive-alchemy/node`. `Node.serve` or `Node.run` initializes the SQL layers, completes recovery, and runs `beforeServe` before accepting traffic.",
          ),
          paragraph(
            "Because an acknowledgement can be lost after an external write succeeds, real receivers should deduplicate the supplied `idempotencyKey` atomically with their write.",
          ),
        ],
      },
      {
        id: "worker",
        heading: "Browser resident runtime requirements",
        blocks: [
          paragraph(
            "The resident browser runtime requires a secure context, `SharedWorker`, Web Locks, Web Crypto, and IndexedDB. Call `serve(self)` in the worker entry point; Motive derives the resident lock automatically from the storage identity and holds it through shutdown.",
          ),
          paragraph(
            "On startup, the worker registers charts, recovers persisted state, runs `beforeReady`, finalizes registrations, and accepts tab clients via `BrowserStatechartClient.layerResident`. Browser storage can still be denied, evicted, or cleared by the user.",
          ),
        ],
      },
    ],
  }),
  page({
    slug: "client-reads-and-timeline",
    title: "Client Reads & Timeline",
    chart: TicketChart,
    deck: "Read snapshots, subscribe to client.changes, page retained history with client.timeline, and verify private writes with positioned View reads.",
    summary:
      "Compare reads before and after start(), inspect why a View suppresses unchanged projections, and confirm a private note using receipt.position.",
    keywords: ["snapshot", "cursor", "receipt", "causal floor", "timeline", "history"],
    symbols: ["Statechart.id", "client.changes", "client.timeline", "resourceLedger", "observeLedger"],
    diagnostics: ["InstanceNotStarted", "ChangesHistoryGap", "PositionMismatch"],
    steps: [
      {
        ...ticket,
        createRuntime: tickets("birth"),
        title: "Reads and commands before start()",
        body: "Read `snapshot` before calling `start()`: because `Ticket` requires startup input, reading fails with `InstanceNotStarted` and `Assign` returns `NotStarted`. After `start()`, `Resolve` is refused in `Unassigned` while `Assign` commits.",
        focus: ['Statechart.id("42")', "client.start()"],
        prompt: "Read before starting, start the ticket, and send `Resolve` while unassigned.",
        expected: "`Snapshot read` is `InstanceNotStarted`, `Command` is `Refused`, and sequence is `#1`.",
        check: (s) =>
          s.seq === 1 && shows({ "Snapshot read": "InstanceNotStarted", Command: "Refused" })(s),
      },
      {
        ...ticket,
        createRuntime: tickets("changes"),
        title: "Private updates and deduplicated View streams",
        body: "Starting from `Assigned`, add a private note. A fresh `client.changes` subscription observes `#3`, while an open customer `View` subscription suppresses a duplicate emission because the projected assignee did not change.",
        focus: ["client.changes", "view.observe", "client.send.AddNote"],
        prompt: "Add a private note without changing the assigned agent.",
        expected: "`New subscription` advances to `#3` while `Ongoing View` is `Suppressed`.",
        check: shows({ "New subscription": "#3", "Ongoing View": "Suppressed" }),
      },
      {
        ...ticket,
        createRuntime: tickets("timeline"),
        title: "Timeline paging and positioned View reads",
        body: "Page `client.timeline` from `#1` then `#2`, add a private note, and pass its `receipt.position` into `view.read(..., { after, positioned: true })` to confirm the write committed at `#3` even though the visible assignee stayed `Mina`.",
        focus: ["client.timeline", "after: receipt.position"],
        prompt: "Page starting at `#2` and perform a positioned read after the private note at `#3`.",
        expected: "`Page · limit 1` shows `#2` and `Positioned read` shows `#3 · Mina`.",
        check: shows({ "Page · limit 1": "#2", "Positioned read": "#3 · Mina" }),
      },
    ],
    proseSections: [
      {
        id: "birth",
        heading: "Starting an instance vs. creating a client handle",
        blocks: [
          paragraph(
            '`(yield* TicketChart.client)(Statechart.id("42"))` creates a handle without starting the instance. Reading `client.snapshot` before startup fails with `InstanceNotStarted`. Charts with required input return `NotStarted` on early sends, whereas inputless charts can auto-start on the first command. Once running, `Handled` returns the committed position and `Refused` leaves sequence unchanged.',
          ),
        ],
      },
      {
        id: "coordinates",
        heading: "Exclusive cursors, inclusive pages, and causal floors",
        blocks: [
          paragraph(
            "Subscribe directly to `client.changes` to receive the current frame followed by subsequent commits without a gap; the stream completes after a terminal frame.",
          ),
          {
            _tag: "Table",
            headers: ["API", "Behavior at sequence 2", "Error / pagination handling"],
            rows: [
              [
                "`Engine.Driver.changes` with `after: { seq: 2 }`",
                "Exclusive: resumes at `#3`.",
                "On `ChangesHistoryGap`, fetch a fresh snapshot and resume after its `seq`.",
              ],
              [
                "`client.timeline` with `fromSeq: 2`",
                "Inclusive: returns retained steps from `#2`.",
                "Pass `next` back as `fromSeq` (default limit 100, max 1,000).",
              ],
              [
                "`view.read` with `after: receipt.position`",
                "Inclusive causal floor: waits for `#2` or later.",
                "Pass `positioned: true` to return the resolved coordinate; mismatches or early termination yield `PositionMismatch`.",
              ],
            ],
          },
          snippet(
            "resume",
            `import type { Engine } from "@radiantops/motive/driver"
import { Effect } from "effect"

export const resubscribe = (driver: Engine.Driver, chart: string, id: string) =>
  Effect.gen(function* () {
    const current = yield* driver.snapshot(chart, id)
    const later = driver.changes(chart, id, { after: { seq: current.seq } })
    return { current, later }
  })`,
          ),
          paragraph(
            "Do not wait for a `View` stream emission to confirm a write that only changes hidden fields. Use a positioned `view.read` instead. For resource grants that change between chart commits, use `resourceLedger` and `observeLedger`.",
          ),
        ],
      },
    ],
  }),
  page({
    slug: "selections-and-perspectives",
    title: "Selections & Perspectives",
    chart: TicketChart,
    deck: "Keep selection absence separate from optional field absence, and handle terminal instances cleanly in awaitPresent and ChartUI.render.",
    summary:
      "Read Ticket.at(Assigned) strictly, inspect Option<Option<string>> for optional notes, and test awaitPresent and send after resolution.",
    keywords: ["owner", "proof", "optional", "terminal", "authorization"],
    symbols: [
      "Selection.option",
      "Query.option",
      "chart.when",
      "Guard.active",
      "client.awaitPresent",
      "ChartUI.render",
    ],
    diagnostics: ["StrictReadMustBeProvablyActive", "EndedBeforePresence", "InstanceEnded"],
    steps: [
      {
        ...ticket,
        createRuntime: tickets("proof"),
        title: "Strict reads anchored at Assigned",
        body: "Assign Mina so `TicketChart.at(Assigned)` becomes present and allows a strict `yield* Assigned` read, while the compound `Ticket` selection tracks whichever child is active.",
        focus: ["TicketChart.at(Assigned).select", "yield* Assigned", "assignment.select()"],
        prompt: "Assign Mina so the strict `Assigned` selection is present.",
        expected: "`Ticket.substate` is `Assigned` and `Strict owner` is `Mina`.",
        check: shows({ "Ticket.substate": "Assigned", "Strict owner": "Mina" }),
      },
      {
        ...ticket,
        createRuntime: tickets("options"),
        title: "Nested Options distinguish inactive state from missing field",
        body: "While unassigned, the note selection returns `None`. Assign Mina without adding a note: the result is `Some(None)` (assigned, no note yet). Add a note, then resolve to return to `None`.",
        focus: ["Query.option(Assigned)", "TicketChart.when", "(yield* Assigned).note"],
        prompt: "Assign Mina while leaving the note empty.",
        expected: "`Assigned → note` is `Some(None)` and `Guard proof` is `Mina`.",
        check: shows({ "Assigned → note": "Some(None)", "Guard proof": "Mina" }),
      },
      {
        ...ticket,
        createRuntime: tickets("terminal"),
        title: "Terminal snapshots, awaitPresent, and post-end sends",
        body: "Await `Assigned` while Mina is working, then resolve and call `awaitPresent(Assigned)` again (`EndedBeforePresence`) and send another command (`InstanceEnded`), while `Resolved.value` remains readable.",
        focus: ["client.awaitPresent", "client.read(note)", "client.observe(note)"],
        prompt: "Resolve the ticket, await `Assigned`, and send a command after termination.",
        expected:
          "`Resolved.value` is `Mina`, `awaitPresent` is `EndedBeforePresence`, and `Command` is `InstanceEnded`.",
        check: shows({
          "Resolved.value": "Mina",
          awaitPresent: "EndedBeforePresence",
          Command: "InstanceEnded",
        }),
      },
    ],
    proseSections: [
      {
        id: "proof",
        heading: "How perspectives guarantee strict reads",
        blocks: [
          paragraph(
            "`TicketChart.at(Assigned).select(query)` guarantees `Assigned` and its ancestor `Ticket` are active whenever the query runs, so strict `yield* Assigned` reads succeed without checks. Reading a sibling such as `Resolved` strictly is rejected; use `Query.option(Resolved)` when presence is not guaranteed.",
          ),
          paragraph(
            "Calling `.select()` with no query returns `State.DataOf<S>` for a leaf, `{ state, substate }` for a compound state, and `{ state, substates }` for a parallel state. Use `Selection.option(selection, snapshot)` or check `isPresent` first.",
          ),
          paragraph(
            "The outer `Option` indicates whether the selection's anchor state or guard matched; an inner `Option` reflects an optional query or field. Keep both layers separate rather than flattening `Option<Option<A>>`.",
          ),
          paragraph(
            "`chart.when(guard)` anchors a selection on compound boolean guards (`Guard.active`, `Guard.inactive`, `Guard.done`, combined with `Guard.and`, `Guard.or`, `Guard.not`). Strict reads are allowed only for states active in every configuration satisfying the guard.",
          ),
        ],
      },
      {
        id: "display",
        heading: "Rendering presence, absence, and errors in UI",
        blocks: [
          paragraph(
            "`client.read` fetches one `Option`, `client.observe` streams updates, and `client.awaitPresent` waits until the selection holds (or fails with `EndedBeforePresence` if the chart terminates first).",
          ),
          paragraph(
            "In `ChartUI.render`, `absent` means the read succeeded while the selection's state was inactive, while `failure` hides any earlier value. A refused authorization goes to `failure` at once. With `fromView`, a lost connection keeps the last value with `waiting: true`, and goes to `failure` if no new value arrives within 30 seconds.",
          ),
          snippet(
            "render-owner",
            `const reconnecting = (waiting: boolean) => (waiting ? " (reconnecting)" : "")

// Pass these cases to ChartUI.render(result, ownerCases).
export const ownerCases = {
  initial: () => "Checking assignment",
  failure: () => "Assignment unavailable",
  absent: (waiting: boolean) => "No active assignment" + reconnecting(waiting),
  present: (name: string, waiting: boolean) => name + reconnecting(waiting),
}`,
          ),
        ],
      },
    ],
  }),
  page({
    slug: "simulation-and-trace",
    title: "Simulation & Trace",
    chart: DoorChart,
    deck: "Simulator values are immutable, letting you branch alternate command sequences and fork from any saved snapshot with zero side effects.",
    summary:
      "Send commands on a Door simulator, branch OpenDoor vs. Lock from the same saved state, and fork from a retained snapshot.",
    keywords: ["immutable", "Door", "Workbench", "fork"],
    symbols: ["Simulator.make", "Simulator.TraceEntry", "Simulator.fromSnapshot", "Result"],
    diagnostics: ["Unhandled", "Refused"],
    applicationsHeading: "Go further",
    applications: [
      {
        eyebrow: "Every path",
        title: "Model Checking",
        body: "Explore reachable states within your model and bounds, and get back a concrete trace when a rule fails.",
        href: "/docs/run-and-observe/model-checking",
      },
      {
        eyebrow: "Work",
        title: "Activity & Child Outcomes",
        body: "Decide how an Activity or a child chart ends without running its handler.",
        href: "/docs/run-and-observe/activity-and-child-outcomes",
      },
    ],
    steps: [
      {
        ...door,
        title: "Inspect snapshot, clock, and trace",
        body: "Send `OpenDoor` from the initial state to advance to `Open` at `#2` with two trace entries. Virtual time stays fixed until you explicitly advance it.",
        focus: ["Simulator.make(DoorChart"],
        prompt: "Send `OpenDoor` from the initial snapshot.",
        expected: "`Current` is `Open` at `#2` with `Trace entries: 2`.",
        check: (s) => s.seq === 2 && shows({ Current: "Open", "Trace entries": "2" })(s),
      },
      {
        ...door,
        title: "Branch two outcomes from one saved simulator",
        body: "Send `OpenDoor` on one branch and `Lock` on another from `saved`: each returns an independent `Result` without mutating `saved`. Sending `OpenDoor` to the locked branch records `Unhandled` (`Refused`).",
        focus: ["saved.send(OpenDoor", "saved.send(Lock", "locked.send(OpenDoor"],
        prompt: "Create both branches and send `OpenDoor` to the locked branch.",
        expected: "`Saved` remains `Closed #1`, `Simulator` is `Unhandled`, and `Kernel` is `Refused`.",
        check: shows({
          A: "Open",
          B: "Locked",
          Saved: "Closed #1",
          Simulator: "Unhandled",
          Kernel: "Refused",
        }),
      },
      {
        ...door,
        title: "Fork from a retained snapshot",
        body: "Open the door, fork with `Simulator.fromSnapshot`, and send `CloseDoor` on the fork. The fork starts at `#2` with an empty trace and records `CloseDoor` as its first entry.",
        focus: ["Simulator.fromSnapshot", "refused.trace"],
        prompt: "Fork from the open door at `#2` and close only the fork.",
        expected:
          "`Fork origin` is `#2`, `Trace entries` is `1`, `Current` is `Closed`, and `Committed` is `true`.",
        check: shows({ "Fork origin": "#2", "Trace entries": "1", Current: "Closed", Committed: "true" }),
      },
    ],
    proseSections: [
      {
        id: "entries",
        heading: "Reading Simulator.TraceEntry",
        blocks: [
          paragraph(
            "`Simulator.make(chart, options)` runs the exact deterministic kernel used by live engines. Unhandled commands return a successful `Result` with a new `Unhandled` trace entry and no sequence increment.",
          ),
          {
            _tag: "Table",
            headers: ["Field", "Meaning"],
            rows: [
              [
                "`op`, `from`, `to`",
                "Operation kind and virtual epoch timestamps (multiple operations can occur at the same instant).",
              ],
              [
                "`outcome`, `reason`",
                "`Step`, `Unhandled`, `Stale`, `Noop`, or `AlreadyTerminal` (with `NotArmed` or `Superseded` for stale injections).",
              ],
              [
                "`step`",
                "Optional decision record containing `committed`, microsteps, planned intents, and winning rules.",
              ],
            ],
          },
          paragraph(
            "Workbench's `Fork Here` calls `Simulator.fromSnapshot`, validating the snapshot, starting a clean trace, and recomputing virtual deadlines without replaying durable history or invoking real handlers.",
          ),
        ],
      },
    ],
  }),
  page({
    slug: "virtual-time",
    title: "Virtual Time",
    chart: ServiceWindowChart,
    deck: "Drive deterministic timer schedules in tests using Simulator.advance, advanceTo, and targeted fireTimer calls.",
    summary:
      "Compare deadline inheritance on fork, drain tied deadlines in mount order, and fire a single timer ref without advancing the clock.",
    keywords: ["deadline", "UTC", "mount", "ordinal", "superseded"],
    symbols: ["Timer.relative", "Timer.absolute", ".as", "advanceTo", "fireTimer"],
    diagnostics: [
      "CannotReverseClock",
      "CascadeLimitExceeded",
      "MicrostepLimitExceeded",
      "AmbiguousInjection",
      "UnresolvedReference",
    ],
    steps: [
      {
        ...clock,
        title: "Virtual deadlines across a fork",
        body: "`LeftDeadline` and `RightDeadline` share the `Deadline` binding. Advance 4 seconds and compare a fork: the original timers have 1 second left (`+5s`), while `Simulator.fromSnapshot` recomputes fresh 5-second deadlines (`+9s`).",
        focus: ["Deadline.as", "const startAt", "const timers"],
        prompt: "Advance 4 seconds and compare the original deadlines with a fork.",
        expected: "`Left due` and `Right due` are `+5s`, while `Fork · Left / Right` is `+9s / +9s`.",
        check: shows({ "Left due": "+5s", "Right due": "+5s", "Fork · Left / Right": "+9s / +9s" }),
      },
      {
        ...clock,
        title: "Deterministic firing order at tied deadlines",
        body: "Advance 4 seconds (`Noop`), then advance to `09:00:05 UTC`. Tied deadlines fire deterministically in compiled mount order (`LeftDeadline → RightDeadline`).",
        focus: ['sim.advance("4 seconds")', 'sim.advance("5 seconds")', "early.advanceTo"],
        prompt: "Advance 4 seconds (`Noop`), then advance to `09:00:05 UTC`.",
        expected: "`Firing order` is `LeftDeadline → RightDeadline` at `2026-01-01T09:00:05.000Z`.",
        check: (s) =>
          observed(s, "advance", "Noop") &&
          shows({ "Firing order": "LeftDeadline → RightDeadline", Clock: "2026-01-01T09:00:05.000Z" })(s),
      },
      {
        ...clock,
        title: "Fire a specific timer ref and fence superseded refs",
        body: "Restart `Right`, try firing the old ref (`Stale · Superseded`), then call `fireTimer` on the active `RightDeadline` at `09:00:00 UTC` while leaving `Left` armed.",
        focus: ["fireTimer(RightDeadline", "restart(RightDeadline)"],
        prompt: "Fire the superseded ref, then fire the active `RightDeadline` at `09:00:00 UTC`.",
        expected: "`Stale` is recorded, `Right due` is `Expired`, and `Left due` stays `+5s`.",
        check: (s) =>
          observed(s, "fireTimer", "Stale") &&
          shows({ "Right due": "Expired", "Left due": "+5s", Clock: "2026-01-01T09:00:00.000Z" })(s),
      },
    ],
    proseSections: [
      {
        id: "binding",
        heading: "Binding relative durations and absolute instants",
        blocks: [
          paragraph(
            "`Simulator.make(chart, { startAt, timers })` starts at the Unix epoch when `startAt` is omitted. Bind `Timer.relative` to a duration and `Timer.absolute` to a UTC `DateTime`; `.as(...)` aliases share the base timer's binding key.",
          ),
          snippet(
            "absolute",
            `import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime } from "effect"

const Cutoff = Timer.absolute("Cutoff")
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ arm, on }) => [arm(Cutoff), on(Cutoff.Done)])
}
export const desk = Simulator.make(Statechart.make(Desk), {
  startAt: DateTime.makeUnsafe("2026-01-01T09:00:00Z"),
  timers: { Cutoff: DateTime.makeUnsafe("2026-01-01T17:00:00Z") },
})`,
          ),
        ],
      },
      {
        id: "bounds",
        heading: "Clock bounds, tie-breaking, and manual firing",
        blocks: [
          paragraph(
            "`advance` adds a duration and `advanceTo` jumps to a UTC instant, firing due timers in timestamp order with ties broken by mount index and member ordinal. Calling `advanceTo` with an earlier instant returns a failed `Result` with `CannotReverseClock`.",
          ),
          paragraph(
            "More than 256 timer firings in a single advance triggers `CascadeLimitExceeded` (separate from the kernel's 256-microstep `MicrostepLimitExceeded` bound).",
          ),
          paragraph(
            "`fireTimer(site, { key, ref })` targets a single timer without moving the clock. Ambiguous candidates fail with `AmbiguousInjection`, unknown sites with `UnresolvedReference`, and obsolete refs return `Stale · Superseded`. Durable recovery preserves committed wall-clock deadlines rather than restarting durations.",
          ),
        ],
      },
    ],
  }),
  page({
    slug: "activity-and-child-outcomes",
    title: "Activity & Child Outcomes",
    chart: CoordinatorChart,
    deck: "Inject synthetic Activity and child outcomes in Simulator tests while fencing stale Activity refs after state reentry.",
    summary:
      "Inspect pending Activity and child channels, fence a stale FetchRecord ref, and settle IndexerSite independently.",
    keywords: ["Coordinator", "mount", "attempt", "delivery", "epoch"],
    symbols: ["invoke", "spawn", "resolve", "reject", "resolveChild", "rejectChild", "Resource.Output"],
    diagnostics: ["Stale", "Superseded"],
    steps: [
      {
        ...work,
        title: "Pending channels without running real handlers",
        body: "`Fetching` mounts `FetchRecord` and `Delegating` mounts `IndexerSite`. The Simulator leaves both pending. Inject an outcome to run the parent’s rules without running either the handler or the child.",
        focus: ["invoke(FetchRecord)", "spawn(IndexerSite)"],
        prompt: "Inspect both pending mounts before settling either.",
        expected: "`Pending channels` lists both `FetchRecord` and `IndexerSite`.",
        check: (s) =>
          ["FetchRecord", "IndexerSite"].every(
            (site) => valueOf(s, "Pending channels")?.includes(site) === true,
          ),
      },
      {
        ...work,
        title: "Fence a stale Activity ref after reentry",
        body: "Reenter `Fetching` to replace `FetchRecord`. Resolve the previous ref (`Stale`), then reject the current ref to enter `Unavailable` while `Delegating` stays active.",
        focus: ["sim.resolve(FetchRecord", "sim.reject(FetchRecord", "replaced.resolve"],
        prompt: "Resolve the stale ref, then reject the current fetch.",
        expected:
          "`Stale` is recorded, `Activity lane` is `Unavailable`, and `Child lane` remains `Delegating`.",
        check: (s) =>
          observed(s, "resolve", "Stale") &&
          shows({ "Activity lane": "Unavailable", "Child lane": "Delegating" })(s),
      },
      {
        ...work,
        title: "Settle a child chart independently",
        body: "Call `resolveChild` or `rejectChild` on `IndexerSite` to test the parent's child outcome transitions while `FetchRecord` is still in flight.",
        focus: ["sim.resolveChild", "sim.rejectChild"],
        prompt: "Reject `IndexerSite` while `FetchRecord` stays active.",
        expected: "`Child lane` is `Blocked` while `Activity lane` stays `Fetching`.",
        check: shows({ "Child lane": "Blocked", "Activity lane": "Fetching" }),
      },
    ],
    proseSections: [
      {
        id: "coordinates",
        heading: "Targeting Activities vs. child charts in Simulator",
        blocks: [
          paragraph(
            "Pass `{ ref }` to `sim.resolve(site, value, { ref })` or `sim.reject(site, cause, { ref })` to verify stale-ref fencing when an Activity is replaced.",
          ),
          paragraph(
            "Use `sim.resolveChild(site, value)` / `sim.rejectChild(site, cause)` for singular children, or pass the member key as the second argument for `.batch`/`.each` child families. Child helpers always target the active child at that site/key.",
          ),
        ],
      },
      {
        id: "publication",
        heading: "What still requires an engine integration test",
        blocks: [
          paragraph(
            '`sim.reject(FetchRecord, Cause.fail("timeout"))` injects the final failure directly. Even with a `Retry` policy, the Simulator skips the live schedule. Use an engine test with a failing handler to check the attempt count and delay.',
          ),
          paragraph(
            "For `Resource.Output`, the Simulator can synthesize publication confirmations, but only a live provider test verifies actual staging, publication, and external visibility.",
          ),
        ],
      },
    ],
  }),
]

export const beforeInspection = [...runAndObserve, ...inspection]
export const afterInspection = [...tracing, ...administration]
export const runtimeLessons = [...beforeInspection, ...afterInspection]

export const wave2eExtraExamples: readonly PlaygroundExample[] = [
  {
    id: "recovery-readiness-01",
    mode: "host",
    lessonId: "run-and-observe/persistence-and-recovery",
    filename: "recovery-readiness-01.ts",
    title: "Recovery readiness with a pending receipt",
    summary:
      "Inspect how a SQLite runner reaches recovery readiness while a receipt is still pending. Download the program to try it in a fresh directory.",
    sourceCode: readiness,
  },
  {
    id: "migration-commit-01",
    mode: "host",
    lessonId: "versioning-and-migrations/migrations",
    filename: "migration-commit-01.ts",
    title: "Commit the Account upgrade",
    summary:
      "Trace the SQLite migration from Account to a USD ledger. Copy the checks for the retained Review deadline and the receipt returned on retry.",
    sourceCode: migrationCommit,
  },
]

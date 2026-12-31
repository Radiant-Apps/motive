import type { PlaygroundExample } from "../../contracts.js"
import type { PublishedLesson } from "../authoring.js"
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
import { observability } from "./observability.js"
import { administration } from "./administration.js"

const ticket = { source: sources.ticket }
const door = { source: sources.door, createRuntime: doors }
const clock = { source: sources.serviceWindow, createRuntime: windows }
const work = { source: sources.coordinator, createRuntime: outcomes }

export const wave2eLessons: readonly PublishedLesson[] = [
  page({
    slug: "overview",
    title: "Run & Observe",
    chart: TicketChart,
    deck: "See how one live Ticket machine looks through a trusted client, a customer-scoped View, a retained timeline, and an isolated simulation fork.",
    summary:
      "Compare private fields, customer projections, step history, and side-effect-free forks on the same running Ticket.",
    keywords: ["Run", "Recover", "Read", "Rehearse", "Ticket", "private note"],
    symbols: ["View.make", "Selection.option", "Simulator.fromSnapshot"],
    diagnostics: [],
    steps: [
      {
        ...ticket,
        createRuntime: tickets("overview"),
        title: "Four perspectives on one assigned ticket",
        body: "Assign Mina and add a private note, then switch panels. The trusted client reads the note; the customer `View` exposes only the assignee name; the timeline shows prior commits; and the fork tests `Resolve` without mutating the live instance.",
        focus: ["surface.project", "Selection.option(details", "edited.send(Resolve"],
        prompt: "Resolve the ticket in the Simulator fork while leaving the live ticket assigned.",
        expected: "`Branch` reaches `Resolved` while `Live client` stays `Assigned`.",
        check: (s) =>
          valueOf(s, "Branch")?.startsWith("Resolved #") === true &&
          valueOf(s, "Live client")?.startsWith("Assigned #") === true,
      },
    ],
    proseSections: [
      {
        id: "four-questions",
        heading: "Execution, durability, reads, and simulation",
        blocks: [
          {
            _tag: "Table",
            headers: ["Stage", "Where it runs", "Guarantee"],
            rows: [
              [
                "Execution",
                "Scoped Memory, resident SharedWorker, or Cluster runner",
                "Runs the state machine and its Activities, timers, and child machines.",
              ],
              [
                "Durability",
                "IndexedDB or host SQL database",
                "Commits checkpoints and pending outbox duties in one transaction.",
              ],
              [
                "Reads",
                "Trusted client or authorized remote View",
                "Snapshots expose full state; a `View` returns only its declared projection; the retained timeline records prior commits.",
              ],
              [
                "Simulation",
                "Local Simulator",
                "Evaluates alternate commands from any snapshot without side effects.",
              ],
            ],
          },
          paragraph(
            "On a server, expose public projections through `ViewRpc` with caller and instance authorization. Keep raw snapshots and storage inspection private, since retained timeline entries still contain private notes even after `Assigned` exits.",
          ),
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
    slug: "choose-an-engine",
    title: "Choose an Engine",
    chart: DocumentChart,
    deck: "Pick between Memory, Browser Resident, and Cluster + SQL based on which crash, reload, or handoff scenarios your workflow must survive.",
    summary:
      "Compare survival outcomes across all three engines for the same Publish commit and review idempotent retry contracts.",
    keywords: ["failure", "eviction", "handoff", "idempotency"],
    symbols: ["PrimaryKey", "ProviderFence", "idempotencyKey"],
    diagnostics: ["Conflict", "ReceiptExpired", "GenerationOutcomeUnknown"],
    steps: [
      {
        source: sources.document,
        createRuntime: documents("Memory", true),
        title: "Compare engines against failure modes",
        body: "Click `Publish`, then switch engines and failure modes while holding that commit fixed. Clearing storage applies to browser IndexedDB; shard handoff applies to Cluster.",
        focus: ["[PrimaryKey.symbol]", "emit(IndexRequested"],
        prompt:
          "Select the engine and failure mode that survives a shard handoff with the indexing duty intact.",
        expected:
          "`Engine` is `Cluster`, `Failure` is `Shard handoff`, and `Outbox` shows `IndexRequested owed`.",
        check: shows({ Engine: "Cluster", Failure: "Shard handoff", Outbox: "IndexRequested owed" }),
      },
    ],
    proseSections: [
      {
        id: "loss",
        heading: "Matching engine choice to durability needs",
        blocks: [
          {
            _tag: "Table",
            headers: ["Engine", "Best fit", "Trade-off / limit"],
            rows: [
              [
                "Memory",
                "Tests, simulations, or ephemeral tab/process state.",
                "Closing the `Scope` discards state and local deduplication records.",
              ],
              [
                "Browser resident",
                "Multi-tab browser state and offline drafts that survive reloads.",
                "Browser storage can be denied, evicted, or cleared; do not treat it as a system of record.",
              ],
              [
                "Cluster + SQL",
                "Server workflows that must survive crashes or shard handoffs.",
                "Requires durable SQL storage (single-writer SQLite or shared PostgreSQL for multi-node).",
              ],
            ],
          },
        ],
      },
      {
        id: "retry",
        heading: "Safely retrying Publish after a lost reply",
        blocks: [
          paragraph(
            "On all three engines, retry with the exact same event address, `PrimaryKey`, and encoded payload. While the receipt is retained, Motive returns the original receipt, with the position at which the event was applied; mismatched bytes under the same key return `Conflict`, and expired receipts return `ReceiptExpired` (reconcile against current state before issuing a new key).",
          ),
          paragraph(
            "In the browser, a repeated keyed send is safe only while its receipt survives. Clearing browser storage also removes retained receipts; after `StoreLost`, drop saved cursors and reconcile before sending again. Unkeyed sends or interrupts whose reply was lost report `GenerationOutcomeUnknown`; read the current head before retrying.",
          ),
          paragraph(
            "Command keys protect chart admission, while external sinks must deduplicate delivery `idempotencyKey` values and verify `ProviderFence` epochs in the same transaction so a stale runner cannot overwrite a newer shard leader.",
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
  ...observability,
  ...administration,
]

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

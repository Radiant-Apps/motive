import { explorables } from "../../demos/InspectInstanceExplorables.js"
import { defineLesson } from "../authoring.js"

export const inspectInstance = defineLesson({
  id: "observability/inspect-an-instance",
  examplePrefix: "inspect-an-instance",
  title: "Inspect an Instance",
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "Pick the right read API for your caller, decode `Option.none()` and `ChangesHistoryGap` accurately, and inspect parked instances without waking them.",
  summary:
    "Choose between Views, typed clients, `client.timeline`, `Engine.Driver.changes`, `StatechartInspect`, `StatechartOps`, and `Simulator.fromSnapshot`, then test real absence, retention pruning, `ChangesHistoryGap` recovery, and `InstanceParked` fences on live Motive instances.",
  keywords: [
    "inspection",
    "View",
    "timeline",
    "ChangesHistoryGap",
    "InstanceParked",
    "StatechartInspect",
    "outboxPending",
    "Option",
  ],
  symbols: [
    "View.client",
    "ViewRpc.make",
    "client.read",
    "client.observe",
    "client.timeline",
    "Engine.Driver.changes",
    "StatechartInspect",
    "BrowserInspect",
    "StatechartOps",
    "observeLedger",
    "Simulator.fromSnapshot",
  ],
  diagnostics: [
    "InstanceNotStarted",
    "ChangesHistoryGap",
    "InstanceParked",
    "PositionMismatch",
    "AccessDenied",
    "ViewRefused",
    "InvalidView",
    "ParkIncidentConflict",
    "ReadModelProjectionError",
  ],
  proseSections: [
    {
      id: "choose-a-reader",
      heading: "Pick the narrowest read surface for your caller",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every read API in Motive draws a specific boundary around caller privilege, live activation, and retained history. Start with the narrowest surface that answers your caller's question:",
        },
        {
          _tag: "Table",
          headers: ["Caller and question", "API surface", "What to check in the response"],
          rows: [
            [
              "Customer UI: who owns this ticket?",
              "`View.client` (local) · `ViewRpc.make(surface).client` (RPC) · unary HTTP `/read` and `/send`",
              "Only declared view fields cross the boundary. Transport policies reject with `AccessDenied`. Per-view `authorize` rejects with the View's declared error (`ViewRefused` on the wire) via `Effect.fail(...)`, or `InvalidView` when returning `Effect.succeed(false)`.",
            ],
            [
              "Customer UI: did my write commit?",
              "`view.read(name, { after: receipt.position, positioned: true })`",
              "Returned `position.seq` is at or after your write receipt, even if visible fields did not change.",
            ],
            [
              "Internal service: read or watch one typed slice",
              "`client.read(sel)` · `client.observe(sel)`",
              "Outer `Option` is perspective presence; inner `Option` is an empty optional field.",
            ],
            [
              "Internal service: page retained history",
              "`client.timeline({ fromSeq, limit })`",
              "Inclusive `fromSeq` (default `1`), default `limit` `100` (max `1000`), and `{ entries: [] }` before birth; pass `page.next` back as `fromSeq`.",
            ],
            [
              "Internal consumer: resume strictly after `#k`",
              "`engine.changes(chart, id, { after: { seq: k } })`",
              "Starts at `#(k + 1)`; catch `ChangesHistoryGap` to resync from `snapshot`.",
            ],
            [
              "Dashboard or on-call: inspect parked or idle state machines",
              "`StatechartInspect` · `BrowserInspect` · `InspectRpc`",
              "Zero entity wakes; read `headCheckpoint`, `steps`, `outboxPending`, `instancesByStatus`, and `parkJournal`.",
            ],
            [
              "Capacity monitor: who holds permits right now?",
              "`engine.resourceLedger` · `observeLedger` · `client.read(Chart.resource(site).ledger)`",
              "Inspect live grants, waiters, and provider `revision`. Passing a `Chart.resource(site).ledger` handle to `client.read` or `client.observe` routes here automatically because grants change between committed steps.",
            ],
            [
              "Operator: did an earlier repair request finish?",
              "`ops.disposition(target, requestId)` (`StatechartOps`)",
              "Returns `Disposition | undefined` without re-triggering; read `.outcome` for `Queued`, `ReplayCommitted`, `Interrupted`, `StillParked`, or `Superseded`.",
            ],
            [
              "Debugging: what happens if I resolve now?",
              "`Simulator.fromSnapshot(Chart, snapshot)`",
              "Runs transitions on an isolated copy; the live state machine stays untouched.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'One subtle trap with `View`: `view.observe(name)` deduplicates unchanged encoded values. If `Ticket 42` is `Assigned` to `"Mina"` at `#2` and someone sends `AddNote` at `#3`, a customer watching `view.observe("owner")` receives no new frame because `"Mina"` did not change. Do not wait on a `View` stream to confirm a write that only mutates private fields. Pass `{ after: receipt.position, positioned: true }` to `view.read` instead:',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "inspect-read-after-write.ts",
          code: `import {
  Query,
  Rules,
  State,
  Statechart,
  States,
  View,
} from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", {
  subject: Schema.String,
}) {
  static states = States.make(() => [Unassigned, Assigned])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({
      assignee: event.assignee,
      note: Option.none(),
    })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddNote).update(Assigned, ({ event }) => ({
      note: Option.some(event.text),
    })),
  ])
}

const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, AddNote],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [
    new Ticket({ subject: input.subject ?? "Missing receipt" }),
  ],
})

const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)

const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

export const addNoteAndConfirm = Effect.gen(function* () {
  const view = yield* View.client(surface.withSend(AddNote), "42")
  const receipt = yield* view.send.AddNote({ text: "Call after lunch" })
  return yield* view.read("owner", {
    after: receipt.position,
    positioned: true,
  })
})`,
        },
      ],
    },
    {
      id: "absence-retention-and-gaps",
      heading: "Option.none(), retention pruning, and ChangesHistoryGap",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Three questions trip up almost everyone the first time they wire up Motive reads in production: what `Option.none()` actually proves, how retention differs between Memory and persistent storage, and how to recover when a cursor falls behind.",
        },
        {
          _tag: "Paragraph",
          text: "**`Option.none()` means the perspective is absent from that snapshot, nothing more.** When you call `Selection.option(selection, snapshot)`, `client.read(selection)`, or `view.read(name)`, Motive checks whether the selection's anchor state and structural guard hold in that snapshot. It returns `Option.none()` whenever they do not.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "It does **not** mean the instance is unborn. Reading `client.snapshot`, `client.read`, or `view.read` before `client.start()` fails in the Effect error channel with `InstanceNotStarted`.",
            },
            {
              detail:
                'It does **not** guarantee the instance is still running. Once `Ticket 42` enters `Resolved` (`_tag: "Done"`), `client.read(note)` and `client.read(owner)` still succeed with `Option.none()`, because `Assigned` is absent from the terminal snapshot. On that exact same terminal snapshot, `client.read(closedBy)` (`TicketChart.at(Resolved).select()`) returns `Option.some(...)`.',
            },
            {
              detail:
                'Never flatten `Option<Option<A>>`. When `Ticket 42` is `Assigned` to `"Mina"` with no note yet, `client.read(note)` returns `Option.some(Option.none())`: outer `Some` proves `Assigned` is active, inner `None` tells you the optional `note` field is empty.',
            },
          ],
        },
        {
          _tag: "Explorable",
          ...explorables["live-readers"],
          outcome:
            "Before `start()`, `client.snapshot` fails with `InstanceNotStarted` while `client.timeline()` returns `{ entries: [] }`. With `timelineRetention: 1` in Memory, `Assign` (#2) returns `Handled` with its commit position and prunes `#1`, the subsequent `client.read(note)` returns `Option.some(Option.none())`, and `after: { seq: 1 }` still replays `#2`. `AddNote` (#3) prunes `#2` and triggers `ChangesHistoryGap (expected 2, observed 3)`, recovered via `snapshot` plus `{ after: { seq: 3 } }`. `Resolve` (#4) leaves `client.read(note)` at `Option.none()` on a terminal `Done` snapshot while `client.read(closedBy)` returns `Option.some`.",
        },
        {
          _tag: "Paragraph",
          text: "**Memory retention vs. Cluster SQL and browser storage.** In Memory, `StatechartEngine.layerMemoryWith({ timelineRetention: 1 })` keeps only the latest committed step, and live subscribers buffer up to 128 frames before overflowing with `ChangesHistoryGap`. Because Memory only requires the immediate next step after your cursor to stay retained, watch how exact step numbers behave under `timelineRetention: 1`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            { detail: "`client.start()` commits `#1` (`Unassigned`). Retained timeline: `[#1]`." },
            {
              detail:
                '`client.send.Assign({ assignee: "Mina" })` commits `#2` (`Assigned`). Step `#1` is pruned immediately on `Assign`, leaving `[#2]`. In Memory, calling `engine.changes("Ticket", "42", { after: { seq: 1 } })` still succeeds and delivers `#2`, because the earliest retained step (`#2`) is the immediate successor of cursor `#1`, so nothing was skipped.',
            },
            {
              detail:
                '`client.send.AddNote({ text: "Call after lunch" })` commits `#3` (`Assigned` with note). Step `#2` is pruned on `AddNote`, leaving `[#3]`. Now calling `engine.changes("Ticket", "42", { after: { seq: 1 } })` fails with `ChangesHistoryGap { expected: 2, observed: 3 }`, because step `#2` is gone.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: '**Cluster SQL and browser storage require the cursor row itself.** On SQL, `StatechartStorage.layerWith` defaults `stepRetention` to `100` (or `"all"` to keep everything), while still protecting steps inside the 10-minute `redeliveryWindowMs` and every step since the oldest live Activity armed. Unlike Memory, both Cluster SQL and IndexedDB verify that the cursor row at `after.seq` is still present: with only `#2` retained, resuming after `#1` fails with `ChangesHistoryGap { expected: 1, observed: 2 }`.',
        },
        {
          _tag: "Paragraph",
          text: "When no step rows are retained, no cursor row exists for `{ after: { seq: head.seq } }` either. In that case, the recovery helper below would emit the fresh snapshot and immediately hit `ChangesHistoryGap` again on resubscription. Reconnect with `engine.changes(chartName, instanceId)` without `after` instead.",
        },
        {
          _tag: "Paragraph",
          text: "**How to recover from `ChangesHistoryGap` (when step rows are retained)**: do not retry the stale cursor. Catch `ChangesHistoryGap`, fetch a fresh `engine.snapshot` to rebuild local state at the current head, emit or apply that snapshot, and then resubscribe strictly after `head.seq`:",
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "inspect-resume-gap.ts",
          code: `import { Engine } from "@radiantops/motive/driver"
import { Effect, Stream } from "effect"

export const followFrom = (
  chartName: string,
  instanceId: string,
  afterSeq: number,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const from = (seq: number) =>
        engine.changes(chartName, instanceId, { after: { seq } })
      return from(afterSeq).pipe(
        Stream.catchTag("ChangesHistoryGap", () =>
          Stream.unwrap(
            Effect.gen(function* () {
              const head = yield* engine.snapshot(chartName, instanceId)
              const current = {
                cursor: { seq: head.seq },
                snapshot: head,
              }
              return Stream.concat(
                Stream.succeed(current),
                from(head.seq),
              )
            }),
          ),
        ),
      )
    }),
  )`,
        },
      ],
    },
    {
      id: "parked-and-cold-inspection",
      heading: "Reading a parked instance without waking it",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an unhandled defect or step failure parks a root state machine, Motive puts an operational fence around it. Ordinary client, View, and resource ledger reads, along with fresh `client.send.*` commands, all fail with `InstanceParked({ chartName, instanceId, incidentId })`. Retrying a command with a matching retained idempotency key still returns `Handled` while parked, because both the in-memory and Cluster engines check retained receipts before enforcing the park fence.",
        },
        {
          _tag: "Paragraph",
          text: "That fence stops new traffic from piling onto a broken instance without blinding you. Three safe read paths stay open:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "**Cold storage via `StatechartInspect` (SQL), `BrowserInspect` (IndexedDB), or `InspectRpc`**: Query committed tables directly behind a read-only role with zero chart registrations and zero entity wakes across `instancesByStatus`, `headCheckpoint`, `parkJournal`, `steps` (accepting an inclusive `fromSeq..toSeq` window), `members`, and `outboxPending` (covering `pending`, `delivering`, and `exhausted` rows together so failed deliveries stay visible). See [Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance) for cursor mechanics, `Option` vs. `undefined` head return shapes, and diagram artifact matching.",
            },
            {
              detail:
                "**Live timeline via `client.timeline({ fromSeq, limit })`**: Unlike `client.snapshot`, `client.timeline` stays readable on a parked instance. Its error channel (`TimelineError`) intentionally excludes `InstanceParked`.",
            },
            {
              detail:
                "**Operator inspection via `StatechartOps` (or `OpsRpc`)**: Call `ops.listParked(chartName)` and `ops.incident(target, incidentId)` to read sanitized `Engine.Incident` records (with failed `duties` and stripped `Engine.Evidence`), and call `ops.disposition(target, requestId)` to read the `Disposition | undefined` record (with status `Queued`, `ReplayCommitted`, `Interrupted`, `StillParked`, or `Superseded` in `.outcome`). Any repair mutation requires the exact `expectedIncidentId`; stale IDs, invalid duty selections, or conflicting repair state fail cleanly with `ParkIncidentConflict`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "inspect-cold-parked.ts",
          code: `import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"

export const inspectParkedTicket = (instanceId: string) =>
  Effect.gen(function* () {
    const inspect = yield* StatechartInspect
    const target = { chartName: "Ticket", instanceId }
    const head = yield* inspect.headCheckpoint(target)
    const journal = yield* inspect.parkJournal({ ...target, limit: 10 })
    const recentSteps = yield* inspect.steps({
      ...target,
      fromSeq: 1,
      toSeq: 20,
      limit: 20,
    })
    // Includes pending, delivering, and exhausted rows in
    // (seq, actionIndex) order.
    const duties = yield* inspect.outboxPending({ ...target, limit: 50 })
    const exhausted = duties.filter((row) => row.status === "exhausted")
    return { head, journal, recentSteps, duties, exhausted }
  })`,
        },
        {
          _tag: "Paragraph",
          text: "To trace committed steps back to `ExternalAdmission` and `CommittedIntent`, see [Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing). To redrive or interrupt a parked instance safely, see [Incidents & Parking](/docs/operations/incidents-and-parking).",
        },
        {
          _tag: "Explorable",
          ...explorables["parked-fence"],
          outcome:
            "Parking `Dispatch 42` fences `client.snapshot` and `view.read` with `InstanceParked`, while `client.timeline({ fromSeq: 1, limit: 10 })` remains readable and `StatechartOps` exposes the active incident ID and sanitized cause evidence. A stale `expectedIncidentId` fails with `ParkIncidentConflict`; matching the current ID commits `Interrupted` and records a readable `Disposition`.",
        },
      ],
    },
    {
      id: "empty-results-and-errors",
      heading: "Decode every empty result and read error",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Every empty result and typed error in Motive carries a specific contract. Never collapse `Option.none()`, an empty page, and `InstanceNotStarted` into one generic "not found" state.',
        },
        {
          _tag: "Table",
          headers: ["Result or error", "Exact meaning", "How to respond"],
          rows: [
            [
              "`InstanceNotStarted`",
              "No birth commit exists for that `(chartName, instanceId)` on `snapshot`, `read`, `observe`, `changes`, or `View`.",
              "Call `client.start(...)` explicitly, or render a missing-instance state.",
            ],
            [
              "`Option.none()`",
              "The snapshot was read, and the selection's anchor state or guard is absent from that snapshot (whether the state machine is running or terminal).",
              "Render the absent branch; do not assume the state machine is still running or unborn.",
            ],
            [
              "`Option.some(Option.none())`",
              "The anchor state is active in the snapshot, and an inner `Schema.Option` field or `Query.option(...)` read is empty.",
              "Render the active state with an empty-field placeholder.",
            ],
            [
              "`{ entries: [] }` from `client.timeline({ fromSeq, limit })`",
              "Either the instance has never started, or no retained steps exist at or after `fromSeq`.",
              "Check `client.snapshot` or cold `headCheckpoint` to tell unborn apart from pruned history or a `fromSeq` past head.",
            ],
            [
              "`ChangesHistoryGap`",
              "`engine.changes` cursor fell behind retained steps (`expected` vs. `observed`), asked past head, hit a pruned or unretained cursor row on Cluster/browser storage, or a slow live listener overflowed Memory's 128-frame queue.",
              "Fetch a fresh `engine.snapshot`, rebuild local state, and resubscribe with `{ after: { seq: head.seq } }` (or without `after` when no step rows are retained).",
            ],
            [
              "`PositionMismatch`",
              "`view.read` or `view.observe` was given a wrong target or an unreachable `after` floor on a terminal state machine, or unary `view.read` timed out waiting for that floor (`view.observe` continues waiting instead of timing out).",
              "Confirm you passed a receipt from the same `(chart, instance)`, check whether the instance already ended, or switch from unary `view.read` to `view.observe`.",
            ],
            [
              "`InstanceParked`",
              "An unresolved incident fences ordinary client, View, and resource ledger reads and fresh writes (matching retained keyed receipts still return `Handled`); carries `incidentId`.",
              "Inspect without waking via `StatechartInspect` / `BrowserInspect` / `InspectRpc`, read `client.timeline`, or triage through `StatechartOps`.",
            ],
            [
              "`ParkIncidentConflict`",
              "`redriveParked` or `interruptParked` passed a stale `expectedIncidentId`, reused a `requestId` with different parameters, supplied an invalid duty selection (such as passing a `dutyId` to `interruptParked` or targeting a non-failed duty), or hit conflicting repair state (such as another resolution already in flight).",
              "Re-read the active incident via `ops.listParked` or `parkJournal`, check `ops.disposition(target, requestId)`, and verify duty selection and repair state before acting again.",
            ],
            [
              "`AccessDenied` · `ViewRefused` · `InvalidView`",
              "`AccessDenied`: transport policy rejected a `ViewRpc`, `InspectRpc`, `OpsRpc`, or unary HTTP call without disclosing existence. Per-view `authorize` has two refusal paths: `Effect.fail(declaredError)` produces `ViewRefused` on the wire (decoded to the View's declared error schema on clients), while returning `Effect.succeed(false)` produces `InvalidView`.",
              "Check caller credentials and transport policy for `AccessDenied`, handle the View's declared error for `ViewRefused`, or update `authorize` to fail with the declared error instead of `Effect.succeed(false)` for `InvalidView`.",
            ],
            [
              "`ReadModelProjectionError` · `matchesChart: false`",
              "In `@radiantops/motive-ui`, `ReadModel` APIs (`decodeStatechart`, `inspectSteps`, `projectSelectedMacrostep`, `projectInspection`) fail with `ReadModelProjectionError` when documents or records are malformed, step windows are invalid, or chart identities disagree. When rules were reordered or states drifted between revisions of the same chart name, `projectSelectedMacrostep` and `projectInspection` can succeed with `matchesChart: false` (leaving unresolved transitions empty), while `projectStepCandidates` (and `projectInspection` when an exact predecessor exposes renumbered exits) returns `ChartMismatch`.",
              "Check both the error channel and `matchesChart` (plus `ChartMismatch` on candidate projection); keep the last valid render visible and reload head, step rows, and the matching diagram artifact together.",
            ],
          ],
        },
      ],
    },
  ],
})

import { valueOf } from "../runtime.js"
import { CaptureChart } from "./charts/capture.js"
import { FulfillmentChart } from "./charts/fulfillment.js"
import { NotificationChart } from "./charts/notification.js"
import { TicketChart } from "./charts/ticket.js"
import { causes, notifications } from "./causes.js"
import { checkpoint, inspectAll } from "./durable.js"
import { chooseRead, inspectTicket, questions } from "./inspection.js"
import { fulfillment } from "./operations.js"
import { page, paragraph, shows, snippet } from "./page.js"
import { sources } from "./sources.js"

const section = "observability"
const ticket = sources.ticket + "\n" + sources.archive
export const observability = [
  page({
    section,
    slug: "overview",
    title: "Observability",
    chart: NotificationChart,
    deck: "Tell one committed decision apart from multiple at-least-once outbox delivery attempts and external telemetry.",
    summary:
      "Follow a single Notify commit across its planned emit, pending outbox duty, and two sample delivery logs.",
    keywords: ["evidence", "delivery", "duplicate", "telemetry"],
    symbols: ["Engine.Provenance", "StatechartInspect", "Engine.StatechartOps"],
    diagnostics: [],
    steps: [
      {
        title: "Count committed decisions and delivery attempts separately",
        body: "`Notify` commits once, yet two delivery attempts appear while the outbox duty is still unconfirmed. Compare the decision plan, pending outbox row, and logs: only the mail receiver's idempotency record can confirm how many messages it accepted.",
        source: sources.notification,
        createRuntime: notifications,
        focus: ["on(Notify", "step.plan.findIndex"],
        prompt: "Locate the outbox duty that requested the email.",
        expected: "`Lens` is `Outbox duty`, `seq` is `2`, and `actionIndex` is `0`.",
        check: shows({ Lens: "Outbox duty", seq: "2", actionIndex: "0" }),
      },
    ],
    proseSections: [
      {
        id: "two-attempts",
        heading: "One committed decision, multiple delivery attempts",
        blocks: [
          paragraph(
            "The client sees `Requested`, the timeline records the admission and decision, and read-only inspection shows the pending duty at `(chartName, instanceId, seq, actionIndex)`. A delivery can succeed just before its acknowledgement drops, causing a retry.",
          ),
          paragraph(
            "OpenTelemetry spans show timing for sampled attempts, not authoritative delivery counts. Check the receiver's record for the `idempotencyKey` before assuming a message was sent twice.",
          ),
          paragraph(
            "Inspection authority stays read-only: querying pending duties never grants permission to wake instances or redrive failed work.",
          ),
        ],
      },
    ],
  }),
  page({
    section,
    slug: "committed-inspection-and-provenance",
    title: "Committed Inspection & Provenance",
    chart: FulfillmentChart,
    deck: "Query SQL and IndexedDB checkpoints without waking instances, page multi-action commits with composite cursors, and pair rows with the right diagram build.",
    summary:
      "Read a persisted checkpoint, page multiple outbox duties from one commit, and guard UI projection against concurrent writes and mismatched builds.",
    keywords: ["SQL", "IndexedDB", "artifact", "cursor", "history"],
    symbols: [
      "StatechartInspect.layerWith",
      "BrowserInspect",
      "InspectRpc.group",
      "ReadModel.exportStatechart",
      "ReadModel.projectStatechart",
    ],
    diagnostics: ["ReadModelProjectionError", "StorageError"],
    steps: [
      {
        title: "Read persisted checkpoints without waking the instance",
        mode: "host",
        source: checkpoint,
        createRuntime: fulfillment("head"),
        body: "Query a missing ID, then order 42 in SQL and IndexedDB. Both stores inspect the persisted head directly with `Wakes: 0`.",
        focus: ["StatechartInspect.layerWith", "inspect.headCheckpoint"],
        prompt: "Read the IndexedDB head for order 42 without starting an instance.",
        expected: "`Read` is `Some(InspectHead #1)` with `Wakes: 0`.",
        check: shows({ Read: "Some(InspectHead #1)", Wakes: "0" }),
      },
      {
        title: "Composite cursor paging within a single commit",
        mode: "host",
        source: inspectAll,
        createRuntime: fulfillment("rows"),
        body: "`Processing` schedules both `Pick` (index 0) and `Label` (index 1) in commit `#1`. Page one row at a time with the `(seq, actionIndex)` cursor so `Label` is not skipped.",
        focus: ["inspect.outboxPending", "after: [last.seq", "inspect.parkJournal"],
        prompt: "Page past `Pick` to inspect `Label` at action index 1.",
        expected: "`Projection` is `outboxPending` and `Page` shows `Label [1]`.",
        check: shows({ Projection: "outboxPending", Page: "Label [1]" }),
      },
      {
        title: "Keep diagram build, head, and step consistent",
        chart: TicketChart,
        source: ticket,
        createRuntime: inspectTicket(false),
        body: "Hold step `#2` while Tab B adds a note (`#3`), then load a different chart build also named `Ticket`. Refresh to assemble a matching head, step, and exported diagram artifact at `#3`.",
        focus: [
          "ReadModel.projectStatechart",
          "ReadModel.exportStatechart(chart)",
          "ReadModel.projectInspection",
        ],
        prompt: "Refresh to assemble a coherent view at step `#3`.",
        expected: "`Render` shows `Show #3` with matching head, step, and build.",
        check: shows({ Render: "Show #3" }),
      },
    ],
    proseSections: [
      {
        id: "cold-read",
        heading: "Read-only storage inspection",
        blocks: [
          paragraph(
            "`StatechartInspect.layerWith({ prefix })` reads SQL tables directly without running DDL, registering charts, or waking cluster entities (`headCheckpoint` returns `Head | undefined`). `BrowserInspect` opens read-only IndexedDB transactions returning `Option<InspectHead>`.",
          ),
          snippet(
            "browser-head",
            `import { BrowserInspect } from "@radiantops/motive-browser"
import { Effect } from "effect"

export const head = Effect.gen(function* () {
  const reader = yield* BrowserInspect
  return yield* reader.headCheckpoint({ chartName: "Fulfillment", instanceId: "42" })
})`,
          ),
        ],
      },
      {
        id: "projections",
        heading: "The six InspectRpc storage projections",
        blocks: [
          paragraph(
            "`InspectRpc.group` exposes six read-only storage projections behind authorization. Treat all rows as internal operator data, as retained steps can contain private fields.",
          ),
          {
            _tag: "Table",
            headers: ["Read", "Data returned", "Cursor / scope"],
            rows: [
              ["`headCheckpoint`", "Current committed head", "Single target"],
              ["`members`", "Keyed family member rows", "Single target"],
              ["`steps`", "Retained decision history", "Inclusive `fromSeq` and `toSeq`"],
              [
                "`outboxPending`",
                "Pending, delivering, or exhausted outbox rows",
                "Exclusive `after: (seq, actionIndex)`",
              ],
              [
                "`instancesByStatus`",
                "Fleet listing by chart and status",
                "Exclusive `after: (updatedAt, instanceId)`",
              ],
              [
                "`parkJournal`",
                "Recorded operational incidents",
                "Exclusive `after: (occurredAt, incidentId)`",
              ],
            ],
          },
          paragraph(
            "Reconstruct retained history from `headCheckpoint`, `members`, and `steps` via the read model (pruned predecessors limit diffs, and concurrent reads can span a commit).",
          ),
        ],
      },
      {
        id: "geometry",
        heading: "Matching rows to exported diagram artifacts",
        blocks: [
          paragraph(
            "Archive `ReadModel.exportStatechart(chart)` per release build because a chart name can persist across topology changes. Validate untrusted artifacts with `ReadModel.decodeStatechart`, project known ones with `ReadModel.projectStatechart`, and keep the last valid render visible if `projectInspection` returns `ReadModelProjectionError`.",
          ),
        ],
      },
    ],
  }),
  page({
    section,
    slug: "inspect-an-instance",
    title: "Inspect an Instance",
    chart: TicketChart,
    deck: "Match each caller and operational question to the narrowest read API, from customer Views to privileged storage inspection and StatechartOps.",
    summary: "Compare seven read scenarios on Ticket 42 and map each absence or error code to its cause.",
    keywords: ["permissions", "inspection", "absence", "ledger"],
    symbols: [
      "View.client",
      "client.timeline",
      "Engine.Driver.changes",
      "observeLedger",
      "Simulator.fromSnapshot",
    ],
    diagnostics: [
      "InstanceNotStarted",
      "ChangesHistoryGap",
      "ReadModelProjectionError",
      "AccessDenied",
      "InstanceParked",
    ],
    steps: [
      {
        title: "Match the question to the reader",
        source: sources.ticket,
        createRuntime: chooseRead,
        body: "Select each operational question to see which reader to expose and what field to verify in its response.",
        focus: ["View.client", "after: receipt.position", "client.timeline"],
        prompt:
          "Select the question that checks whether a repair request finished without issuing another one.",
        expected: "`Read` selects `StatechartOps.disposition`.",
        check: shows({ Read: "StatechartOps.disposition" }),
      },
    ],
    proseSections: [
      {
        id: "authority",
        heading: "Choosing a reader by caller privilege",
        blocks: [
          {
            _tag: "Table",
            headers: ["Question", "Reader", "Check"],
            rows: questions.map((row) => [...row]),
          },
          paragraph(
            "Give customers a `View` over `ViewRpc` or `/http` (using `after: receipt.position, positioned: true` to confirm writes). Give trusted services `client.snapshot` or `client.timeline`. Use `Engine.Driver.changes` for exclusive cursor streams, `InspectRpc` for fleet/storage reads, `resourceLedger`/`observeLedger` for live permit grants, `StatechartOps.disposition` for park repairs, and `Simulator.fromSnapshot` for hypothetical runs.",
          ),
        ],
      },
      {
        id: "absence",
        heading: "Interpreting empty results and read errors",
        blocks: [
          {
            _tag: "Table",
            headers: ["Result or error", "Meaning"],
            rows: [
              ["`InstanceNotStarted`", "No instance has been started for that ID."],
              ["`Option.none()`", "The selection's anchor state or guard is currently inactive."],
              ["Empty page", "No retained steps match the requested range."],
              ["`ChangesHistoryGap`", "Retained stream history was pruned; re-read snapshot and resume."],
              ["`ReadModelProjectionError`", "Snapshot, step, and exported diagram build do not align."],
              ["`AccessDenied`", "Authorization policy rejected the read without leaking existence."],
              ["`InstanceParked`", "An unresolved operational incident fences ordinary client access."],
            ],
          },
        ],
      },
    ],
  }),
  page({
    section,
    slug: "provenance-causation-and-tracing",
    title: "Provenance, Causation & Tracing",
    chart: CaptureChart,
    deck: "Link every timer firing and follow-up step back to its originating commit via ExternalAdmission and CommittedIntent, even when wall clocks drift or tracing drops.",
    summary:
      "Offset log clocks on a Reserve admission, follow the Hold timer back to action 0 of step 2, and separate process-local correlation from durable provenance.",
    keywords: ["correlation", "timer", "OpenTelemetry", "redaction", "WeakMap"],
    symbols: [
      "Engine.Provenance",
      "Provenance.CurrentCorrelation",
      "Provenance.withCorrelation",
      "Provenance.annotateCorrelation",
      "Provenance.correlationOf",
      "Engine.Evidence",
    ],
    diagnostics: [],
    steps: [
      {
        title: "ExternalAdmission survives clock skew",
        source: sources.capture,
        createRuntime: causes("admission"),
        body: 'Shift the log clock by 15 seconds and inspect the `Reserve` admission. Durable provenance records `["Capture","42",2]` directly instead of relying on log timestamps.',
        focus: ["ExternalAdmission", "client.send.Reserve", "rows[1]"],
        prompt: "Offset the log clock and inspect the durable admission coordinate.",
        expected: '`Log clock` is `09:00:15` and `Coordinate` remains `["Capture","42",2]`.',
        check: (s) =>
          valueOf(s, "Log clock") === "09:00:15" && valueOf(s, "Coordinate") === '["Capture","42",2]',
      },
      {
        title: "Trace Hold.Done back to its arming action",
        source: sources.capture,
        createRuntime: causes("intent"),
        body: "Advance the virtual clock so `Hold` fires at `#3`. Its `CommittedIntent` points back to `Capture/42 #2 · actionIndex 0`, the exact `Start` action that armed the timer.",
        focus: ["owner, seq, actionIndex", "arm(Hold)", "rows[2]"],
        prompt: "Trace the timer firing back to the committing action in step 2.",
        expected: "`Cause` is `CommittedIntent` at `Capture/42 #2 · actionIndex 0`.",
        check: shows({ Cause: "CommittedIntent", Coordinate: "Capture/42 #2 · actionIndex 0" }),
      },
      {
        title: "Drop ambient correlation and check evidence redaction",
        source: sources.capture,
        createRuntime: causes("context"),
        body: "Drop the process-local correlation envelope and sampled OpenTelemetry span, then inspect `Engine.Evidence`: durable `ExternalAdmission` remains intact while the synthetic token is excluded.",
        focus: [
          "Provenance.annotateCorrelation",
          "Provenance.withCorrelation",
          "Provenance.correlationOf(firing)",
          "evidence(Cause.die",
        ],
        prompt: "Drop ambient correlation and span sampling, and check token exclusion.",
        expected:
          "`Correlation` is `None`, `Span sample` is `Dropped`, `Token` is `Excluded`, and `Cause` stays `ExternalAdmission`.",
        check: shows({
          Correlation: "None",
          "Span sample": "Dropped",
          Token: "Excluded",
          Cause: "ExternalAdmission",
        }),
      },
    ],
    proseSections: [
      {
        id: "cause",
        heading: "Durable causation vs. process-local correlation",
        blocks: [
          paragraph(
            "`ExternalAdmission` carries an opaque `admissionId`, and `CommittedIntent` records `(owner, seq, actionIndex)` across parent and child instances so causal links do not depend on wall-clock ordering.",
          ),
          paragraph(
            "`Provenance.withCorrelation` sets a process-local ambient JSON envelope and `annotateCorrelation` shallow-merges keys inside that scope (newer keys overwrite earlier ones, replacing nested objects like `route` in full). `CurrentCorrelation` freezes its copy so mutating the caller's object cannot corrupt it.",
          ),
          paragraph(
            "`Provenance.correlationOf` looks up the exact provenance object in a `WeakMap` and is never serialized into durable storage. Put any metadata required after recovery in an explicit schema field.",
          ),
        ],
      },
      {
        id: "telemetry",
        heading: "OpenTelemetry spans and Engine.Evidence redaction",
        blocks: [
          paragraph(
            "Every engine emits a `Statechart.activity` span for each run of an Activity. Only the memory engine adds `Statechart.execute` for each step. On Cluster, look for Effect Cluster's own `Statechart/<chart>/Apply` instead. Keep telemetry attributes on a small allowlist and exclude payloads, tokens, and sensitive correlation fields.",
          ),
          paragraph(
            "`Engine.Evidence` keeps ordered `Fail`, `Die`, and `Interrupt` reason tags and indices while stripping raw exception messages and stack traces. Never place secrets into chart events or state fields.",
          ),
        ],
      },
    ],
  }),
  page({
    section,
    slug: "explorer",
    title: "Explorer",
    chart: TicketChart,
    companionScenario: "ticket",
    deck: "Pin a historical step in Workbench while live commits continue, fork a simulation from that pin, and return cleanly to the live head.",
    summary: "Separate the live head, pinned inspection cursor, and simulation fork on Ticket 42.",
    keywords: ["Workbench", "ELK", "pin", "history", "diff", "fork"],
    symbols: ["WorkbenchChart", "Scrubber.createForkSession", "Simulator.fromSnapshot"],
    diagnostics: ["ReadModelProjectionError"],
    steps: [
      {
        title: "Track live head, pinned step, and simulation fork separately",
        source:
          ticket +
          `
export const alternate = Effect.gen(function* () {
  const { client } = yield* assignedTicket
  const pinned = yield* client.snapshot
  yield* client.send.AddNote({ text: "Called" })
  const branch = yield* Simulator.fromSnapshot(TicketChart, pinned)
  const resolved = Result.getOrThrow(branch.send(Resolve.make({})))
  return { pinned, hypothetical: resolved.snapshot, live: yield* client.snapshot }
}).pipe(Effect.provide(live), Effect.scoped)
`,
        createRuntime: inspectTicket(true),
        body: "Pin `#2`, let Tab B commit a private note to advance the live ticket to `#3`, then fork from `#2` and resolve the fork while leaving both the pin and the live instance untouched.",
        focus: ["Simulator.fromSnapshot(TicketChart", "branch.send(Resolve", "const pinned ="],
        prompt:
          "Resolve the simulation fork while keeping the live ticket assigned at `#3` and the pin at `#2`.",
        expected: "`Live` is `Assigned #3`, `Selection` is `Pinned #2`, and `Fork` is `Resolved #3`.",
        check: shows({ Live: "Assigned #3", Selection: "Pinned #2", Fork: "Resolved #3" }),
      },
    ],
    proseSections: [
      {
        id: "arrival",
        heading: "Workbench architecture and layout synchronization",
        blocks: [
          paragraph(
            "Open `/workbench?scenario=ticket`. On your first visit, the live ticket is `Assigned` at `#4`. Follow `Assign` at `#2`, `Pause` at `#3`, and `Resume` at `#4` to see how history restores Sam Rivera as the assignee. This ticket accepts `Resolve` with a nonempty `summary` and has no `AddNote` command.",
          ),
          paragraph(
            "Workbench waits for initial recovery before painting the first frame, keeps the previous valid view visible while a new selection loads, and tags ELK layout requests by generation so stale layouts cannot overwrite newer selections.",
          ),
          paragraph(
            "`WorkbenchChart` coordinates five parallel regions: `Selection` (timeline cursor), `Availability` (catch-up/reconnection), `DiagramView` (focus), `DiagramPaint` (model vs. observed paint), and `Inspector` (`State`, `Diff`, or `JSON`, alongside local Lint).",
          ),
        ],
      },
      {
        id: "pin",
        heading: "Pinning history and forking simulations",
        blocks: [
          paragraph(
            "Pin `#2` and choose `Fork Here`. In the fork, select `Resolve`, enter `Fixed` for `summary`, and choose `Send to fork`. The fork reaches `Resolved` while the live ticket stays `Assigned` at `#4`. Close the fork and choose `Live` to follow the head again.",
          ),
          paragraph(
            "`Scrubber.createForkSession` builds an isolated `Simulator` from the selected snapshot when the executable chart for that revision is available (an exported diagram alone cannot run transitions). Fork commands never touch the live instance.",
          ),
        ],
      },
    ],
  }),
]

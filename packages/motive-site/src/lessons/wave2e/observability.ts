import { explorables } from "../../demos/ObservabilityHubExplorables.js"
import { defineLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { CaptureChart } from "./charts/capture.js"
import { FulfillmentChart } from "./fulfillment.js"
import { TicketChart } from "./charts/ticket.js"
import { causes } from "./causes.js"
import { checkpoint, inspectAll } from "./durable.js"
import { inspectTicket } from "./inspection.js"
import { fulfillment } from "./operations.js"
import { page, paragraph, shows, snippet } from "./page.js"
import { sources } from "./sources.js"

const section = "observability"
const ticket = sources.ticket + "\n" + sources.archive
export const inspection = [
  defineLesson({
    id: "observability/overview",
    title: "Observability",
    pageLayout: "hub",
    examplePrefix: "observability-overview",
    beats: [],
    exercises: [],
    deck: "Trace one request across a state machine commit, spawned children, timer firings, outbox duties, delivery attempts, and external acknowledgements without confusing what each record proves.",
    summary:
      "Follow the evidence chain from committed decision to outbox duty, at-least-once delivery attempt, and receiver acknowledgement, separating durable provenance from process-local correlation and OpenTelemetry spans.",
    keywords: [
      "observability",
      "evidence",
      "provenance",
      "outbox",
      "idempotencyKey",
      "OpenTelemetry",
      "correlation",
      "timeline",
    ],
    symbols: [
      "Engine.Provenance",
      "Provenance.withCorrelation",
      "Provenance.correlationOf",
      "client.timeline",
      "StatechartInspect",
      "outboxPending",
      "Engine.Evidence",
      "StatechartOps",
    ],
    diagnostics: ["InstanceParked", "ChangesHistoryGap", "ReadModelProjectionError"],
    proseSections: [
      {
        id: "evidence-chain",
        heading: "Follow one request through four distinct records",
        blocks: [
          paragraph(
            "Suppose an HTTP request sends `Authorize` to `Order/ord-42`. In one atomic commit (`#2`), the state machine enters `Fulfilling`, spawns a `Receipt` child, arms the `SlaTimer`, and emits `WebhookRequested`. Ten seconds later the timer fires, the webhook log shows two HTTP POSTs, and someone asks what actually happened.",
          ),
          paragraph(
            "No single record answers that question on its own. Follow the request through four stages. Each record answers a different question.",
          ),
          {
            _tag: "Explorable",
            ...explorables["evidence-chain"],
            outcome:
              'One `Authorize` commit on `Order/ord-42` records `ExternalAdmission` at `#2`, links the spawned `Receipt` child birth and `SlaTimer` firing via `CommittedIntent` back to `Order/ord-42 #2`, and plans one `WebhookRequested` outbox duty with a stable `idempotencyKey`. When Attempt 1 loses its acknowledgement after the receiver commits, Attempt 2 arrives as `redelivery: "reclaimed"` with the identical `idempotencyKey`, and the receiver\'s idempotency ledger proves 1 webhook accepted and 1 duplicate suppressed while process-local `Provenance.correlationOf` drops cleanly across serialization.',
          },
          {
            _tag: "Table",
            headers: ["Stage", "Where you read it", "What it proves", "What it does not prove"],
            rows: [
              [
                "**1. Decision & timeline**",
                "`client.snapshot`, `client.timeline`, `headCheckpoint` and `steps` on `StatechartInspect`",
                "The committed state at `seq`. The timeline adds the recorded trigger, microstep `trace` when retained, and causal `provenance` (`ExternalAdmission` or `CommittedIntent`).",
                "That any outbound webhook, email, or cleanup handler ran, succeeded, or ran only once.",
              ],
              [
                "**2. Committed duty (outbox)**",
                "`outboxPending` on `StatechartInspect` or `BrowserInspect`, or via `InspectRpc`",
                "Every outbound `Emit`, `Send`, `Birth`, or Resource duty still owed at `(chartName, instanceId, seq, actionIndex)`, including `pending`, `delivering`, and `exhausted` rows.",
                "Whether the external receiver already processed a payload right before a network drop or runner crash prevented acknowledgement.",
              ],
              [
                "**3. Delivery attempt & telemetry**",
                "`emits` handler arguments, `Provenance.correlationOf`, OpenTelemetry spans",
                "Timing, caller correlation inside this process, attempt mode (`fresh`, `reclaimed`, `redriven`), `origin`, `stamp`, and the stable `idempotencyKey` passed to the sink.",
                "Authoritative side-effect count. Spans can be dropped by sampling, and two attempts can correspond to one accepted webhook.",
              ],
              [
                "**4. Receiver acknowledgement**",
                "Receiver’s idempotency table keyed by `idempotencyKey` alone",
                "How many external effects actually committed at the downstream system.",
                "The internal state machine topology or earlier microsteps. Join back via `idempotencyKey` or a business ID carried in the event.",
              ],
            ],
          },
          paragraph(
            "Start with the snapshot when you only need current domain state. `Order/ord-42` is `Fulfilling` at `#2` (or `Escalated` at `#3`). Remember that even a terminal snapshot (`Done`, `Error`, or `Interrupted`) records the state machine's own result. It does not certify that outbound emits or Resource settlement have finished.",
          ),
          paragraph(
            "Move to the timeline when you need to know *why* a step happened. A refused command never advances `seq` or adds a row for the event. If you send a valid command to an unborn inputless state machine, you’ll still see the implicit `Start` at `#1` even if the command is refused. A malformed first event fails admission before birth and leaves the timeline empty.",
          ),
          paragraph(
            "Each committed step records `provenance`. Here’s how to read the order’s timeline alongside the child’s.",
          ),
          {
            _tag: "List",
            items: [
              {
                lead: "",
                detail:
                  '`Order/ord-42 #2` carries `{ _tag: "ExternalAdmission", admissionId }` because an external caller sent `Authorize`.',
              },
              {
                lead: "",
                detail:
                  'The spawned child\'s `#1` birth row (`Receipt/<childId> #1`) carries `{ _tag: "CommittedIntent", owner: { chartName: "Order", instanceId: "ord-42" }, seq: 2, actionIndex }`.',
              },
              {
                lead: "",
                detail:
                  "When `SlaTimer` fires at `Order/ord-42 #3`, its row also carries `CommittedIntent` pointing back to `Order/ord-42 #2` and the exact `actionIndex` that armed the timer.",
              },
            ],
          },
          paragraph(
            "That `(owner, seq, actionIndex)` tuple gives you an exact causal graph across parent commits, child births, child messages, and timer firings without relying on synchronized wall clocks.",
          ),
        ],
      },
      {
        id: "outbox-attempts-and-receiver",
        heading: "One committed emit, multiple delivery attempts",
        blocks: [
          paragraph(
            "When `Order/ord-42` on a durable engine commits `#2`, the checkpoint, the timeline step, and the outbound `Emit` duty for `WebhookRequested` commit atomically inside the same transaction. The webhook handler itself executes *after* commit.",
          ),
          paragraph(
            'If the webhook receiver accepts Attempt 1 (`redelivery: "fresh"`) and the HTTP response drops before the runner marks the duty delivered, the engine still sees an unconfirmed outbox duty at `(Order, ord-42, seq: 2, actionIndex: 0)`. On retry, the handler runs again with `redelivery: "reclaimed"` (or `"redriven"` if an operator explicitly redrives the row via `ops.redriveOutbox` on `StatechartOps`).',
          ),
          paragraph(
            "Across every attempt of that one committed emit, Motive hands the `emits` binding the same committed coordinates.",
          ),
          {
            _tag: "List",
            items: [
              {
                lead: "",
                detail: "`stamp` carries `{ seq, actionIndex }` matching the decision plan and outbox row.",
              },
              {
                lead: "",
                detail:
                  '`origin` records the action’s source (`ancestry`, `microstep`, `phase`, and `statePath`, or `phase: "activity"` with `address`, `subject`, and `ordinal`).',
              },
              {
                lead: "",
                detail:
                  "`provenance` points to the emit itself in memory via `CommittedIntent`. On Cluster and in the browser, the handler receives the provenance of the step that planned the emit. Use `stamp` to locate its action.",
              },
              {
                lead: "",
                detail:
                  '`idempotencyKey` is a stable opaque digest derived from the committed duty identity. It does not change between `"fresh"`, `"reclaimed"`, and `"redriven"`.',
              },
            ],
          },
          paragraph(
            "Two delivery logs alone cannot tell you how many webhooks the receiver accepted. Check `outboxPending` to see whether the engine still considers the duty open (`pending`, `delivering`, or `exhausted`), then look up `idempotencyKey` at the receiver.",
          ),
          paragraph(
            "Deduplicate by `idempotencyKey` alone. If the provider requires exclusive access, check the `ProviderFence` grant separately in the same transaction as deduplication and the receiver’s write. A restart can advance the epoch while the key stays the same. Including the epoch in the key would let the same webhook through twice.",
          ),
          paragraph(
            "This example isolates the emit and timer, so you can see why it waits separately for the webhook acknowledgement and the terminal snapshot.",
          ),
          snippet(
            "observability-trace-chain",
            `import { Provenance, Rules, State, Statechart, StatechartEngine, States, Timer } from "@radiantops/motive"
import { Deferred, Effect, Layer, Option, Schema } from "effect"

const Authorize = Schema.TaggedStruct("Authorize", { orderId: Schema.String })
const WebhookRequested = Schema.TaggedStruct("WebhookRequested", { orderId: Schema.String })
const RequestContext = Schema.Struct({ requestId: Schema.String, tenant: Schema.String })
const SlaTimer = Timer.relative("SlaTimer")

const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Draft, Fulfilling, Escalated])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Authorize, Fulfilling, ({ event }) => ({ orderId: event.orderId })).emit(
      WebhookRequested,
      ({ event }) => ({ orderId: event.orderId }),
    ),
  ])
}
class Fulfilling extends State.Atomic<Fulfilling>()("Fulfilling", { orderId: Schema.String }) {
  static rules = rules(this, ({ arm, on }) => [arm(SlaTimer), on(SlaTimer.Done, Escalated)])
}
class Escalated extends State.Done<Escalated>()("Escalated") {}

const OrderChart = Statechart.make(Order, { accepts: Authorize })

export const traceOrder = Effect.gen(function* () {
  const delivered = yield* Deferred.make<void>()
  const attempts: Array<{
    readonly redelivery: "fresh" | "reclaimed" | "redriven"
    readonly idempotencyKey: string
    readonly seq: number
    readonly actionIndex: number
    readonly correlation: Option.Option<Provenance.CorrelationEnvelope>
  }> = []

  const live = OrderChart.toLayer(
    {
      timers: { SlaTimer: () => "15 millis" },
      emits: {
        WebhookRequested: ({ stamp, idempotencyKey, redelivery, provenance }) =>
          Effect.gen(function* () {
            attempts.push({
              redelivery,
              idempotencyKey,
              seq: stamp.seq,
              actionIndex: stamp.actionIndex,
              correlation: Provenance.correlationOf(provenance),
            })
            yield* Deferred.succeed(delivered, undefined)
          }),
      },
    },
    { redelivery: { maxAttempts: 2, schedule: () => 0 } },
  ).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

  return yield* Effect.gen(function* () {
    const client = (yield* OrderChart.client)(Statechart.id("ord-42"))
    yield* client.start()
    yield* client.send.Authorize({ orderId: "ord-42" }).pipe(
      Provenance.withCorrelation(RequestContext, { requestId: "req-84f", tenant: "acme" }),
    )
    yield* client.awaitTerminal
    yield* Deferred.await(delivered)
    const timeline = yield* client.timeline({ fromSeq: 1, limit: 10 })
    return {
      // #2 ExternalAdmission -> #3 CommittedIntent (timer firing pointing to #2)
      causes: timeline.entries.map((row) => ({ seq: row.seq, provenance: row.provenance })),
      attempts,
    }
  }).pipe(Effect.provide(live))
}).pipe(Effect.scoped)`,
          ),
        ],
      },
      {
        id: "correlation-and-spans",
        heading: "Keep durable provenance separate from process correlation and spans",
        blocks: [
          paragraph(
            "It is tempting to look up an OpenTelemetry trace ID or a request correlation header in storage and expect it to explain a crash recovery an hour later. Motive keeps these three channels separate.",
          ),
          {
            _tag: "Table",
            headers: ["Channel", "Where it lives", "Survives restart?", "Excludes payloads?"],
            rows: [
              [
                "**Durable provenance**",
                "Step rows and outbox duties on durable engines",
                "Yes, including across shard handoffs.",
                "Yes. Only `admissionId` or `owner`, `seq` and `actionIndex`.",
              ],
              [
                "**Ambient correlation**",
                "A process-local `WeakMap` keyed by the exact `Engine.Provenance` object",
                "No. Even a JSON round trip loses it.",
                "You choose the fields. Motive adds no event payload.",
              ],
              [
                "**OpenTelemetry spans**",
                "The tracer and any configured exporter",
                "Only if collected and retained outside the process.",
                "Motive’s attributes exclude payloads and correlation fields.",
              ],
            ],
          },
          paragraph(
            "Use `Provenance.withCorrelation` to carry a request ID and `Provenance.annotateCorrelation` to add fields. In memory the frozen context follows child births, timers, activities and emits. Guards, queries and transition actions cannot read it.",
          ),
          paragraph(
            "Try the JSON round trip above. `CommittedIntent` still points to the same action, but `Provenance.correlationOf` returns `Option.none()`. Put any ID you need after restart in a typed event or state field.",
          ),
          paragraph(
            "With tracing enabled, look for `Statechart.execute` in memory. On Cluster, look for `Statechart/<chart>/Apply` for commands and `Statechart/<chart>/Due` for scheduled timers. Span IDs never enter durable provenance.",
          ),
          paragraph(
            "Every engine emits a `Statechart.activity` span per Activity attempt when tracing is enabled. Filter by `motive.chart.name`, `motive.instance.id`, `motive.activity.tag` and `motive.activity.attempt`.",
          ),
          paragraph(
            "For failures, `Engine.Evidence` keeps the ordered reason kinds (`Fail`, `Die`, `Interrupt`) and their indices. It strips exception messages and stack traces.",
          ),
        ],
      },
      {
        id: "where-to-go-next",
        heading: "Pick the right deep dive for your question",
        blocks: [
          paragraph(
            "Read-only inspection stays separate from repair and rollout authority. Querying stored checkpoints, timelines, or pending outbox rows never wakes an idle entity, never redrives failed work, and never migrates stored state.",
          ),
          {
            _tag: "Table",
            headers: ["What you need to do", "Go to", "What it covers"],
            rows: [
              [
                "Pick the narrowest read API for a caller, decode `Option.none()` or `ChangesHistoryGap`, and inspect parked instances safely",
                "[Inspect an Instance](/docs/observability/inspect-an-instance)",
                "Caller-privilege matrix (`View.client` vs `OrderChart.client` vs `StatechartInspect` vs `StatechartOps`), retention pruning, cursor recovery, and reading through `InstanceParked`.",
              ],
              [
                "Read live snapshots, follow change streams, confirm read-after-write positions, and page retained timelines from a client",
                "[Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
                "`client.snapshot`, `client.read`, `client.observe`, positioned `view.read` with `after`, `client.timeline` with `fromSeq` and `limit`, and `Engine.Driver.changes`.",
              ],
              [
                "Query SQL or IndexedDB directly without waking entities, page multi-action commits, and match rows to diagram builds",
                "[Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance)",
                "`StatechartInspect` (SQL), `BrowserInspect` (IndexedDB), the six `InspectRpc` projections, `(seq, actionIndex)` cursors, and `ReadModel.exportStatechart` / `projectInspection`.",
              ],
              [
                "Trace timers and child work back to commits, scope ambient correlation, and verify span and `Engine.Evidence` redaction",
                "[Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing)",
                "`ExternalAdmission` vs `CommittedIntent`, `Provenance.withCorrelation` / `annotateCorrelation` / `correlationOf`, span names, and redaction guarantees.",
              ],
              [
                "Scrub committed history visually, compare diffs, and fork a simulation without touching live state",
                "[Explorer](/docs/observability/explorer)",
                "Workbench parallel regions, pinning historical steps while live commits continue, and `Simulator.fromSnapshot` / `Scrubber.createForkSession`.",
              ],
              [
                "Redrive exhausted outbox duties, resolve parked incidents, or purge ended instance trees",
                "[Operations](/docs/operations/overview) and [Incidents & Parking](/docs/operations/incidents-and-parking)",
                "Separating read-only inspection from `OpsRpc` mutation authority, `expectedIncidentId` concurrency guards (`ParkIncidentConflict`), `redriveOutbox`, and `Purge`.",
              ],
              [
                "Inspect release lineage, decode incompatible checkpoints, and migrate live instances without losing timers or obligations",
                "[Versioning & Migrations](/docs/versioning-and-migrations/overview) and [Migrations](/docs/versioning-and-migrations/migrations)",
                "`Migration.Manifest`, `static stableId`, `readsMessagesFrom`, `CheckpointIncompatible`, and upgrades declared with `Migration.make`.",
              ],
            ],
          },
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
]

export const tracing = [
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

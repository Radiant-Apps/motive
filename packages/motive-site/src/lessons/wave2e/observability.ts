import { explorables } from "../../demos/ObservabilityHubExplorables.js"
import { defineLesson } from "../authoring.js"
import { explorer } from "./explorer.js"
import { provenance } from "./provenance.js"
import { paragraph, snippet } from "./page.js"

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
]

export const tracing = [provenance, explorer]

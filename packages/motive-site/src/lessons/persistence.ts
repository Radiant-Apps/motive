import { crashBoundaryPlate, threeRuntimesPlate } from "../demos/persistence-and-recovery/plates.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const storageRetentionCode = `import { Redacted } from "effect"
import { StatechartStorage } from "@radiantops/motive-storage"

export const StorageLive = StatechartStorage.layerPostgres(
  { url: Redacted.make(process.env.DATABASE_URL!) },
  {
    prefix: "payments",
    stepRetention: 100,
    redeliveryWindowMs: 600_000,
    receiptTtlMs: 86_400_000,
  },
)`

const providerFenceCode = `import { Effect } from "effect"
import { ProviderFence } from "@radiantops/motive-storage"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"

const fence = new ProviderFence(providerSql, { prefix: "payments" })

// Initialize once against the external provider database, then pass to the runner.
export const initFence = fence.initialize()
export const ClusterLive = ClusterStatechartEngine.layerSingle({
  runnerStorage: "sql",
  fence,
})

// Inside the external provider mutation, check CurrentGrant in the same SQL transaction.
export const recordCharge = (charge: Effect.Effect<void, ChargeError>) =>
  fence.current(charge)`

const threeRuntimesCode = `import { Effect, Layer } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import { BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { PaymentChart, paymentHandlers } from "./payment.js"

const registration = PaymentChart.toLayer(paymentHandlers)

// 1. In-memory (tests, scripts, tab-local scopes)
export const MemoryLive = registration.pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

// 2. Durable browser SharedWorker over IndexedDB
export const BrowserWorkerLive = BrowserStatechartEngine.layer(registration, {
  beforeReady: Effect.void,
}).pipe(
  Layer.provide(
    IndexedDbStorage.layer({
      database: "payments-app",
      namespace: "main",
      durability: "strict",
      retention: 100,
    }),
  ),
)

// 3. Durable Effect Cluster over SQLite or PostgreSQL 18.4
export const ClusterLive = registration.pipe(
  Layer.provideMerge(ClusterStatechartEngine.layerSingle()),
  Layer.provide(
    StatechartStorage.layerSqlite(
      { filename: "payments.sqlite" },
      { prefix: "payments", stepRetention: 100 },
    ),
  ),
)`

const browserWorkerCode = `import { Effect, Layer } from "effect"
import {
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
} from "@radiantops/motive-browser"
import { PaymentChart, paymentHandlers } from "./payment.js"

// SharedWorker entry point: acquires the Web Lock, recovers, then admits tabs.
const workerLayer = BrowserStatechartEngine.layer(PaymentChart.toLayer(paymentHandlers), {
  beforeReady: Effect.void,
}).pipe(
  Layer.provide(
    IndexedDbStorage.layer({
      database: "payments-app",
      namespace: "main",
      durability: "strict",
    }),
  ),
)

export const serveWorker = (worker: SharedWorkerGlobalScope) =>
  runResident(workerLayer, { worker, locks: worker.navigator.locks })

// Page entry point: shares live commits across tabs without duplicating storage.
export const TabLive = BrowserStatechartClient.layerResident({
  workerUrl: "/payments.worker.js",
  workerName: "payments-app",
})`

const viewRpcCode = `import { Effect, Schema } from "effect"
import { RpcClient } from "effect/rpc"
import { Query, View } from "@radiantops/motive"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import { Approve, Charging, Payment, PaymentChart } from "./payment.js"

const ChargingSchema = Schema.Struct({
  paymentId: Schema.NonEmptyString,
  amount: Schema.NonEmptyString,
})

const chargingQuery = PaymentChart.at(Charging).select(
  Query.gen(function* () {
    return {
      paymentId: (yield* Payment).paymentId,
      amount: (yield* Charging).amount,
    }
  }),
)

export const PaymentSurface = View.make(PaymentChart)
  .withView("charging", chargingQuery, {
    schema: ChargingSchema,
    error: AccessDenied,
    authorize: ({ position }) => checkSessionStillActive(position),
  })
  .withSend(Approve)

export const paymentsRpc = ViewRpc.make(PaymentSurface)

export const PaymentRpcHandlers = paymentsRpc.toLayer({
  authorize: (request, headers) => verifyCaller(request, headers),
})

// Write on one handle, then guarantee another reader sees at least that commit.
export const approveAndRead = Effect.gen(function* () {
  const rpc = yield* RpcClient.make(paymentsRpc.group)
  const writer = paymentsRpc.client(rpc, "pay-42")
  const reader = paymentsRpc.client(rpc, "pay-42")

  const receipt = yield* writer.send.Approve({ paymentId: "pay-42-a1" })
  return yield* reader.read("charging", { after: receipt.position, positioned: true })
})`

const effectUiCode = `import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { PaymentSurface } from "./payment-rpc.js"

export function makePaymentPanel(handle: PaymentViewHandle, session: object) {
  const charging = fromView(PaymentSurface, handle, "charging", { session })

  return ChartUI.view({
    name: "PaymentPanel",
    chart: charging,
    queries: { charging },
    view: (h, send) =>
      h.div.children(
        ChartUI.render(h.queries.charging, {
          initial: () => h.p.children("Loading"),
          failure: () => h.p.children("Unavailable"),
          absent: (waiting) =>
            h.button
              .on("click", send.Approve({ paymentId: "pay-42-a1" }))
              .children(waiting ? "Approve (reconnecting)" : "Approve"),
          present: ({ paymentId, amount }, waiting) =>
            h.p.children(paymentId + " · " + amount + (waiting ? " (reconnecting)" : "")),
        }),
      ),
  })
}`

const { lesson } = defineLesson({
  id: "run-and-observe/persistence-and-recovery",
  title: "Persistence & Recovery",
  examplePrefix: "approval",
  pageLayout: "reference",
  deck: "Every committed step writes its checkpoint, pending work, deadlines, and receipts in one transaction so a successor can resume exact obligations without trusting a dead runner.",
  summary:
    "How Motive commits heads and outbox duties atomically, prunes step history safely, fences stale runners and external receivers across crashes, runs one state machine across memory, SharedWorker IndexedDB, and Effect Cluster, serves causal ViewRpc reads, and binds directly to Effect UI.",
  keywords: [
    "persistence",
    "recovery",
    "checkpoint",
    "outbox",
    "stepRetention",
    "ProviderFence",
    "OwnershipFenceClosed",
    "ClusterStatechartEngine",
    "RecoveryReadiness",
    "SharedWorker",
    "IndexedDbStorage",
    "GenerationOutcomeUnknown",
    "ViewRpc",
    "causal reads",
    "ChartUI",
  ],
  symbols: [
    "StatechartStorage.layerPostgres",
    "StatechartStorage.layerSqlite",
    "SqlStatechartStorage.layerWith",
    "ProviderFence",
    "CurrentGrant",
    "ClusterStatechartEngine.layerSingle",
    "RecoveryReadiness",
    "StatechartEngine.layerMemory",
    "BrowserStatechartEngine.layer",
    "BrowserStatechartClient.layerResident",
    "IndexedDbStorage.layer",
    "runResident",
    "View.make",
    "ViewRpc.make",
    "ChartUI.view",
    "ChartUI.fromView",
    "ChartUI.render",
  ],
  diagnostics: [
    "StaleEpochOrSequence",
    "OwnershipFenceClosed",
    "StaleProviderEpoch",
    "Conflict",
    "ReceiptExpired",
    "ParkIncidentConflict",
    "GenerationOutcomeUnknown",
    "PositionMismatch",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "keeping-the-head",
      heading: "Keeping the head while pruning history",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every macrostep commits through one atomic storage transaction. The new head checkpoint, step diary row, keyed family member deltas, keyed command receipt, Resource ledger revisions, and pending outbox duties (Activities, timers, child births, child sends, emits, and cleanup obligations) land together or roll back together. No observer sees a half-written state, and no runner can commit a state transition without also durably recording the work that state owns.",
        },
        {
          _tag: "Paragraph",
          text: "Long-lived state machines cannot keep every historical snapshot forever. `@radiantops/motive-storage` stores compact head checkpoints (chunking fields larger than 16,384 UTF-16 code units into shared rows and storing keyed family members separately) and bounds the diary with `stepRetention`, `redeliveryWindowMs`, and `receiptTtlMs`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "storage.ts",
          expand: true,
          code: storageRetentionCode,
        },
        {
          _tag: "Paragraph",
          text: "If your host already provides an Effect `SqlClient`, install `SqlStatechartStorage.layerWith(options)` over that same client so Motive checkpoints and Cluster messages share one SQL transaction. In the browser, `IndexedDbStorage.layer({ database, namespace, durability, retention })` exposes the matching `retention` cap over native IndexedDB.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Current head stays intact:",
              detail:
                "Pruning deletes only old diary rows. The head checkpoint, active member rows, and Resource ledgers remain authoritative even when `stepRetention` is `0`.",
            },
            {
              lead: "Pending duties never prune early:",
              detail:
                "Unfinished outbox rows stay durable until delivered, acknowledged, or explicitly exhausted, independent of diary length.",
            },
            {
              lead: "Receipts keep a deduplication window:",
              detail:
                "Keyed commands (via Effect `PrimaryKey`) record their address, key, canonical SHA-256 content digest, and committed position. Matching retries return the original position, changed payloads fail with `Conflict`, and expiry (`receiptTtlMs`, default infinite) leaves a tombstone so stale retries fail with `ReceiptExpired` instead of running twice.",
            },
            {
              lead: "Active Activity arming rows stay pinned:",
              detail:
                "SQL pruning respects both `redeliveryWindowMs` (10 minutes default) and the sequence where the oldest still-active or retrying Activity armed, keeping a contiguous suffix for every live run.",
            },
          ],
        },
      ],
    },
    {
      id: "receiver-fences",
      heading: "Crash boundaries, fences, and recovery",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Durability is defined by what happens when a runner dies between any two operations. Motive separates pure step commits from post-commit work so every crash point has an exact recovery rule.",
        },
        {
          _tag: "Table",
          headers: ["Where the runner stops", "What the successor does"],
          rows: [
            [
              "Before commit",
              "Nothing changed in storage. The caller sees a `BeforeCommit` failure (or lost connection) and can retry safely.",
            ],
            [
              "After commit, before delivery",
              "The head, outbox duties, and absolute timer deadlines are already stored. The successor delivers pending work in plan order and keeps the committed deadline instead of postponing it.",
            ],
            [
              "After an outside call, before outcome commit",
              "The Activity restarts with its original input and stable `idempotencyKey`. External receivers may see a second call and must deduplicate or fence stale epochs.",
            ],
          ],
        },
        crashBoundaryPlate,
        {
          _tag: "Paragraph",
          text: "Three independent fences stop stale runners and closed parents from corrupting state across shard handoffs:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Epoch and sequence check (`StaleEpochOrSequence`):",
              detail:
                "Each commit checks both the expected prior sequence and the runner's reserved `epoch` and `startId`. A stale owner after shard takeover or instance purge fails with `CommitExpectedHeadMismatch` without modifying any table.",
            },
            {
              lead: "Lineage ownership fencing (`OwnershipFenceClosed`):",
              detail:
                "Before committing a child step, storage locks the child head and verifies an open, running ownership chain to the root. Once a parent exits, cancels, or parks, stale child commits fail closed (leaving only verified cancellation and retained Resource expiry open).",
            },
            {
              lead: "External receiver fencing (`ProviderFence` + `idempotencyKey`):",
              detail:
                "A database lock inside Motive cannot freeze a paused runner process before it writes to an external system. Activities receive a stable `idempotencyKey` across retries and crashes (opt into `{ handler, includeAttempt: true }` only when each attempt should perform a distinct external operation). For exclusive external stores, install `ProviderFence` on the provider's own SQL database and guard mutations with `CurrentGrant`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "provider-fence.ts",
          expand: true,
          code: providerFenceCode,
        },
        {
          _tag: "Paragraph",
          text: "When a new runner claims a shard, it installs its higher epoch in `provider_fences`. If the paused runner wakes up later and runs `fence.current(charge)`, the provider transaction sees the older epoch and aborts with `StaleProviderEpoch` before touching external data.",
        },
        {
          _tag: "Paragraph",
          text: "On startup, await `(yield* RecoveryReadiness).awaitReady` before admitting external traffic so the recovery scanner finishes a clean pass over registered state machines. When an unhandled defect parks a root instance, operators inspect it via `StatechartEngine.StatechartOps` (`listParked`) and resolve it with `redriveParked` or `interruptParked` using `expectedIncidentId` (stale decisions fail with `ParkIncidentConflict`). Failed outbound emits and settlements retry independently and can be requeued with `redriveOutbox`. See [Incidents & Parking](/docs/operations/incidents-and-parking) for the full operator workflow.",
        },
      ],
    },
    {
      id: "one-chart-three-runtimes",
      heading: "One state machine, three runtimes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `Statechart` definition is immutable data with no engine, storage driver, or transport attached. Your rules, schemas, queries, and `toLayer` handler bindings stay identical across local tests, browser tabs, and multi-runner servers; only the runtime `Layer` changes.",
        },
        threeRuntimesPlate,
        {
          _tag: "Code",
          language: "ts",
          filename: "runtimes.ts",
          expand: true,
          code: threeRuntimesCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Memory (`StatechartEngine.layerMemory`):",
              detail:
                "Runs in-process with zero storage setup for unit tests, scripts, and ephemeral tab-local UI components.",
            },
            {
              lead: "Browser (`@radiantops/motive-browser`):",
              detail:
                "Hosts one resident `SharedWorker` generation over `IndexedDbStorage.layer`, sharing live state across every tab on the origin and recovering across reloads.",
            },
            {
              lead: "Cluster (`@radiantops/motive-cluster` + `@radiantops/motive-storage`):",
              detail:
                'Runs one durable runner on SQLite or multiple sharded runners on PostgreSQL 18.4 (`runnerStorage: "sql"`, requiring at least 3 pool connections for shard leases and `LISTEN`), using `TimelySqlMessageStorage` to wake entities at exact committed deadlines.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Compare runtime guarantees and deployment trade-offs in [Choose an Engine](/docs/run-and-observe/choose-an-engine) and [Engines](/docs/run-and-observe/engines).",
        },
      ],
    },
    {
      id: "browser-sharedworker-and-idb",
      heading: "Resident SharedWorker and IndexedDB",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In a multi-tab browser app, letting each tab write directly to IndexedDB races commands and duplicates background Activities. `@radiantops/motive-browser` keeps one active worker generation per storage namespace behind an exclusive Web Lock.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "browser-worker.ts",
          expand: true,
          code: browserWorkerCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Sealed startup with `beforeReady`:",
              detail:
                "`BrowserStatechartEngine.layer(registrations, { beforeReady })` builds all registered state machines, waits for `RecoveryReadiness`, runs `beforeReady` (for startup reads or `BrowserMigration.migrateTree`), and seals its command vocabulary before admitting any tab.",
            },
            {
              lead: "Single-transaction IndexedDB commits:",
              detail:
                '`IndexedDbStorage.layer` commits checkpoints, member deltas, diary steps, receipts, duties, and Resource ledgers in one `readwrite` transaction (`durability: "strict"` or `"relaxed"`), while `runResident` holds the database Web Lock until the worker exits.',
            },
            {
              lead: "Coherent tab handoff and send safety:",
              detail:
                "`BrowserStatechartClient.layerResident` reconnects tabs automatically across worker restarts. Reads, `start`, and awaited keyed sends retry safely against retained receipts. Unkeyed sends and `interrupt` cannot be replayed blindly after a mid-flight worker loss, so they fail with typed `GenerationOutcomeUnknown` for the caller to inspect state first. If site storage was cleared and recreated, tabs fail with `GenerationProtocolFailure` (`StoreLost`) rather than duplicating commands into an empty store.",
            },
          ],
        },
      ],
    },
    {
      id: "server-views-and-causal-reads",
      heading: "Server Views and causal reads",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A full `Snapshot` can contain private fields, internal timers, and Resource keys that a browser should never see. Define a narrowed public surface with `View.make(chart)` and serve it through `ViewRpc.make(surface)` from `@radiantops/motive-rpc` (over WebSocket or HTTP NDJSON RPC, or unary HTTP POST via `@radiantops/motive-rpc/http`).",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "payment-rpc.ts",
          expand: true,
          code: viewRpcCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Mandatory access policy and live revocation:",
              detail:
                "`toLayer(policy)` requires an explicit `authorize(request, headers)` check before any read, observation, or send reaches the engine (failing closed with `AccessDenied`). Adding `authorize({ id, position })` on `withView` re-checks permission on every delivered frame so an open stream can be revoked immediately with the View's declared error schema.",
            },
            {
              lead: "Causal positions on every write:",
              detail:
                'Every handled command returns `{ _tag: "Handled", position: { chart, instance, seq } }`. The sending handle automatically raises its own read floor to at least that commit.',
            },
            {
              lead: "Cross-handle causal reads (`{ after: position }`):",
              detail:
                "Pass `after: receipt.position` to `read` or `observe` on another handle so it waits until storage reaches at least that sequence instead of returning stale state. Pass `positioned: true` when you also need the confirmed position back on unchanged values. Unary `read` times out with `PositionMismatch` after 30 seconds by default (`readAfterTimeoutMillis`); live `observe` streams keep waiting.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Views & RPC](/docs/views-and-rpc/overview) for WebSocket multiplexing, HTTP status mapping, and operator RPC endpoints.",
        },
      ],
    },
    {
      id: "effect-ui-binding",
      heading: "Binding state machines to Effect UI",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Copying state machine snapshots into manual client signals reintroduces stale reads, dropped reconnects, and duplicate loading flags. `@radiantops/motive-ui-effect` binds selections and projected Views straight into `effect/ui` components.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "payment-panel.ts",
          expand: true,
          code: effectUiCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Remote Views with causal reconnect (`fromView`):",
              detail:
                "`fromView(surface, handle, name, { session })` tracks the highest confirmed `position` across commands, SSR hydration, and reconnects (exposing `readAfter(position)`). It sets `idleTimeToLive: 0`, `dropPrevious: true`, and `restore: false` so browser navigation never revives old snapshots.",
            },
            {
              lead: "Outage tolerance vs. immediate revocation:",
              detail:
                "On transient transport drops, `fromView` keeps the last frame with `waiting: true` while retrying with backoff for up to 30 seconds before switching to `failure`. Authorization refusals (`AccessDenied`) and declared View errors hide the value immediately without retrying.",
            },
            {
              lead: "Exhaustive rendering (`ChartUI.render`):",
              detail:
                "`ChartUI.render` separates `initial`, `failure`, `absent(waiting)`, and `present(value, waiting)` so a failed stream never silently displays a stale value.",
            },
            {
              lead: "Local and browser clients (`fromClient` and `ChartUI.mounted`):",
              detail:
                "Pass `fromClient(client)` to share one `changes` stream per client under `AtomRegistry.layer` for local or SharedWorker machines, or use `ChartUI.mounted` when a component should own a private in-memory instance for its mount lifetime.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Effect UI & ChartUI](/docs/effect-ui/overview) for multi-machine components, child handles, and SSR hydration.",
        },
      ],
    },
    {
      id: "questions",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Compare memory, browser, and Cluster engines",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "Read-only storage inspection and timelines",
              "[Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
            ],
            [
              "Park journals, incident redrive, and outbox recovery",
              "[Incidents & Parking](/docs/operations/incidents-and-parking)",
            ],
            [
              "Upgrading live persisted instances safely",
              "[Migrations](/docs/versioning-and-migrations/migrations)",
            ],
            [
              "Serving authorized Views over WebSocket and HTTP",
              "[Views & RPC](/docs/views-and-rpc/overview)",
            ],
            [
              "Binding clients and Views to Effect UI components",
              "[Effect UI & ChartUI](/docs/effect-ui/overview)",
            ],
            [
              "Keeping external handles and secrets out of checkpoints",
              "[Resource Boundaries](/docs/resource-boundaries/overview)",
            ],
          ],
        },
      ],
    },
  ],
})

export const persistence: PublishedLesson = {
  lesson,
  examples: [],
}

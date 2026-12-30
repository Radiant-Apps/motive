import type { DocBlock } from "../../contracts.js"
import { commitBench, workerLab } from "../../demos/engines/instruments.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { DocumentChart } from "./charts/document.js"
import { cluster, memory, resident } from "./hostPrograms.js"
import { paragraph } from "./page.js"

function listing(id: string, code: string): DocBlock {
  return {
    _tag: "Code",
    language: "ts",
    filename: id + ".ts",
    code,
    caption: "[Open in Playground](/playground?example=" + id + ")",
  }
}

const { lesson } = defineLesson({
  id: "run-and-observe/engines",
  title: "Engines",
  examplePrefix: "engines",
  pageLayout: "hub",
  beats: [],
  exercises: [],
  deck: "Wire the same state machine into Memory, Cluster + SQL, or a Browser SharedWorker, inspect what commits inside each engine's transaction boundary, and see what actually happens to state, outbox duties, timers, and clients when a scope, process, shard, or tab dies.",
  summary:
    "Compare how Memory, Cluster + SQL, and the Browser SharedWorker engine persist committed state and pending outbox duties across crashes.",
  keywords: [
    "SQL",
    "SharedWorker",
    "IndexedDB",
    "Scope",
    "Document",
    "outbox",
    "PostgreSQL",
    "SQLite",
    "Web Locks",
    "shard handoff",
    "succession",
  ],
  symbols: [
    "StatechartEngine.layerMemory",
    "StatechartEngine.layerMemoryWith",
    "ClusterStatechartEngine.layerSingle",
    "StatechartStorage.layerSqlite",
    "StatechartStorage.layerPostgres",
    "RecoveryReadiness",
    "ProviderFence",
    "BrowserStatechartEngine.layer",
    "runResident",
    "BrowserStatechartClient.layerResident",
    "BrowserInspect",
    "IndexedDbStorage.layer",
  ],
  diagnostics: [
    "GenerationProtocolFailure",
    "GenerationOutcomeUnknown",
    "StoreLost",
    "InstanceNotStarted",
    "Conflict",
    "CommitExpectedHeadMismatch",
    "StaleProviderEpoch",
    "RequestCapacityExceeded",
    "JointTransactionRequiresSharedSqlClient",
  ],
  proseSections: [
    {
      id: "wiring",
      heading: "One state machine, three Layer stacks",
      blocks: [
        paragraph(
          "A Motive state machine compiled with `Statechart.make` has no fibers, no database pool, and no worker threads attached to it. To run it, you compose two layers: your registration layer (`chart.toLayer(...)`, which binds emit, Activity, Timer, and Retry handlers by definition tag) and an engine layer that supplies `StatechartEngine`.",
        ),
        paragraph(
          "Every engine runs the same deterministic kernel. When a command arrives, the kernel folds transitions and microsteps to rest in memory (up to the 256-microstep limit), producing one `Decision`: the next snapshot, any family member diffs, and a plan of outbound duties (emits, child births, child sends, Activities, and timer deadlines). Where the three engines diverge is what happens at the commit line right after that fold, and who owns recovery when the host disappears.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Memory",
              detail:
                "(`@radiantops/motive`) keeps checkpoints, receipts, timers, and a bounded timeline in RAM inside one Effect `Scope`.",
            },
            {
              lead: "Cluster + SQL",
              detail:
                "(`@radiantops/motive-cluster` + `@radiantops/motive-storage`) runs each state machine as an Effect Cluster entity over one shared `SqlClient` (SQLite or PostgreSQL), committing state, duties, timers, receipts, and the Cluster reply in one SQL transaction.",
            },
            {
              lead: "Browser SharedWorker + IndexedDB",
              detail:
                "(`@radiantops/motive-browser`) hosts one active worker generation behind a Web Lock, commits each macrostep in one IndexedDB `readwrite` transaction, and bridges tabs to that worker over `MessagePort`.",
            },
          ],
        },
        paragraph(
          "If you are still deciding which state machines in your app belong on which runtime, or how `PrimaryKey` handles dropped network replies, see [Choose an Engine](/docs/run-and-observe/choose-an-engine). This page covers how each host wires up, what commits atomically inside each store, and what survives each failure mode.",
        ),
        commitBench,
      ],
    },
    {
      id: "memory",
      heading: "Memory engine: scoped to one Effect Scope",
      blocks: [
        paragraph(
          "Use `StatechartEngine.layerMemory` (or `StatechartEngine.layerMemoryWith(options)`) for tests, tab-local UI workflows, and short-lived processes whose state should vanish when the scope closes.",
        ),
        paragraph("Wiring takes one `Layer.provideMerge`:"),
        listing("engines-01", memory),
        paragraph(
          "Inside `layerMemoryWith`, every instance lives in an in-memory map owned by the layer's `Scope`:",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Commit boundary:",
              detail:
                "There is no durable transaction. Once the kernel fold succeeds, the engine swaps the instance's in-memory head, appends to its ring buffer (default `timelineRetention: 100`), records keyed command receipts (no expiry unless `receiptLifetimeMillis` is set), and forks fibers for armed timers, Activities, and emit handlers.",
            },
            {
              lead: "Backpressure and bounds:",
              detail:
                "Each instance holds up to `mailboxCapacity` discarded sends (default `4,096`) before rejecting with `RequestCapacityExceeded`, and up to `maximumDynamicOccurrencesPerInstance` live keyed children, Activities, and timers combined (default `4,096`). Unary `readView` calls with an `after` causal floor time out with `PositionMismatch` after `readAfterTimeoutMillis` (default `30,000` ms).",
            },
            {
              lead: "What dies on scope close or crash:",
              detail:
                "Closing the Effect `Scope` (or killing the process) interrupts every running Activity, timer, and emit fiber and discards all snapshots, timelines, and command receipts. A fresh `layerMemory` scope starts completely empty: reading `client.snapshot` on a previously published instance fails with `InstanceNotStarted`, and an emit that had not finished executing has no durable outbox row to retry it. `ops.redriveOutbox` is a no-op in Memory.",
            },
          ],
        },
      ],
    },
    {
      id: "boundaries",
      heading: "Cluster + SQL: one SqlClient, one atomic transaction",
      blocks: [
        paragraph(
          "For state machines that must survive process crashes, deploys, or multi-runner failover, pair `@radiantops/motive-storage` with `@radiantops/motive-cluster`.",
        ),
        paragraph(
          "The load-bearing architectural invariant is **one shared `SqlClient`**. `StatechartStorage.layerSqlite` and `StatechartStorage.layerPostgres` both construct and export the underlying `SqlClient` (via `Layer.provideMerge`). When you provide that layer to `ClusterStatechartEngine.layerSingle`, Motive installs `TimelySqlMessageStorage` on the exact same `SqlClient`. If two separate SQL clients are wired into the graph, startup fails fast with `JointTransactionRequiresSharedSqlClient`.",
        ),
        listing("engines-02", cluster),
        { _tag: "Subheading", text: "What commits atomically inside `Apply`" },
        paragraph(
          "Cluster marks its step RPC (`Apply`) and deadline RPC (`Due`) with both `ClusterSchema.Persisted` and `ClusterSchema.WithTransaction`. When `Publish` commits on `DocumentChart`, all of the following write in a single SQL transaction before any external handler executes:",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Head checkpoint and changed family members",
              detail:
                "(`<prefix>_heads`, field chunks, and `<prefix>_members`), fenced by the instance's `(epoch, start_id, previous seq)`. A stale writer gets `CommitExpectedHeadMismatch` and never overwrites a newer head.",
            },
            {
              lead: "Timeline step",
              detail:
                '(`<prefix>_steps`, when `stepRetention > 0`), with pruning governed by `stepRetention` (default `100`, or `"all"` / `0`), `redeliveryWindowMs` (default `600,000` ms, ten minutes), and the arming sequence of the oldest live Activity so active retries never lose history.',
            },
            {
              lead: "Keyed command receipt",
              detail:
                "(`<prefix>_receipts`), keyed by `(chart_name, instance_id, address, key)` with the SHA-256 canonical content digest and optional `receiptTtlMs` (no expiry by default). Timeline pruning never deletes command receipts.",
            },
            {
              lead: "Outbox duties and birth/ownership rows",
              detail:
                "(`<prefix>_duties`, `<prefix>_births`, `<prefix>_ownership`, and any Resource provider ledger updates). For `DocumentChart`, the `IndexRequested` emit duty commits here with status `pending`.",
            },
            {
              lead: "Wakeup and timer scheduling",
              detail:
                "(`<prefix>_cluster_messages`): at most two persisted dispatches are enqueued per step (one immediate drain if non-delayed work exists, and one `Due` alarm at the earliest absolute `DeliverAt` timestamp for any newly armed timers or retries, even if a step arms thousands of timers).",
            },
            {
              lead: "Cluster reply",
              detail:
                "(`<prefix>_cluster_replies`): the step acknowledgement commits alongside the state transition.",
            },
          ],
        },
        paragraph(
          "External emit handlers, Activities, and Resource settlement calls run **strictly after** `COMMIT`. If the process crashes before `COMMIT`, the database rolls back and the machine remains at `Draft #1` with no `IndexRequested` duty. If the process crashes after `COMMIT` and before `IndexRequested` finishes, the next runner loads `Published #2`, sees the pending `IndexRequested` duty, and delivers it.",
        ),
        { _tag: "Subheading", text: "SQLite vs. PostgreSQL, timers, and readiness" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "SQLite",
              detail:
                '(`StatechartStorage.layerSqlite`) has one writer at a time (`BEGIN IMMEDIATE`). It fits local development, CLIs, and single-node hosts on persistent disk. Keep `runnerStorage: "memory"` (the default) on SQLite.',
            },
            {
              lead: "PostgreSQL",
              detail:
                "(`StatechartStorage.layerPostgres`) locks each instance's head (`FOR UPDATE`) and shares ancestor lifecycle locks (`FOR SHARE`), allowing sibling state machines to advance concurrently. Each chart transaction sets `transaction_isolation = 'read committed'`, `statement_timeout = '5s'`, and `lock_timeout = '250ms'`, automatically retrying `SerializationError`, `DeadlockError`, and `LockTimeoutError` up to four times with jittered exponential backoff starting at 5 ms.",
            },
            {
              lead: "Multi-runner failover:",
              detail:
                'On PostgreSQL, set `runnerStorage: "sql"` in `ClusterStatechartEngine.layerSingle` (or `layerWith`) and size the PostgreSQL pool to at least **3 connections** (one each for runner leases, `LISTEN`, and step work; fewer than 3 dies at startup with `SqlRunnerStorageNeedsThreeConnections`). Storage prefixes (`prefix`, default `"statechart"`, max 32 UTF-8 bytes) and `clusterPrefix` (default `<prefix>_cluster`) are bound together in SQL so two different Cluster prefixes cannot silently split one store\'s messages.',
            },
            {
              lead: "Timely deadlines and recovery readiness:",
              detail:
                '`TimelySqlMessageStorage` wakes runners at the earliest persisted `deliver_at` timestamp (using `pg_notify` on PostgreSQL when `runnerStorage: "sql"`, with a periodic rediscovery fallback controlled by `rediscoverMillis`, default `1,000` ms) and scans for overdue or orphaned duties every `recoveryIntervalMillis` (default `2,000` ms). Await `(yield* RecoveryReadiness).awaitReady` before marking your server ready to accept traffic so startup migrations and the first recovery pass have completed.',
            },
            {
              lead: "Turnkey Node and cloud hosts:",
              detail:
                "When you want HTTP/WebSocket RPC serving, `/healthz` and `/readyz` probes, and deployment targets wired automatically around this exact single-`SqlClient` stack, use `@radiantops/motive-alchemy` and `@radiantops/motive-alchemy/node` (`Node.serve` / `Node.run`), covered in [Infrastructure as Effects](/docs/deployment/overview).",
            },
          ],
        },
        { _tag: "Subheading", text: "Protecting external receivers: `idempotencyKey` and `ProviderFence`" },
        paragraph(
          "Because external side effects run after `COMMIT`, two different failure modes can hit a downstream system such as a search index or payment ledger:",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Same duty delivered twice.",
              detail:
                'The runner calls the search index, the write succeeds, and the runner crashes before marking the duty delivered. On recovery, Motive redelivers `IndexRequested` with the exact same opaque `idempotencyKey` (and `redelivery: "reclaimed"` or `"redriven"`). Have the receiver record `idempotencyKey` in the same database transaction as its write so repeated deliveries of that duty are no-ops. (For Activities, `idempotencyKey` stays stable across retries unless you bind `{ handler, includeAttempt: true }`.)',
            },
            {
              lead: "Stale runner wakes up after shard handoff.",
              detail:
                "Runner 1 freezes while delivering an older write. Runner 2 takes over the shard, increments the instance's ownership `epoch`, and writes a newer edition (which has a *different* `idempotencyKey`). Runner 1 unfreezes and sends its stale write. `idempotencyKey` alone cannot stop it because the two writes have different keys.",
            },
          ],
        },
        paragraph(
          'To close that second gap, construct a `ProviderFence` on the receiver\'s own `SqlClient` (which can be a completely separate database from Motive\'s), call `yield* fence.initialize()` once at startup, and pass `fence` into `ClusterStatechartEngine.layerSingle({ runnerStorage: "sql", fence })`. Whenever a runner acquires or takes over ownership of an instance, Cluster calls `fence.install(grant)` to advance `(epoch, startId)` in `<prefix>_provider_fences`, and attaches `CurrentGrant` to the activation context. Inside your handler, wrap the receiver\'s write in `fence.current(localWrite)`: it checks `(epoch, start_id)` with `FOR SHARE` inside the same transaction as `localWrite`. If Runner 1 arrives late, the write aborts with `StorageError` (`operation: "StaleProviderEpoch"`). Note that emit handlers have error type `never`, so catch `StaleProviderEpoch` explicitly to drop the stale write cleanly (and use `Effect.orDie` for transient sink errors you want the outbox to retry).',
        ),
        paragraph(
          "For deeper coverage of delta checkpoints, `stepRetention`, and crash-before vs. crash-after commit traces, see [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery).",
        ),
      ],
    },
    {
      id: "worker",
      heading: "Browser SharedWorker + IndexedDB: one sealed generation at a time",
      blocks: [
        paragraph(
          "The browser engine (`@radiantops/motive-browser`) keeps cross-tab state and offline queues alive across reloads without a server round trip. It requires a secure context (`globalThis.isSecureContext !== false`), `SharedWorker`, Web Locks (`navigator.locks`), Web Crypto (`crypto.randomUUID`), and IndexedDB. The tab client reports missing SharedWorker or Web Locks support with `GenerationProtocolFailure`. If the worker cannot open IndexedDB, the tab gets `WorkerStartFailed` with the reason in `detail`.",
        ),
        { _tag: "Subheading", text: "Worker lifecycle, Web Locks, and the IndexedDB commit boundary" },
        paragraph(
          "Every resident worker owns one database and namespace at a time. Here is the exact boot sequence when you call `runResident(generation, { worker: self, locks: navigator.locks })`:",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Exclusive resident lock:",
              detail:
                'Before opening IndexedDB, the worker acquires an exclusive Web Lock derived automatically from storage identity: `motive-browser/resident/["<database>","<namespace>"]` (pass `lockName` only when coordinating a rolling upgrade from an older worker that already set a custom name). While waiting on an older worker, Motive calls `locks.query()` every 2 seconds so browsers evict bfcache pages that still pin the previous worker.',
            },
            {
              lead: "Recovery and `beforeReady`:",
              detail:
                'The worker opens the IndexedDB database (default `durability: "strict"`, `retention: 100`), loads or creates a random `storeId` in the `meta` object store, recovers any unfinished migration reservations, builds the chart registration layer (`BrowserStatechartEngine.layer(registration, { beforeReady })`), waits for `RecoveryReadiness.awaitReady`, and runs your `beforeReady` effect.',
            },
            {
              lead: "Vocabulary sealing:",
              detail:
                'Only after `beforeReady` succeeds does the worker call `sealVocabulary()` and send `Welcome` (carrying its `generation` ID, registered chart names, and `storeId`) to waiting tabs. Registering charts dynamically from a tab is rejected (`"Register charts in the resident worker"`), so every connected tab speaks one consistent command vocabulary.',
            },
            {
              lead: "Atomic IndexedDB commit:",
              detail:
                "Every macrostep commits inside a single IndexedDB `readwrite` transaction spanning `heads`, field chunks, `members`, `steps`, `receipts`, `duties`, `births`, `ownership`, and provider ledgers, waiting for `tx.oncomplete` before acknowledging the tab. As in SQL, emit handlers, Activities, and timer wakes run after commit.",
            },
            {
              lead: "Graceful retirement:",
              detail:
                "When a worker shuts down or the browser closes its IndexedDB handle (`onversionchange` / `onclose`), it sends `Retiring` to connected tabs, waits up to `retireTimeoutMs` (default `250` ms) for `RetireAck`, closes all ports and peer scopes, and then exits (`self.close()`), releasing its Web Lock so the successor generation can take over cleanly.",
            },
          ],
        },
        listing("engines-03", resident),
        paragraph(
          "Give each deployed build its own `workerUrl` (for example, a content-hashed asset URL) so tabs running a new release do not join an older generation's sealed vocabulary. See [starters/browser-workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) for a complete standalone setup.",
        ),
        {
          _tag: "Subheading",
          text: "What connected tabs experience on reload, worker crash, or storage wipe",
        },
        paragraph(
          "Each tab provides `BrowserStatechartClient.layerResident({ workerUrl, workerName })`, which supplies `StatechartEngine`, `StatechartOps`, and `BrowserInspect` over one lazy `MessagePort` connection per tab. Tabs also hold a per-tab Web Lock (`motive-browser/tab/<uuid>`) so the worker can detect vanished tabs and clean up their streams immediately, and visible tabs send a heartbeat every `heartbeatIntervalMs` (default `30,000` ms) plus on `visibilitychange` to nudge due deadlines.",
        ),
        paragraph(
          "When a tab reloads, closes, or loses its worker mid-flight, outcomes are split sharply by whether the operation is safely retryable:",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Tab reload or closing one tab:",
              detail:
                "Other tabs stay connected to the same worker generation. The reloaded tab opens a fresh port, receives `Welcome` with the same `storeId`, and reads the committed head from IndexedDB.",
            },
            {
              lead: "Worker crash or generation succession (same `storeId`):",
              detail:
                "The client waits for the old worker's lock to release (plus a `250` ms redial pause), reconnects up to `maxSuccessionAttempts` (default `16`), and recovers transparently for:",
              points: [
                "**Reads and `start`:** `snapshot`, `timeline`, `resourceLedger`, and `start` retry automatically on the new generation.",
                "**`changes` streams:** Resume strictly after the last delivered `cursor.seq`. If the successor returns a non-contiguous sequence, the client faults with `GenerationProtocolFailure`.",
                "**Keyed awaited `send` (`PrimaryKey` or `messageId`):** Retries automatically with the original frozen payload and key header. Because IndexedDB retained the command receipt, an already-committed command returns its original `Handled` receipt instead of running twice.",
              ],
            },
            {
              lead: "Operations that fail with `GenerationOutcomeUnknown`:",
              detail:
                "If the worker disconnects *after* the tab posted an **unkeyed** `send`, an `interrupt`, a `redriveOutbox`, or an unkeyed `redriveParked` / `interruptParked`, the client cannot know whether IndexedDB committed before the worker died. It fails immediately with `GenerationOutcomeUnknown` (carrying `operation` and `generation`) instead of guessing. Inspect the current snapshot before acting again. (With `{ discard: true }`, a dropped reply after posting gives `GenerationDisconnected` for a keyed send and `GenerationOutcomeUnknown` for an unkeyed one.)",
            },
            {
              lead: "Operations that fail with `GenerationProtocolFailure`:",
              detail: "Some failures stop the tab client. Others only end the current connection attempt:",
              points: [
                "**`StoreLost`:** The user cleared site data or the browser evicted IndexedDB, so the replacement worker generated a new `storeId`. The tab client refuses to replay old commands or cursors onto a blank store. Discard local cursors, reconcile, and build a fresh client.",
                "**`WorkerStartFailed`:** A `GenerationProtocolFailure` subclass carrying `detail` when the worker failed during boot (for example `Blocked`, `UnsupportedVersion`, or an error thrown in `beforeReady`). The next call can try again.",
                "**`ReloadRequired` / `AnotherWorkerActive` / `WorkerNotResponding`:** Wire version mismatch between tab and worker, a competing worker holding the resident lock past the 5-second waiting window, or 30 seconds of silence while connecting.",
              ],
            },
          ],
        },
        workerLab,
      ],
    },
    {
      id: "limits",
      heading: "Hard bounds, quotas, and failure boundaries across all three engines",
      blocks: [
        paragraph(
          "Every engine enforces the same core key and dynamic-occurrence caps so a state machine that passes in Memory does not surprise you when you move it to PostgreSQL or IndexedDB.",
        ),
        { _tag: "Subheading", text: "Runtime limits and default quotas (0.1.3)" },
        {
          _tag: "Table",
          headers: [
            "Limit or default",
            "Memory",
            "Cluster + SQL",
            "Browser SharedWorker",
            "On violation / note",
          ],
          rows: [
            [
              "Fixed chart place / `MigrationId` / `MigrationEpoch` JSON size",
              "700 bytes",
              "700 bytes",
              "700 bytes",
              "`KeyTooLong` (fits PostgreSQL's 2,704-byte index row cap)",
            ],
            [
              "Runtime key JSON size (`FamilyKey`, `MessageId`, `ResourceKey`, `RequestId`)",
              "1,100 bytes",
              "1,100 bytes",
              "1,100 bytes",
              "`KeyTooLong`",
            ],
            ["Microsteps per macrostep", "256", "256", "256", "`MicrostepLimitExceeded`; step rolls back"],
            [
              "Live dynamic occurrences per instance (children + Activities + timers)",
              "4,096",
              "4,096",
              "4,096",
              "`DynamicOccurrenceLimitExceeded` (`maximumDynamicOccurrencesPerInstance`)",
            ],
            [
              "Retained timeline steps (default)",
              "100 (`timelineRetention`)",
              "100 (`stepRetention`) + 10 min (`redeliveryWindowMs`) + active Activities",
              "100 (`retention`)",
              "Timeline pruning never deletes command receipts",
            ],
            [
              "Per-instance queued commands / worker inbox",
              "4,096 (`mailboxCapacity`)",
              '4,096 (`mailboxCapacity`, or `"unbounded"`)',
              "4,096 (`inboxCapacity` across all tabs)",
              "`RequestCapacityExceeded`",
            ],
            [
              "Per-tab in-flight requests / open streams",
              "N/A",
              "N/A",
              "1,024 requests / 256 streams (`maximumRequestsPerTab`, `maximumStreamsPerTab`)",
              "`RequestCapacityExceeded`; stream client pauses at 32 buffered frames and reopens from cursor",
            ],
            [
              "Unary `readView(..., { after })` timeout",
              "30,000 ms",
              "30,000 ms",
              "30,000 ms",
              "`PositionMismatch` (`readAfterTimeoutMillis`)",
            ],
            [
              "Connection / startup / succession budgets",
              "N/A",
              'Pg pool >= 3 for `runnerStorage: "sql"`; `statement_timeout = 5s`, `lock_timeout = 250ms`; `rediscoverMillis = 1,000` ms; `recoveryIntervalMillis = 2,000` ms',
              "`retireTimeoutMs = 250` ms; `heartbeatIntervalMs = 30,000` ms; `maxSuccessionAttempts = 16`; greeting/wait 5,000 ms; silence 30,000 ms",
              "`SqlRunnerStorageNeedsThreeConnections`, `AnotherWorkerActive`, `WorkerNotResponding`",
            ],
          ],
        },
        { _tag: "Subheading", text: "What survives each failure mode" },
        {
          _tag: "Table",
          headers: ["Failure event", "State & active timers", "Pending outbox duties", "In-flight clients"],
          rows: [
            [
              "**Effect `Scope` close (Memory)**",
              "Lost; fresh scope returns `InstanceNotStarted`.",
              "Interrupted and dropped.",
              "Active reads/sends fail with `RuntimeStopped` or interruption.",
            ],
            [
              "**Process crash before commit (Cluster + SQL)**",
              "Prior committed head and deadlines stand.",
              "Not created.",
              "Caller gets transport/storage error; safe to retry keyed sends.",
            ],
            [
              "**Process crash after commit (Cluster + SQL)**",
              "Committed head and original absolute deadlines survive in SQL.",
              "Stay `pending` in `<prefix>_duties`; redelivered after recovery with the same `idempotencyKey`.",
              "Keyed retry recovers `CommandReceipt`; unkeyed caller must read snapshot first.",
            ],
            [
              "**Shard handoff + paused old runner wakes up (Cluster + Postgres)**",
              "New shard owner holds higher `epoch` and serves live head and timers.",
              "New owner drains pending duties.",
              "Old runner's late external write fails with `StorageError` (`StaleProviderEpoch`) when guarded by `ProviderFence`.",
            ],
            [
              "**Single tab reload (Browser SharedWorker)**",
              "Intact in worker and IndexedDB; other tabs unaffected.",
              "Worker keeps draining without interruption.",
              "Reloaded tab reconnects, sees same `storeId`, and reads current head.",
            ],
            [
              "**Worker killed mid-flight (Browser SharedWorker)**",
              'Committed head and deadlines survive in IndexedDB (`durability: "strict"`).',
              "The successor can reclaim pending duties before `beforeReady` finishes.",
              "Reads, `start`, `changes`, and keyed `send` recover across succession; unkeyed `send` and `interrupt` fail with `GenerationOutcomeUnknown`.",
            ],
            [
              "**Browser storage cleared or evicted (Browser SharedWorker)**",
              "All local checkpoints, receipts, and timers are gone.",
              "Lost.",
              "Replacement worker mints a new `storeId`; connected tabs fault with `GenerationProtocolFailure` (`StoreLost`).",
            ],
          ],
        },
      ],
    },
  ],
})

export const engines: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "engines-01",
      lessonId: lesson.id,
      title: "Engines · Memory engine",
      filename: "engines-01.ts",
      mode: "browser",
      summary: "Send Publish and inspect the planned IndexRequested emit.",
      sourceCode: memory,
      chart: DocumentChart,
    },
    {
      id: "engines-02",
      lessonId: lesson.id,
      title: "Engines · Cluster + SQL",
      filename: "engines-02.ts",
      mode: "host",
      summary:
        "Inspect how a Cluster runner publishes a document and handles IndexRequested. Edit the SQLite filename and typecheck the host.",
      sourceCode: cluster,
      chart: DocumentChart,
    },
    {
      id: "engines-03",
      lessonId: lesson.id,
      title: "Engines · Browser SharedWorker + IndexedDB",
      filename: "engines-03.ts",
      mode: "host",
      summary:
        "Compare the SharedWorker entry point with the tab client, see how the Web Lock coordinates IndexedDB access, and typecheck or download the worker files.",
      sourceCode: resident,
      chart: DocumentChart,
    },
  ],
}

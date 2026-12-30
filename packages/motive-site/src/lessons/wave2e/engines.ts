import type { DocBlock } from "../../contracts.js"
import { commitBench, workerLab } from "../../demos/engines/instruments.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { DocumentChart } from "./charts/document.js"
import {
  cluster,
  clusterWiring,
  fenceWiring,
  memory,
  memoryWiring,
  resident,
  residentWiring,
} from "./hostPrograms.js"
import { paragraph } from "./page.js"

function excerpt(code: string): DocBlock {
  return { _tag: "Code", language: "ts", code, expand: true }
}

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
  deck: "Run the same state machine in Memory, on Cluster with SQL, or in a SharedWorker. Follow a publish command through commit and see what survives when the host stops.",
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
    "RuntimeStopped",
    "Conflict",
    "StaleEpochOrSequence",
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
          "A state machine built with `Statechart.make` needs two Layers to run. The registration Layer (`chart.toLayer`) binds the handlers. The engine Layer supplies `StatechartEngine` and decides where to keep state. For keyed commands (`PrimaryKey`), the engine also keeps a receipt so the caller can recover a lost reply.",
        ),
        paragraph(
          "In this example, `Publish` moves a document from Draft to Published and requests an index update. The kernel processes all microsteps in memory and returns one `Decision` with the new snapshot and the work it schedules. The host commits that decision before the index handler runs.",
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
          "See [Choose an Engine](/docs/run-and-observe/choose-an-engine) for guidance on where to run each state machine. Try publishing with the index on hold, then close the Memory scope.",
        ),
        commitBench,
      ],
    },
    {
      id: "memory",
      heading: "Memory engine: scoped to one Effect Scope",
      blocks: [
        paragraph(
          "Use `StatechartEngine.layerMemory` (or `StatechartEngine.layerMemoryWith(options)`) for tests, tab-local UI and short-lived processes that need no recovery.",
        ),
        excerpt(memoryWiring),
        listing("engines-01", memory),
        paragraph(
          "This example shortens the timeline and shrinks the mailbox. The [limits table](/docs/run-and-observe/engines#limits) lists the defaults.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Commit boundary:",
              detail:
                "The engine replaces the in-memory head, appends to the timeline and records keyed receipts. It then forks fibers for timers, Activities and emits. Timeline pruning leaves receipts intact. Set `receiptLifetimeMillis` to expire them.",
            },
            {
              lead: "Backpressure and bounds:",
              detail:
                "A full mailbox rejects queued sends with `RequestCapacityExceeded`. Keyed children, Activities and timers share one per-instance limit. A `readView` waiting for a position beyond the current head can time out with `PositionMismatch`.",
            },
            {
              lead: "What dies on scope close or crash:",
              detail:
                "Closing the `Scope` interrupts running work. Sends on an old handle fail with `RuntimeStopped`, but the handle can still read its retained snapshot and timeline. Independently scoped `changes` and `awaitTerminal` can remain pending. In a fresh scope, `client.snapshot` fails with `InstanceNotStarted` until you start the instance. There is no durable outbox to redrive.",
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
          "Use **one shared `SqlClient`**. Both `StatechartStorage.layerSqlite` and `StatechartStorage.layerPostgres` expose their client. `ClusterStatechartEngine.layerSingle` uses it for `TimelySqlMessageStorage` too. Separate clients fail startup with `JointTransactionRequiresSharedSqlClient`.",
        ),
        excerpt(clusterWiring),
        listing("engines-02", cluster),
        { _tag: "Subheading", text: "What commits atomically inside `Apply`" },
        paragraph(
          "Cluster marks its step RPC (`Apply`) and deadline RPC (`Due`) with both `ClusterSchema.Persisted` and `ClusterSchema.WithTransaction`. When a step commits, the applicable rows below write in a single SQL transaction before any external handler executes:",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Head checkpoint and changed family members",
              detail:
                "(`<prefix>_heads`, field chunks and `<prefix>_members`). SQL checks the epoch, start ID and previous sequence. A stale write fails with `StorageError.operation` set to `StaleEpochOrSequence`.",
            },
            {
              lead: "Timeline step",
              detail:
                "(`<prefix>_steps`). Even with `stepRetention: 0`, the default redelivery window still causes inserts. An active Activity also keeps steps from its arming sequence onward. To skip a step insert, both retention and `redeliveryWindowMs` must be zero and no Activity can require the history.",
            },
            {
              lead: "Keyed command receipt",
              detail:
                "(`<prefix>_receipts`), keyed by `(chart_name, instance_id, address, receipt_key)` with a canonical content digest. Set `receiptTtlMs` to expire receipts independently of the timeline.",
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
          "If the runner dies before `COMMIT`, SQL rolls back that attempt. A successor can process the persisted `Apply` again and return success to a caller still waiting. After `COMMIT`, a successor loads Published #2 and can claim a `pending` duty or reclaim one left `delivering` by an older epoch.",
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
                "(`StatechartStorage.layerPostgres`) locks the instance head with `FOR UPDATE` and shares ancestor lifecycle locks with `FOR SHARE`. Siblings can advance concurrently. The driver retries serialization failures, deadlocks and lock timeouts with jittered backoff.",
            },
            {
              lead: "Multi-runner failover:",
              detail:
                'On shared PostgreSQL, use `ClusterStatechartEngine.layerSingle({ runnerStorage: "sql", shardingConfig })`. Give each runner a distinct `shardingConfig.runnerAddress`. Match `shardsPerGroup`, `prefix` and `clusterPrefix` across runners. Reserve at least **3 connections** for leases, `LISTEN` and step work or startup fails with `SqlRunnerStorageNeedsThreeConnections`. With `layerWith`, configure SQL runner storage on the supplied Cluster host. The engine option alone cannot select it.',
            },
            {
              lead: "Timely deadlines and recovery readiness:",
              detail:
                "`TimelySqlMessageStorage` wakes runners at the earliest persisted deadline. PostgreSQL notifications and periodic rediscovery pick up earlier deadlines. The recovery scan finds overdue or orphaned duties. Await `(yield* RecoveryReadiness).awaitReady` before serving traffic. A completed scan does not mean every delivery has finished.",
            },
            {
              lead: "Turnkey Node and cloud hosts:",
              detail:
                "For HTTP and WebSocket RPC, health probes and deployment Layers, see [Infrastructure as Effects](/docs/deployment/overview).",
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
                "The index commits its write, but the runner crashes before recording delivery. A repeat carries the same `idempotencyKey`. Store the key with the write in one transaction. Ordinary repeat delivery is `reclaimed`. An explicit operator redrive is `redriven`.",
            },
            {
              lead: "Stale runner wakes up after shard handoff.",
              detail:
                "A paused runner can resume after its successor indexes a newer edition. The editions have different keys, so deduplication alone cannot reject the late write.",
            },
          ],
        },
        paragraph(
          "The example uses the store’s `ProviderFence` to check the activation grant in the same transaction as the index write. A missing grant stops the handler and a stale grant fails with `StaleProviderEpoch`. For a separate receiver database, create the fence on its client, run `fence.initialize()` at startup and pass the same fence to `layerSingle`.",
        ),
        excerpt(fenceWiring),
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
        excerpt(residentWiring),
        listing("engines-03", resident),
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
                'Before opening IndexedDB, the worker takes `motive-browser/resident/["<database>","<namespace>"]`. The example uses database `documents` and namespace `editor`. All instances in that namespace share this lock.',
            },
            {
              lead: "Recovery and `beforeReady`:",
              detail:
                "The worker reads or creates `storeId` in IndexedDB, recovers unfinished migration reservations and installs registrations. It waits for recovery readiness, then runs `beforeReady`.",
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
                "On retirement the worker sends `Retiring`, waits up to `retireTimeoutMs` for `RetireAck` and closes ports and peer scopes. Releasing its Web Lock lets the successor take over.",
            },
          ],
        },
        paragraph(
          "Give each deployed build its own `workerUrl` (for example, a content-hashed asset URL) so tabs running a new release do not join an older generation's sealed vocabulary. See [starters/browser-workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) for a complete standalone setup.",
        ),
        {
          _tag: "Subheading",
          text: "What connected tabs experience on reload, worker crash, or storage wipe",
        },
        paragraph(
          "`BrowserStatechartClient.layerResident({ workerUrl, workerName })` supplies `StatechartEngine`, `StatechartOps` and `BrowserInspect` over a lazy `MessagePort` connection. Each tab holds a Web Lock so the worker can clean up streams when it disappears. Visible tabs nudge due deadlines on heartbeats and visibility changes.",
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
                "The tab waits for the old worker’s lock to release and reconnects within its succession budget. With the same store, the client can resume these operations.",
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
                "**`WorkerStartFailed`:** A `GenerationProtocolFailure` subclass carrying an optional `detail` when the worker failed during boot (for example `Blocked`, `UnsupportedVersion`, or a typed tagged failure from `beforeReady`). The next call can try again.",
                "**`ReloadRequired` / `AnotherWorkerActive` / `WorkerNotResponding`:** Check for a wire version mismatch, a competing worker holding the lock or a worker that went silent during connection.",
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
        { _tag: "Subheading", text: "Runtime limits and default quotas" },
        {
          _tag: "Table",
          headers: ["Shared limit", "Value"],
          rows: [
            ["Fixed chart place, migration ID or epoch (JSON)", "700 bytes"],
            ["Runtime key (family, message, Resource or request, JSON)", "1,100 bytes"],
            ["Microsteps per macrostep", "256"],
            ["Live keyed children, Activities and timers per instance", "4,096"],
            ["Unary `readView` timeout when waiting for `after`", "30,000 ms"],
          ],
        },
        paragraph(
          "Oversized keys fail with `KeyTooLong`. Excess microsteps or live members roll back the decision with `MicrostepLimitExceeded` or `DynamicOccurrenceLimitExceeded`.",
        ),
        { _tag: "Subheading", text: "Defaults by engine" },
        {
          _tag: "Table",
          headers: ["Setting", "Memory", "Cluster + SQL", "Browser worker"],
          rows: [
            [
              "Timeline",
              "100 steps",
              "100 steps plus 10 min of redelivery history and active Activity history",
              "100 steps",
            ],
            ["Queue capacity", "4,096 per instance", "4,096 in memory per entity", "4,096 across tabs"],
            ["Queue overflow", "Queued sends fail", "Persisted work waits in SQL", "Excess requests fail"],
            ["Per tab", "N/A", "N/A", "1,024 requests and 256 streams"],
            ["Stream buffer", "N/A", "N/A", "32 frames, then resume from cursor"],
            ["PostgreSQL timeouts", "N/A", "5 s statement, 250 ms lock", "N/A"],
            ["Deadline rediscovery", "N/A", "1,000 ms", "N/A"],
            ["Recovery scan", "N/A", "2,000 ms", "N/A"],
            ["Worker retirement", "N/A", "N/A", "250 ms"],
            ["Visible tab heartbeat", "N/A", "N/A", "30,000 ms"],
            ["Worker succession", "N/A", "N/A", "16 attempts, 250 ms redial pause"],
            ["Worker connection", "N/A", "N/A", "5 s greeting or lock wait, 30 s silence"],
          ],
        },
        paragraph(
          "Memory and the worker report `RequestCapacityExceeded` on overflow. Cluster’s `mailboxCapacity` bounds in-memory work while SQL holds the backlog. The worker’s `inboxCapacity` covers all tabs.",
        ),
        { _tag: "Subheading", text: "What survives each failure mode" },
        {
          _tag: "Table",
          headers: ["Failure event", "State & active timers", "Pending outbox duties", "In-flight clients"],
          rows: [
            [
              "**Effect `Scope` close (Memory)**",
              "A fresh scope starts empty (`InstanceNotStarted`). An old handle can read its retained snapshot and timeline.",
              "Unfinished work stops. Nothing retries in the new scope.",
              "Sends on an old handle fail with `RuntimeStopped`. Independently scoped `changes` or `awaitTerminal` can stay pending.",
            ],
            [
              "**Process crash before commit (Cluster + SQL)**",
              "Prior committed head and deadlines stand.",
              "The attempted step adds no duties.",
              "The persisted `Apply` can run again after recovery. A waiting caller can still receive success.",
            ],
            [
              "**Process crash after commit (Cluster + SQL)**",
              "Committed head and original absolute deadlines survive in SQL.",
              "A newer epoch can claim `pending` duties and reclaim `delivering` duties with the same key.",
              "The reply commits with the step. Retry a lost reply with the same key to recover the receipt.",
            ],
            [
              "**Shard handoff + paused old runner wakes up (Cluster + Postgres)**",
              "New shard owner holds higher `epoch` and serves live head and timers.",
              "New owner drains pending duties.",
              "Old runner's late external write fails with `StorageError` (`StaleProviderEpoch`) when guarded by `ProviderFence`.",
            ],
            [
              "**Single tab reload (Browser SharedWorker)**",
              "The worker and IndexedDB retain state. Other tabs stay connected.",
              "Worker keeps draining without interruption.",
              "Reloaded tab reconnects, sees same `storeId`, and reads current head.",
            ],
            [
              "**Worker killed mid-flight (Browser SharedWorker)**",
              'Committed head and deadlines survive in IndexedDB (`durability: "strict"`).',
              "During recovery the successor can reclaim duties before `beforeReady` finishes.",
              "Reads, `start`, `changes` and keyed awaited sends can recover. Posted unkeyed sends and interrupts can fail with `GenerationOutcomeUnknown`.",
            ],
            [
              "**Browser storage cleared or evicted (Browser SharedWorker)**",
              "All local checkpoints, receipts, and timers are gone.",
              "Lost.",
              "The replacement worker creates a new `storeId`. Reconnecting clients report `GenerationProtocolFailure` (`StoreLost`).",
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

import type { DocBlock } from "../contracts.js"
import { boundary, retention, takeover } from "../demos/persistence/instruments.js"
import { storage, receiver, worker, rpc } from "../demos/persistence/snippets.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"
import { OrderChart } from "./charts/approval.js"
import { sources } from "./sources/persistence.js"

const p = (text: string): DocBlock => ({ _tag: "Paragraph", text })
const sub = (text: string): DocBlock => ({ _tag: "Subheading", text })
const list = (...items: string[]): DocBlock => ({
  _tag: "List",
  items: items.map((detail) => ({ detail })),
})
const moduleCode = (filename: string, code: string): DocBlock => ({
  _tag: "Code",
  language: "ts",
  filename,
  code,
  expand: false,
})
function excerpt(source: string, start: string, end?: string): DocBlock {
  const from = source.indexOf(start)
  const to = end ? source.indexOf(end, from) : source.length
  if (from < 0 || to <= from) throw new Error("Missing approval excerpt " + start)
  return { _tag: "Code", language: "ts", code: source.slice(from, to).trim() }
}

const split = sources.approval.indexOf("export const command")
const order = sources.approval
  .slice(0, split)
  .trimEnd()
  .replace(/\b(?:Simulator|Effect|Result),\s*/gu, "")
const crash =
  `import { Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { Approve, Approved, OrderChart } from "./order.js"

` + sources.approval.slice(split)
const { lesson } = defineLesson({
  id: "run-and-observe/persistence-and-recovery",
  title: "Persistence & Recovery",
  examplePrefix: "approval",
  companionScenario: "send",
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "Follow one order approval from a tentative command through a crash before commit, a crash after commit before delivery, a SQL restart, and a split-brain takeover with receiver fencing.",
  summary:
    "See what commits together in one SQL transaction, how delta checkpoints and `stepRetention` keep recovery fast, how `RecoveryReadiness` wakes pending work, and how `ProviderFence` plus `CurrentGrant` protect downstream stores during takeover.",
  keywords: [
    "durability",
    "SQL",
    "SQLite",
    "PostgreSQL",
    "crash",
    "commit",
    "outbox",
    "duties",
    "delta checkpoints",
    "stepRetention",
    "redeliveryWindowMs",
    "receiptTtlMs",
    "RecoveryReadiness",
    "ProviderFence",
    "CurrentGrant",
    "idempotencyKey",
    "SharedWorker",
    "IndexedDB",
    "ViewRpc",
    "ChartUI",
  ],
  symbols: [
    "SqlStatechartStorage",
    "StatechartStorage",
    "StatechartInspect",
    "ClusterStatechartEngine",
    "RecoveryReadiness",
    "TimelySqlMessageStorage",
    "ProviderFence",
    "CurrentGrant",
    "Purge.purgeEndedTree",
    "Purge.purgeExpiredReceiptTombstones",
    "stepRetention",
    "redeliveryWindowMs",
    "receiptTtlMs",
    "Simulator.fromSnapshot",
    "PrimaryKey",
    "BrowserStatechartEngine",
    "BrowserStatechartClient",
    "IndexedDbStorage",
    "runResident",
    "View.make",
    "ViewRpc.make",
    "ChartUI.view",
    "ChartUI.render",
  ],
  diagnostics: [
    "Conflict",
    "ReceiptExpired",
    "StorageError",
    "StaleEpochOrSequence",
    "StaleProviderEpoch",
    "CheckpointIncompatible",
    "JointTransactionRequiresSharedSqlClient",
    "ReserveRequiresReadCommitted",
    "PostgresCheckpointExceedsMaxMessageSize",
    "PostgresMessageExceedsMaxMessageSize",
    "SqlRunnerStorageNeedsThreeConnections",
    "SQLiteNamespaceCaseCollision",
    "UnknownFormat",
    "StoreLost",
    "GenerationOutcomeUnknown",
    "PositionMismatch",
    "ReplyUnavailable",
    "RecoveryScan",
    "InstanceParked",
    "WorkerInsideTransaction",
  ],
  proseSections: [
    {
      id: "order-42",
      heading: "One approval, four places a process can die",
      blocks: [
        p(
          "When a server dies in the middle of handling a command, you care about two questions. Did the state transition become durable? Did the outside world already see its side effect?",
        ),
        p(
          "To make that concrete, follow one instance (`order-42`) of a small approval state machine. `Approve` carries a caller-supplied `PrimaryKey` (`approvalId`) so retries after a dropped response stay idempotent. Moving from `Pending` to `Approved` emits `ReceiptRequested`, which a downstream receipt ledger turns into a settled row.",
        ),
        excerpt(order, "export class Approve", "export const ReceiptRequested"),
        excerpt(order, "export class Pending", "export class Approved"),
        p(
          "Notice that `Pending` never calls the receipt database directly. Rules decide the next state and declare outbound work with `emit`, `invoke`, `arm`, `spawn` and Resource settlements. The durable engine commits the decision first and runs handlers afterward.",
        ),
        moduleCode("order.ts", order),
      ],
    },
    {
      id: "sql-transaction",
      heading: "What commits together in one SQL transaction",
      blocks: [
        p(
          "On `@radiantops/motive-cluster` backed by `@radiantops/motive-storage`, `ClusterStatechartEngine.layerSingle()` runs each state machine step inside Effect Cluster's `WithTransaction` handler over one shared `SqlClient` (SQLite or PostgreSQL 18.4). If Storage and Cluster do not share that exact `SqlClient`, construction fails with `JointTransactionRequiresSharedSqlClient`.",
        ),
        p(
          "When `order-42` processes `Approve`, the kernel folds all microsteps to rest in memory, encodes the new state and every planned duty, validates that the result fits and decodes cleanly, and writes the whole step in one SQL transaction.",
        ),
        {
          _tag: "Table",
          headers: [
            "What is written",
            "SQL table(s) (prefixed by `prefix`)",
            "Why it belongs in the same transaction",
          ],
          rows: [
            [
              "Head checkpoint",
              "`_heads`, `_head_fields`, `_manifests`, `_members`, `_member_fields`",
              "Moves `seq` from `#1` to `#2` using a conditional update on both `epoch` and the previous `seq` (`StaleEpochOrSequence` on race).",
            ],
            [
              "Step history",
              "`_steps`, `_step_providers`",
              "Appends step `#2` with a reverse delta (`undo_json`) and prunes older steps only beyond the retention floors.",
            ],
            [
              "Outbox duties",
              "`_duties`, `_provider_obligations`, `_publication_obligations`",
              "With a registered emit handler, enqueues `ReceiptRequested` (plus any armed timers, retries, Activities, child births/sends/stops, or Resource settlements) as pending work.",
            ],
            [
              "Child births & lineage",
              "`_births`, `_ownership`",
              "Records immutable child birth inputs and open ownership edges so children cannot outlive a cancelled parent.",
            ],
            [
              "Command receipt",
              "`_receipts`",
              "Stores `(chart_name, instance_id, address, receipt_key)` with the canonical SHA-256 `content_digest`, committed `position_seq`, and optional `expires_at`.",
            ],
            [
              "Incidents (on root park)",
              "`_park_incidents`, `_park_duties`, `_park_dispositions`",
              "Overlays `status = 'parked'` and records the failing duty atomically when an unhandled engine defect parks a root.",
            ],
            [
              "Cluster reply",
              "`<clusterPrefix>_replies`",
              "Persists the `Apply` RPC reply in the same SQL transaction so Cluster never acknowledges a rolled-back step.",
            ],
          ],
        },
        p(
          "Emit and Activity handlers run outside that transaction. The worker checks that no SQL transaction is open before invoking your handler (`WorkerInsideTransaction`).",
        ),
      ],
    },
    {
      id: "beat-1",
      heading: "Crash before commit",
      blocks: [
        p(
          "Suppose the runner receives `Approve` for `order-42`, computes the tentative `#2` snapshot (`Approved`) and the planned `ReceiptRequested` emit in memory, and dies before SQL `COMMIT` succeeds (or SQL rolls the transaction back because of a lock timeout or serialization conflict).",
        ),
        p(
          "Recovery loads head `#1` (`Pending`). The outbox has no `ReceiptRequested` duty. No receipt exists for `appr-order-42-v1`, so a retry gets a fresh decision.",
        ),
        p(
          "You can rehearse that split with `Simulator.fromSnapshot` without opening a database. Save the chart as `order.ts` beside the examples below.",
        ),
        excerpt(crash, "const before =", "return {"),
        moduleCode("crash-boundary.ts", crash),
        p(
          "A `Simulator.fromSnapshot` fork restarts relative timer durations from its start instant. A recovering SQL runner preserves the committed deadlines in `_duties`. To simulate an owner handoff and keep virtual deadlines intact, call `sim.crash()` on the simulator branch.",
        ),
      ],
    },
    {
      id: "beat-2",
      heading: "Crash after commit, before delivery",
      blocks: [
        p(
          "Now move the crash point forward by a millisecond. The SQL transaction commits, so head `#2` (`Approved`), the `ReceiptRequested` row in `_duties`, and the `appr-order-42-v1` row in `_receipts` all land together. Then the runner dies before `ReceiptRequested` finishes delivering or before the HTTP response gets back to the caller.",
        ),
        boundary,
        p(
          "Try the same cuts in Playground [before commit](/playground?example=approval-01) and [after commit](/playground?example=approval-02).",
        ),
        sub("The caller retries Approve"),
        p(
          'Because `Approve` defines `PrimaryKey`, Motive looks up `(Order, order-42, Approve, "appr-order-42-v1")` in `_receipts` and compares the canonical SHA-256 digest of the incoming payload.',
        ),
        list(
          "Same address, key and canonical bytes. The stored `CommandReceipt` points to `#2`. No second step or duty.",
          "Same key, different bytes. Changing the approver to Sam Patel gives `Conflict`.",
          "Same key after `receiptTtlMs` elapsed. A retry gets `ReceiptExpired`. SQL keeps the key as a tombstone with `content_digest`, `position_seq` and `expires_at` set to `NULL`.",
        ),
        p(
          "Refused commands leave no receipt. If no rule is enabled, the next attempt evaluates the command again.",
        ),
        sub("A successor runner boots"),
        p(
          "Start the runner on the same SQLite file or shared PostgreSQL database. For SQLite, here’s the whole storage Layer.",
        ),
        excerpt(storage, "export const singleRunnerSqlite", "export const bootAndInspect"),
        p(
          "Register `OrderChart` with its emit handler, then await `RecoveryReadiness` before serving traffic. Use `StatechartInspect` to see what’s still pending.",
        ),
        excerpt(storage, "export const bootAndInspect", "// Run once"),
        moduleCode("storage-and-recovery.ts", storage),
        p(
          "The scan checks `_duties` for pending and previously claimed (`delivering`) work on shards currently owned by this runner, recovers due expiries, enqueues `Perform` wakeups, and calls `sharding.pollStorage`.",
        ),
        p(
          "If another chart registers or shard ownership changes mid-pass, the scan loops until one complete pass matches the current registration generation and shard assignment.",
        ),
        p(
          "Returning from `awaitReady` means the scan finished and the runner scheduled eligible work. Delivery and cleanup can still be outstanding. The [downloadable SQLite host](/playground?example=recovery-readiness-01) holds a receipt handler open across a restart so you can see this happen.",
        ),
        p(
          "On SQLite, writes serialize through `BEGIN IMMEDIATE`, which fits local dev, CLIs, and single-runner hosts with persistent disk.",
        ),
        p(
          "On PostgreSQL 18.4, Motive enforces `READ COMMITTED` (`ReserveRequiresReadCommitted`), applies a 5 s `statement_timeout` and 250 ms `lock_timeout` per step transaction, retries `SerializationError`, `DeadlockError`, and `LockTimeoutError` up to four times, and uses advisory locks on ancestors so sibling children advance concurrently.",
        ),
        p(
          'Multi-runner deployments set `runnerStorage: "sql"` and need `maxConnections >= 3` (`SqlRunnerStorageNeedsThreeConnections`) because shard lease renewal and `LISTEN`/`NOTIFY` wakeups each hold a connection.',
        ),
      ],
    },
    {
      id: "keeping-the-head",
      heading: "Step history retention and recovery",
      blocks: [
        p(
          "A long-lived state machine should not get slower to load or heavier to write just because it has processed thousands of events. Motive separates current state from step history in three ways.",
        ),
        list(
          "Inline small heads, chunked large fields (`_head_fields`, `_member_fields`). If an encoded checkpoint is 1,024 bytes or smaller, it stays inline in `_heads.head_json`. Once a checkpoint grows past that, any eligible state, history, work, result, or delegation field of 512 bytes or more is stored separately by SHA-256 digest in `_head_fields` (and long values are split into content-addressed pieces starting at 16,384 UTF-16 code units, up to 16 pieces per field). On subsequent transitions that only touch a small field, unchanged digests are reused instead of rewritten.",
          "Dedicated rows for family members and manifests. Keyed `.batch` and `.each` members live in `_members` (with their own `_member_fields`), and chart manifests live deduplicated by digest in `_manifests`. Updating one member writes only that member's row, not the entire roster.",
          "Reverse deltas in `_steps`. Each row in `_steps` stores the reverse difference (`undo_json`) needed to step backward from head, rather than duplicating a full snapshot at every sequence number. Recovery never replays `_steps` from `#1`. It reads the head checkpoint (`_heads` + `_head_fields` + `_members`) plus unfinished rows in `_duties`.",
        ),
        p(
          "Configure history and receipt bounds on `SqlStatechartStorage.layerWith` (or `StatechartStorage.layerSqlite` / `layerPostgres`).",
        ),
        {
          _tag: "Table",
          headers: ["Option", "Default", "What it controls"],
          rows: [
            [
              "`stepRetention`",
              "`100`",
              'Target number of recent step rows kept per instance (`0`, positive integer, or `"all"`).',
            ],
            [
              "`redeliveryWindowMs`",
              "`600_000` (10 min)",
              "Minimum age floor before a step row can be pruned, preserving a contiguous suffix of recent redelivery evidence even if `stepRetention` is `0`.",
            ],
            [
              "`receiptTtlMs`",
              "`undefined` (forever)",
              "Lifetime of keyed command receipts in `_receipts`. Expired entries become tombstones (`ReceiptExpired`) until purged with `Purge.purgeExpiredReceiptTombstones`.",
            ],
          ],
        },
        p(
          "There is one more automatic retention floor. SQL never prunes steps at or after `oldestActivitySeq`, the arming sequence of the oldest still-unsettled Activity on that instance (including an Activity currently waiting in retry backoff). Setting both `stepRetention: 0` and `redeliveryWindowMs: 0` still keeps history back to any live Activity, and skips writing new `_steps` rows only when no Activity is active.",
        ),
        retention,
        p(
          "PostgreSQL `maxMessageSize` (16 MiB default). Motive checks row sizes before committing a checkpoint or enqueueing a duty, failing pre-write with `PostgresCheckpointExceedsMaxMessageSize` or `PostgresMessageExceedsMaxMessageSize` rather than saving a row the driver cannot read back. Keep the same `maxMessageSize` across all runners and readers.",
        ),
        p(
          "When a root finishes and pending duties and unanswered requests have settled, reclaim its rows with `Purge.purgeEndedTree(store.db, target)`. Purge leaves the old epoch and a fresh `next_start` in `_retired`. A future instance that reuses `order-42` starts at a higher epoch with a new `start_id`.",
        ),
        p(
          "Use `Purge.purgeExpiredReceiptTombstones` only after old retries can no longer arrive. Once the key disappears, Motive can’t tell that it was used.",
        ),
      ],
    },
    {
      id: "receiver-fences",
      heading: "Protect the receiver during takeover",
      blocks: [
        p(
          "A row lock in `_heads` prevents two runners from committing conflicting steps to the state machine. It cannot stop a paused runner from talking to an outside database or API.",
        ),
        list(
          "Runner A owns the shard for `order-42` at `epoch: 1`, claims the `ReceiptRequested` outbox duty (`attempts: 1`), and enters the emit handler.",
          "Runner A stalls (GC pause, kernel freeze, network partition) right before executing its `INSERT` against the receipts database.",
          'Runner A\'s shard lease expires (35 seconds by default via `shardingConfig.shardLockExpiration`). Runner B takes over the shard, reserves `order-42` at `epoch: 2`, reclaims the `delivering` duty where `claim_epoch < 2` (`attempts: 2`, `redelivery: "reclaimed"`), writes the receipt, and settles the duty.',
          "Runner A wakes up and sends its delayed write. A’s old claim can’t settle the duty, but the external receipts database never checked the epoch.",
        ),
        p(
          'Across takeovers (`ProviderFence` + `CurrentGrant`). Construct `new ProviderFence(receiptSql, { prefix })` against the downstream SQL database (it can be a completely separate database from the chart store, or you can reuse `(yield* StatechartStorage).fence` when they share a DB). Run `yield* fence.initialize()` once to create `<prefix>_provider_fences`, and pass `{ fence }` to `ClusterStatechartEngine.layerSingle({ runnerStorage: "sql", fence })`. Every time a runner activates or takes over `order-42`, Cluster calls `fence.install(grant)` to advance the epoch and record `start_id` at the receiver. Inside your handler, wrap the downstream write in `fence.mutate(grant, write)` (or `fence.current(write)`), which verifies `(epoch, start_id)` in the same SQL transaction as the write and fails with `StorageError` (`operation: "StaleProviderEpoch"`) if a newer owner took over.',
        ),
        excerpt(receiver, "export const writeReceiptOnce", "export const fencedApprovalHost"),
        p(
          "Within one epoch (`idempotencyKey`). Even without a takeover, a runner can crash after the downstream write commits and before its `Work` acknowledgement deletes the row from `_duties`. The same epoch (or the next one) will redeliver the duty with the same opaque `idempotencyKey`. Key your downstream table or API call on `idempotencyKey` (or `commit.id` plus monotonic `order` for Resource settlements, see [Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement)) so a repeat delivery is a no-op.",
        ),
        excerpt(receiver, "const registration =", "const engine ="),
        moduleCode("receiver-fence.ts", receiver),
        takeover,
        p(
          "Cluster injects `CurrentGrant` into each instance’s activation context at runtime. Calling `fence.current(...)` directly inside `OrderChart.toLayer` carries `CurrentGrant` into the Layer’s `R` channel. Read `Effect.serviceOption(CurrentGrant)` and provide it locally or call `fence.mutate(grant.value, write)`. The handler uses `Effect.orDie` to satisfy `E = never` so a failed write aborts this delivery attempt.",
        ),
      ],
    },
    {
      id: "one-chart-three-runtimes",
      heading: "One chart across three runtimes",
      blocks: [
        p(
          "The same `OrderChart` definition, typestate queries, and keyed `Approve` rules run without edits on all three Motive engines. Pick the runtime by the failure boundary that matters for that state machine.",
        ),
        {
          _tag: "Table",
          headers: ["Runtime", "Package", "Storage & Recovery", "Typical Role"],
          rows: [
            [
              "Memory",
              "`@radiantops/motive`",
              "In-process RAM, tied to one Effect `Scope`",
              "Unit tests, ephemeral tab-local UI state",
            ],
            [
              "Browser Worker",
              "`@radiantops/motive-browser`",
              "`SharedWorker` + IndexedDB + Web Locks",
              "Cross-tab drafts, offline approval queues, reload-safe Workbench",
            ],
            [
              "Effect Cluster",
              "`@radiantops/motive-cluster` + `@radiantops/motive-storage`",
              "Shared `SqlClient` (SQLite or PostgreSQL 18.4) + `TimelySqlMessageStorage`",
              "Authoritative server workflows, child trees, durable timers, multi-runner failover",
            ],
          ],
        },
        p(
          "For full host setup and capacity/failure tradeoffs across all three engines, see [Engines](/docs/run-and-observe/engines) and [Choose an Engine](/docs/run-and-observe/choose-an-engine).",
        ),
      ],
    },
    {
      id: "browser-sharedworker-and-idb",
      heading: "Resident SharedWorker and IndexedDB transactions",
      blocks: [
        p(
          "In the browser, `@radiantops/motive-browser` runs one active worker generation inside a `SharedWorker` backed by `IndexedDbStorage`. Each macrostep commits its checkpoint, step delta, outbox duties, and keyed command receipt inside one IndexedDB `readwrite` transaction.",
        ),
        p(
          "IndexedDB names its diary limit `retention` (default `100`, matching SQL `stepRetention`). Pass `0` to skip new step rows or `Infinity` to keep them all.",
        ),
        excerpt(worker, "const storage =", "Effect.runFork"),
        moduleCode("worker.ts", worker),
        p(
          "`runResident` holds a Web Lock derived from `database` and `namespace` until the worker exits, serializing handoff across reloads. Tabs connect via `BrowserStatechartClient.layerResident({ workerUrl, workerName })` without repeating chart registrations.",
        ),
        list(
          "Normal handoff. Reads, `start`, and awaited keyed sends retry safely against the successor worker while receipts remain in IndexedDB.",
          "`StoreLost`. If the user or browser cleared site storage, the client stops retrying instead of guessing and duplicating an earlier approval.",
          "`GenerationOutcomeUnknown`. Unkeyed sends and interrupts report an unknown outcome because the previous worker may have committed before disconnecting.",
        ),
        p(
          "See [Engines](/docs/run-and-observe/engines#worker) for the complete worker plus tab client setup and vocabulary sealing rules.",
        ),
      ],
    },
    {
      id: "server-views-and-causal-reads",
      heading: "Server-projected Views, revocation, and causal reads",
      blocks: [
        p(
          "Durable state machines often hold internal data that a browser tab should never receive. Expose a narrow projection with `View.make` and serve it over `@radiantops/motive-rpc`.",
        ),
        excerpt(order, "export const selectApproval"),
        excerpt(rpc, "const ApprovalSummary", "export const approveAndRead"),
        excerpt(rpc, "export const approveAndRead"),
        moduleCode("order-rpc.ts", rpc),
        p(
          "Passing `{ after: ack.position }` makes the follow-up read causally consistent with the committed write (on Cluster, unary reads wait up to `readAfterTimeoutMillis`, 30 seconds by default, before failing with `PositionMismatch`). If a View supplies an `authorize` hook, the server checks it before projecting each eligible frame even when duplicate values are suppressed, and revoking access drops any cached value.",
        ),
        p(
          "See [Views & RPC](/docs/views-and-rpc/overview) for two-layer authorization, streaming over WebSocket/NDJSON, unary HTTP (`ViewHttpApi`), and keeping operator recovery (`OpsRpc`, `InspectRpc`) off customer endpoints.",
        ),
      ],
    },
    {
      id: "effect-ui-binding",
      heading: "Binding charts to effect/ui without duplicating state",
      blocks: [
        p(
          "`@radiantops/motive-ui-effect` connects your components to either a trusted client (`fromClient`) or a server-projected View (`fromView`) via `ChartUI.view`. Internally it sets `model: Schema.Null` and `restore: false` so browser Back navigation cannot resurrect an older snapshot inside UI state.",
        ),
        p(
          "Render reads through `ChartUI.render`, handling all four branches (`initial`, `failure`, `absent`, `present`). When authorization is revoked or a stream fails, `ChartUI.render` clears any previous `present` value so stale approval data never stays on screen.",
        ),
        p(
          "If a network call drops while submitting an approval, keep the original `PrimaryKey` (`approvalId`) and original encoded payload when retrying from the UI.",
        ),
        list(
          "Resending identical bytes under the same key recovers the committed receipt at `#2`.",
          "Changing the payload under the same key fails with `Conflict`.",
          "Retrying after `receiptTtlMs` fails with `ReceiptExpired`.",
        ),
        p(
          "Neither failure creates a duplicate approval. See [Effect UI & ChartUI](/docs/effect-ui/overview) for `ChartUI.mounted`, SSR hydration, and UI testing helpers.",
        ),
      ],
    },
    {
      id: "diagnostics",
      heading: "What to check after a failure",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic / Operation", "Where it originates", "What happened and what is safe next"],
          rows: [
            [
              "`Conflict`",
              "`_receipts` check on keyed `send`",
              "The same `(chartName, instanceId, address, key)` already committed with a different canonical SHA-256 `content_digest`. Retry with the original bytes or mint a new key for a genuinely different command.",
            ],
            [
              "`ReceiptExpired`",
              "`_receipts` check after `receiptTtlMs`",
              "The receipt aged out and is now tombstoned (`content_digest = NULL`). Inspect committed state before deciding whether to send a new command. Never blindly re-run.",
            ],
            [
              '`StorageError` (`operation: "StaleEpochOrSequence"`, `phase: "BeforeCommit"`)',
              "`_heads` conditional update or `duties.claim`",
              "Another runner advanced `epoch` or `seq` (or purged and restarted the ID). The step did not commit. Reload or let the new owner handle it.",
            ],
            [
              '`StorageError` (`operation: "StaleProviderEpoch"`)',
              "`ProviderFence.install` or `ProviderFence.mutate` / `fence.current`",
              "A newer runner installed a higher `(epoch, startId)` at the external receiver. The downstream mutation rolled back. Drop this stale delivery.",
            ],
            [
              '`StorageError` (`operation: "ReplyUnavailable"`, `phase: "AfterCommit"`)',
              "Cluster `Apply` reply pruned or oversized",
              "The step may already have committed. Only retry a keyed command within `receiptTtlMs` with the exact original key and encoded bytes.",
            ],
            [
              '`StorageError` (`operation: "RecoveryScan"`, `phase: "Read"`)',
              "`RecoveryReadiness.awaitReady`",
              "Storage failed during the recovery scan. Fix connectivity or credentials and retry readiness before marking the runner healthy.",
            ],
            [
              '`StorageError` (`operation: "PostgresCheckpointExceedsMaxMessageSize"` / `"PostgresMessageExceedsMaxMessageSize"`)',
              "`Fields.checkSize` / `Duties.checkPayload`",
              "A checkpoint, duty, or row exceeds PostgreSQL client `maxMessageSize` (16 MiB default). `BeforeCommit` means nothing was saved. `Read` means a server with a higher limit wrote the row.",
            ],
            [
              '`StorageError` (`operation: "ReserveRequiresReadCommitted"`)',
              "`Heads.reserve` on PostgreSQL",
              "An enclosing external transaction used a stricter isolation level than `READ COMMITTED`. Start reservations outside non-read-committed transactions.",
            ],
            [
              '`StorageError` (`operation: "UnknownFormat"`)',
              "`checkFormat` against `_version` (`0x4D4F5401`)",
              "Prefix points at an incompatible or partial schema. Check `prefix` and `search_path` or open with the release that created it.",
            ],
            [
              "`JointTransactionRequiresSharedSqlClient` / `SqlRunnerStorageNeedsThreeConnections` / `SQLiteNamespaceCaseCollision`",
              "Storage / Cluster host boot",
              'Share one `SqlClient` layer across Storage and Cluster, give PostgreSQL `maxConnections >= 3` when `runnerStorage: "sql"`, and keep SQLite prefix casing consistent.',
            ],
            [
              "`CheckpointIncompatible` (`BeforeCommit`, `Read`, `Reply`)",
              "`Checkpoint.load` or cross-runner reply decode",
              "Stored manifest or codec does not match this release. `BeforeCommit`/`Read` changed nothing. `Reply` means the step committed on another runner and only decoding the reply failed. See [Versioning & Migrations](/docs/versioning-and-migrations/overview).",
            ],
            [
              "`InstanceParked`",
              "Root defect during engine-driven step",
              "Only roots park. Commands fail with `InstanceParked`, while `StatechartInspect` and `timeline` remain readable. Resolve via `StatechartOps` (`listParked`, `redriveParked`, `interruptParked`). See [Incidents & Parking](/docs/operations/incidents-and-parking).",
            ],
          ],
        },
      ],
    },
  ],
})
export const persistence: PublishedLesson = {
  lesson,
  examples: ["Crash before commit", "Crash after commit, before delivery"].map((title, i) => ({
    id: "approval-0" + (i + 1),
    lessonId: lesson.id,
    title: "Persistence & Recovery · " + title,
    summary:
      i === 0
        ? "Fork Pending after rollback and retry Approve."
        : "Recover Approved with a pending ReceiptRequested emit.",
    mode: "browser",
    filename: "approval.ts",
    chart: OrderChart,
    sourceCode:
      sources.approval +
      `

export const recovered = Effect.runSync(recoverApproval(${i === 1}))
if (recovered.recoveredSeq !== ${i + 1}) throw new Error("Unexpected recovery position")`,
  })),
}

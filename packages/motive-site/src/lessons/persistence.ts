import type { DocBlock } from "../contracts.js"
import { boundary, takeover } from "../demos/persistence/instruments.js"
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
  deck: "Ada approves `order-42`, but the reply never arrives. Crash the runner on either side of commit and follow the approval to the receipt ledger.",
  summary:
    "Trace a keyed command through SQL recovery, history pruning and a runner takeover. Check the saved decision separately from delivery.",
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
          "Did the order change? Did the ledger get its receipt? After a crash, the answer to the first question can be yes while the second is still open.",
        ),
        p(
          "Ada sends `Approve` for `order-42`. Her `approvalId` is the command’s `PrimaryKey`. The rule moves the order from `Pending` to `Approved` and emits `ReceiptRequested`.",
        ),
        excerpt(order, "export class Approve", "export const ReceiptRequested"),
        excerpt(order, "export class Pending", "export class Approved"),
        p("The rule declares the work. A registered handler writes to the ledger after commit."),
        moduleCode("order.ts", order),
      ],
    },
    {
      id: "sql-transaction",
      heading: "What commits together in one SQL transaction",
      blocks: [
        p(
          "`ClusterStatechartEngine.layerSingle()` runs the `Apply` handler with Effect Cluster’s `WithTransaction`. Cluster and SQL storage must share one `SqlClient` or setup fails with `JointTransactionRequiresSharedSqlClient`.",
        ),
        p(
          "Motive validates the command, runs the rules to rest and encodes the checkpoint and duties before commit. `Approved` is atomic, so the checkpoint stays `Running`. Only migrations and `Done`, `Error` or `Escalated` outcomes get a full frame decode check here. The worker decodes `ReceiptRequested` at delivery.",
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
              "`_park_incidents`, `_park_duties`",
              "Records the incident and failing duty when a root parks. Operator action later writes `_park_dispositions`.",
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
          "Ada’s runner computes `Approved` at `#2` and dies before commit. SQL rolls back to `Pending` at `#1`. At that moment there’s no `ReceiptRequested` duty and no receipt for `appr-order-42-v1`.",
        ),
        p(
          "Cluster persisted the `Apply` request separately. If a successor replays it first, Ada’s approval commits and Sam’s retry with the same key gets `Conflict`. If Sam’s retry reaches the decision first, Sam can approve the order.",
        ),
        p(
          "Fork the surviving snapshot with `Simulator.fromSnapshot`. Save the chart as `order.ts` beside these examples.",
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
          "This time SQL commits `Approved` at `#2`, the keyed command receipt and the pending emit together. The caller loses the reply. The ledger still has no row.",
        ),
        p(
          "Try both cuts in Playground [before commit](/playground?example=approval-01) and [after commit](/playground?example=approval-02).",
        ),
        boundary,
      ],
    },
    {
      id: "keeping-the-head",
      heading: "Step history retention and recovery",
      blocks: [
        p(
          "Set step history to None above. The successor reads `_heads` and unfinished `_duties` even with zero `_steps` rows. The presets compare separate runs of the same order, born 11 minutes before approval.",
        ),
        {
          _tag: "Table",
          headers: ["History", "`stepRetention`", "`redeliveryWindowMs`"],
          rows: [
            ["All", '`"all"`', "`600_000` (10 min). Both steps remain."],
            ["Recent", "`0`", "`600_000`. Only approval is recent enough."],
            ["None", "`0`", "`0`. No Activity pins history here."],
          ],
        },
        p(
          "SQL defaults to 100 steps and a ten-minute redelivery window. Both protect recent rows. An unsettled Activity also keeps every step from its arming sequence (`oldestActivitySeq`), even during retry backoff.",
        ),
        p(
          "Each `_steps` row holds a reverse delta (`undo_json`) for reading backward. The current checkpoint can reuse unchanged large fields by digest in `_head_fields` and store keyed family members separately in `_members`.",
        ),
        sub("The caller retries Approve"),
        p(
          "Receipts survive step pruning. A handled keyed send records the chart, instance, event address and key. A refusal leaves no receipt.",
        ),
        list(
          "Same key and canonical bytes. The `CommandReceipt` returns position `#2` without another duty.",
          "Same key, different bytes. Sam gets `Conflict` if Ada’s receipt is live.",
          "`receiptTtlMs` elapsed. A read can return `ReceiptExpired` as soon as `expires_at` passes. A writable lookup can then set `content_digest`, `position_seq` and `expires_at` to `NULL`, leaving a tombstone. By default receipts never expire.",
        ),
        sub("Inspect without starting a runner"),
        p(
          "Provide a read-only `SqlClient` to `StatechartInspect`. It reads existing tables without registering a chart or starting a runner.",
        ),
        excerpt(storage, "export const inspectOrders", "// Disposable"),
        p(
          "Use `bootDemo` only with a disposable local database. Its logging handler acknowledges the emit and lets the worker delete the duty without writing the ledger. For live orders, use an [idempotent receiver](/docs/run-and-observe/persistence-and-recovery#receiver-fences).",
        ),
        moduleCode("storage-and-recovery.ts", storage),
        sub("A successor runner boots"),
        p(
          "Register the chart and its real handlers on the same store. The successor advances the epoch when it reserves the head after taking the shard. `RecoveryReadiness.awaitReady` waits for a clean scan of current registrations and assigned shards.",
        ),
        p(
          "The scan schedules eligible work, including pending and previously claimed duties. Delivery can still be outstanding. The [SQLite restart example](/playground?example=recovery-readiness-01) holds the handler open so you can see the difference.",
        ),
        p(
          'SQLite serializes writes with `BEGIN IMMEDIATE`. On PostgreSQL 18.4 use `READ COMMITTED` and the same `maxMessageSize` on every runner and reader. With `runnerStorage: "sql"`, allow at least three connections for application work, lease renewal and wakeups.',
        ),
        sub("Before you purge"),
        p(
          "Stop incoming sends and rule out old retries before purging an ended tree or reusing an instance ID. Once duties and unanswered requests settle, `Purge.purgeEndedTree` deletes every command receipt, including permanent and unexpired keys.",
        ),
        p(
          "A replacement `order-42` gets a higher epoch and fresh `start_id` to fence old grants. Without the receipt, an old command can still run against the replacement. Only use `Purge.purgeExpiredReceiptTombstones` once old retries can no longer arrive.",
        ),
      ],
    },
    {
      id: "receiver-fences",
      heading: "Protect the receiver during takeover",
      blocks: [
        p(
          "Runner A claims the emit at epoch 1 and pauses just before the ledger insert. Its lease expires. Runner B reserves `order-42` at epoch 2 and reclaims the duty. When A wakes, it can still reach the ledger.",
        ),
        p(
          "Initialize `ProviderFence` on the receiver’s SQL client and pass the fence to Cluster. The new owner installs its grant there. `fence.current` checks the epoch and `start_id` in the same transaction as the write.",
        ),
        excerpt(receiver, "export const writeReceiptOnce", "export const fencedApprovalHost"),
        p(
          "B can also lose its acknowledgement after the insert. Even a valid grant can repeat a write. The unique constraint on `idempotencyKey` prevents a second insert. For Resource settlements, see [Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement).",
        ),
        moduleCode("receiver-fence.ts", receiver),
        takeover,
        p(
          "Cluster supplies `CurrentGrant` at activation. The full handler reads it with `Effect.serviceOption` and fails the attempt if the grant is missing or the write fails.",
        ),
      ],
    },
    {
      id: "one-chart-three-runtimes",
      heading: "One chart across three runtimes",
      blocks: [
        p(
          "Keep `OrderChart` and [choose an engine](/docs/run-and-observe/choose-an-engine) by what must survive. Memory lasts for one Effect scope. IndexedDB can survive a reload. Cluster with durable SQL can survive a runner loss.",
        ),
      ],
    },
    {
      id: "browser-sharedworker-and-idb",
      heading: "Resident SharedWorker and IndexedDB transactions",
      blocks: [
        p(
          "A [SharedWorker](/docs/run-and-observe/engines#worker) commits the head, retained step, duties and receipt in one IndexedDB transaction. On handoff, awaited keyed sends can retry. `StoreLost` stops retries. Unkeyed sends can report `GenerationOutcomeUnknown`.",
        ),
        moduleCode("worker.ts", worker),
      ],
    },
    {
      id: "server-views-and-causal-reads",
      heading: "Server-projected Views, revocation, and causal reads",
      blocks: [
        p(
          "Expose just the approval through a [View](/docs/views-and-rpc/overview). Pass `{ after: ack.position }` to `handle.read` to wait for at least the committed position. A configured `authorize` hook checks each eligible frame before duplicate suppression.",
        ),
        moduleCode("order-rpc.ts", rpc),
      ],
    },
    {
      id: "effect-ui-binding",
      heading: "Binding charts to effect/ui without duplicating state",
      blocks: [
        p(
          "A delivered refusal selects the `failure` branch of `ChartUI.render`, even if the result retains `previousSuccess`. During a transient reconnect, [Effect UI](/docs/effect-ui/overview) can show the last success with `waiting: true` for up to 30 seconds. Hide sensitive values while waiting.",
        ),
      ],
    },
    {
      id: "diagnostics",
      heading: "What to check after a failure",
      blocks: [
        p(
          "For `StorageError`, check `operation` and `phase` before retrying. A failure after commit can leave a saved approval behind.",
        ),
        {
          _tag: "Table",
          headers: ["Diagnostic or operation", "What to check"],
          rows: [
            [
              "`Conflict`",
              "The key already committed with a different `content_digest`. Retry the original bytes. Use a new key only for a new command.",
            ],
            [
              "`ReceiptExpired`",
              "The TTL elapsed or a tombstone remains. Check committed state before sending a new command, even if the digest is still present.",
            ],
            [
              "`StaleEpochOrSequence`",
              "The head or duty claim lost a race before commit. Reload `epoch` and `seq` or let the new owner proceed.",
            ],
            [
              "`StaleProviderEpoch`",
              "Stop the mutation. Check the installed grant before discarding work. A missing grant, any epoch mismatch or a different `start_id` blocks a write. Installation rejects older epochs and conflicting starts at the same epoch.",
            ],
            [
              "`ReplyUnavailable`",
              "Cluster lost the `Apply` reply or it exceeded the size limit. The step may have committed. Retry only with the original key and bytes within the receipt window.",
            ],
            [
              "`RecoveryScan`",
              "Storage failed during `awaitReady`. Check connectivity and credentials, then retry readiness before serving traffic.",
            ],
            [
              "`PostgresCheckpointExceedsMaxMessageSize` `PostgresMessageExceedsMaxMessageSize`",
              "Check PostgreSQL `maxMessageSize` (16 MiB by default). `BeforeCommit` means the write failed. For `Read`, compare the reader’s limit with the writer’s.",
            ],
            [
              "`ReserveRequiresReadCommitted`",
              "Run PostgreSQL reservations at `READ COMMITTED`. Check the enclosing transaction’s isolation level.",
            ],
            [
              "`UnknownFormat`",
              "Check `prefix` and `search_path` for a partial or incompatible schema. Open it with the release that created it.",
            ],
            [
              "`JointTransactionRequiresSharedSqlClient`",
              "Share one `SqlClient` Layer across storage and Cluster.",
            ],
            [
              "`SqlRunnerStorageNeedsThreeConnections`",
              'Give PostgreSQL `maxConnections >= 3` when `runnerStorage: "sql"`.',
            ],
            ["`SQLiteNamespaceCaseCollision`", "Keep SQLite prefix casing consistent across hosts."],
            [
              "`CheckpointIncompatible`",
              "Check [manifest and codec compatibility](/docs/versioning-and-migrations/overview). `BeforeCommit` and `Read` changed nothing. `Reply` means the step committed but the reply failed to decode.",
            ],
            [
              "`InstanceParked`",
              "Keyed sends check retained receipts first. A matching retry can replay while fresh commands fail. Read `StatechartInspect` or `timeline`, then [resolve the incident](/docs/operations/incidents-and-parking) with `StatechartOps`.",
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

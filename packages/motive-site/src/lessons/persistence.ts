import type { Snapshot } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { defineLesson, excerpt } from "./authoring.js"
import { Approved, OrderChart, draft, recover } from "./charts/approval.js"
import { action, evidence, experiment, readout, valueOf, type Execution } from "./runtime.js"
import { sources } from "./sources/persistence.js"

interface Checkpoint extends Execution {
  readonly proposal?: Snapshot.Frame
  readonly outbox: readonly string[]
}

const presets = [
  action("before", "Crash before commit", "preset"),
  action("after", "Crash after commit", "preset"),
]
const createRuntime = experiment<Checkpoint>(
  () => {
    const { snapshot, trace } = Effect.runSync(draft)
    return { snapshot, trace, outbox: [] }
  },
  (state) => {
    const { snapshot, proposal, outbox } = state
    const approved = snapshot.at(Approved)
    return evidence(state, presets, [
      readout("Proposed head", proposal ? "#" + proposal.seq : "None"),
      readout("Recovered head", "#" + snapshot.seq, "active"),
      readout("snapshot.at(Approved)", approved._tag, Option.isSome(approved) ? "ok" : "neutral"),
      readout("Outbox", outbox.join(", ") || "Empty"),
      readout("Surviving diary rows", state.trace.filter((entry) => entry.step?.committed).length),
    ])
  },
  (_, id) => Effect.runSync(recover(id === "after")),
)

const program = sources.approval
const shared = { program, presets, chart: OrderChart, createRuntime }
export const persistence = defineLesson({
  id: "run-and-observe/persistence-and-recovery",
  title: "Persistence & Recovery",
  examplePrefix: "approval",
  companionScenario: "send",
  deck: "See what survives when a worker crashes right before or right after an order approval commits.",
  summary:
    "Pick a crash point for the same Approve event. Each run forks a local simulator from the surviving checkpoint without needing a live database.",
  keywords: ["durability", "SQL", "crash", "commit", "outbox", "diary", "approval", "recovery"],
  symbols: [
    "Simulator.fromSnapshot",
    "ProviderFence",
    "RecoveryReadiness",
    "readiness.awaitReady",
    "stepRetention",
    "SqlClient",
  ],
  diagnostics: ["ReceiptExpired", "Conflict"],
  boundaryCards: [
    {
      title: "What commits in one transaction",
      columns: [
        {
          title: "Current head",
          items: ["Snapshot", "The active states and fields that recovery resumes from."],
        },
        {
          title: "Step history",
          items: ["Diary row", "The retained step record (when `stepRetention` is non-zero)."],
        },
        {
          title: "Pending work",
          items: ["Outbox rows", "The outgoing receipt request that still needs delivery."],
        },
      ],
      caption:
        "Atomic commit: with diary retention enabled, snapshot, diary row, and outbox rows become visible together or not at all.",
    },
  ],
  beats: [
    {
      ...shared,
      source: excerpt(program, "import", "// Model the transaction"),
      focus: ["on(Approve", "ReceiptRequested ="],
      title: "Crash before commit",
      body: "`Approve` computes a new snapshot and a `ReceiptRequested` outbox entry together. If the transaction fails before commit, recovery still sees `Pending` and an empty outbox.",
      note: "Notice that the proposed sequence is ahead of the recovered head while the outbox stays empty.",
    },
    {
      ...shared,
      source: excerpt(program, "// Model the transaction"),
      focus: ["const checkpoint", "Simulator.fromSnapshot", "outbox:"],
      title: "Crash after commit, before delivery",
      body: "Once the transaction commits, the next worker recovers `Approved` along with the pending `ReceiptRequested` outbox row. Because delivery can repeat after a lost acknowledgement, the downstream receiver should be idempotent.",
      note: "Switch between both presets to compare recovery from the same starting order.",
    },
  ],
  proseSections: [
    {
      id: "keeping-the-head",
      heading: "Step history retention and recovery",
      blocks: [
        {
          _tag: "Paragraph",
          text: "SQLite and PostgreSQL store small checkpoints in a single row. When a state holds large values alongside small fields, delta checkpointing reuses unchanged chunks across commits instead of rewriting the whole document on every transition.",
        },
        {
          _tag: "Paragraph",
          text: 'SQL `stepRetention` defaults to 100, and SQL also keeps at least `redeliveryWindowMs` (ten minutes by default) plus every step since the earliest still-active Activity armed. Set both numbers to `0` to keep only live Activity history, or set `stepRetention` to `"all"` to keep everything. Recovery uses the current checkpoint and outstanding duties even when the step history has been pruned.',
        },
      ],
    },
    {
      id: "receiver-fences",
      heading: "Protect the receiver during takeover",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A delayed runner can still reach an external service. Install the new grant at the sink and use `ProviderFence` to check its epoch in the same transaction as the write. Deduplicate repeated operations within that epoch.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Ready to serve",
          text: "Get `readiness` with `yield* RecoveryReadiness`. Its `awaitReady` effect waits for a successful scan of current local registrations and assignments. Delivery and cleanup can still be outstanding.",
        },
      ],
    },
    {
      id: "one-chart-three-runtimes",
      heading: "One chart across three runtimes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each runtime matches a different lifetime: a browser tab owns the live editor, a SharedWorker owns the pending offline outbox across tabs, and the server owns the committed receipt.",
        },
        {
          _tag: "Table",
          headers: ["Runtime", "Package", "Storage & Recovery", "Primary Role"],
          rows: [
            [
              "Memory",
              "`@radiantops/motive`",
              "In-process, scoped lifetime",
              "Unit tests, Simulator, tab-local ephemeral charts",
            ],
            [
              "Browser Worker",
              "`@radiantops/motive-browser`",
              "IndexedDB + Web Locks SharedWorker",
              "Cross-tab drafts, offline queues, reload-safe Workbench",
            ],
            [
              "Effect Cluster",
              "`@radiantops/motive-cluster`",
              "Shared `SqlClient` (SQLite or PostgreSQL) and `TimelySqlMessageStorage`",
              "Server workflows, child trees, durable timers, crash recovery",
            ],
          ],
        },
      ],
    },
    {
      id: "browser-sharedworker-and-idb",
      heading: "Resident SharedWorker and IndexedDB transactions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Run one active worker generation in a `SharedWorker` backed by `IndexedDbStorage`. Each commit writes the checkpoint, step, outbox, and receipt in one IndexedDB transaction. Tabs connect with `BrowserStatechartClient.layerResident` without repeating the worker’s chart registrations.",
        },
        {
          _tag: "Paragraph",
          text: "IndexedDB calls its diary limit `retention`. Like SQL `stepRetention`, it defaults to `100`. Set it to `0` to skip new step rows or `Infinity` to keep them all.",
        },
        {
          _tag: "Code",
          filename: "worker.ts",
          language: "ts",
          caption:
            "Save the Ticket example from Playground as `ticket.ts` and register `TicketChart` in a SharedWorker. `runResident` derives the Web Lock name automatically from `database` and `namespace` (keep an explicit `lockName` only across rolling updates from an older worker that already set one).",
          code: `import {
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { TicketChart } from "./ticket.js"

declare const self: SharedWorkerHostLike

const storage = IndexedDbStorage.layer({
  database: "motive-app",
  namespace: "desk",
  durability: "strict",
})

export const generation = BrowserStatechartEngine.layer(
  Layer.mergeAll(TicketChart.toLayer()),
  { beforeReady: Effect.void },
).pipe(Layer.provideMerge(storage))

Effect.runFork(
  runResident(generation, {
    worker: self,
    locks: navigator.locks,
  }),
)`,
        },
        {
          _tag: "Paragraph",
          text: "`runResident` holds a Web Lock until the worker exits, serializing succession across reloads. Open tabs detect worker loss and reconnect automatically:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Normal handoff",
              detail:
                "Reads, `start`, and awaited keyed sends retry safely against the next worker while receipts remain in IndexedDB.",
            },
            {
              lead: "`StoreLost`",
              detail:
                "If browser storage was cleared, the client stops retrying so a missing receipt cannot duplicate an earlier command.",
            },
            {
              lead: "`GenerationOutcomeUnknown`",
              detail:
                "Unkeyed sends and interrupts report an unknown outcome because the previous worker may already have committed them.",
            },
          ],
        },
      ],
    },
    {
      id: "server-views-and-causal-reads",
      heading: "Server-projected Views, revocation, and causal reads",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A ticket banner only needs two fields. Declare them with `View.make(chart).withView(...)` and expose the result through `ViewRpc`. When you supply a view’s authorize hook, the server checks each eligible frame before projection, even when it suppresses a duplicate value. A handled send returns a receipt position for the next read.",
        },
        {
          _tag: "Code",
          filename: "ticket-rpc.ts",
          language: "ts",
          caption:
            "The `after` option ensures the projected read includes at least the position of this write.",
          code: `import { View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Effect, Schema } from "effect"
import { Assign, TicketChart, banner } from "./ticket.js"

const BannerSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  who: Schema.NonEmptyString,
})

export const TicketSurface = View.make(TicketChart)
  .withView("banner", banner, {
    schema: BannerSchema,
    error: Schema.Never,
  })
  .withSend(Assign)

export const TicketRpc = ViewRpc.make(TicketSurface)

// On any remote client handle after a write:
export const assignAndRead = (
  handle: ReturnType<typeof TicketRpc.client>,
) =>
  Effect.gen(function* () {
    const ack = yield* handle.send.Assign({
      assignee: "Ada Chen",
    })
    // Read at or beyond the acknowledged position.
    return yield* handle.read("banner", {
      after: ack.position,
    })
  })`,
        },
      ],
    },
    {
      id: "effect-ui-binding",
      heading: "Binding charts to effect/ui without duplicating state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`ChartUI.view` from `@radiantops/motive-ui-effect` gives `effect/ui` a view of the chart. It uses `model: Schema.Null` and `restore: false` so Back cannot restore an old chart snapshot. Match `initial`, `failure`, `absent`, and `present` with `ChartUI.render`. A failure after authorization changes must hide any earlier value.",
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "Retry the original command",
          text: "Keep the original bytes and `PrimaryKey`. Different bytes under the same key can produce `Conflict`. A retired receipt can produce `ReceiptExpired`. Neither answer creates a second append.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Simulate a crash before the commit finishes.",
      expected: "The proposed sequence is ahead of the recovered head and the outbox stays empty.",
      check: (s) => valueOf(s, "Proposed head") === "#" + (s.seq + 1) && valueOf(s, "Outbox") === "Empty",
    },
    {
      beatId: "beat-2",
      prompt: "Simulate a crash after commit, before receipt delivery.",
      expected: "`Approved` and `ReceiptRequested` both survive recovery.",
      check: (s) =>
        valueOf(s, "snapshot.at(Approved)") === "Some" && valueOf(s, "Outbox") === "ReceiptRequested",
    },
  ],
})

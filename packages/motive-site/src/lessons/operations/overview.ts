import { triageConsole, policyGate } from "../../demos/OperationsExplorables.js"
import { defineLesson } from "../authoring.js"

export const operationsOverview = defineLesson({
  id: "operations/overview",
  title: "Operations",
  pageLayout: "hub",
  examplePrefix: "operations-overview",
  deck: "Triage stuck or failing Motive deployments with cold storage reads, separate read-only inspection from operator mutations, enforce authorization and incident redaction, and jump straight to the right recovery runbook.",
  summary:
    "Tell a parked root apart from an exhausted outbox, a pending timer, a version mismatch, or a lost keyed reply. Wire StatechartInspect, InspectRpc, StatechartOps, and OpsRpc with fail-closed authorization and incident redaction, and clear stranded migrations or ended trees safely.",
  keywords: [
    "operations",
    "runbook",
    "triage",
    "StatechartInspect",
    "InspectRpc",
    "StatechartOps",
    "OpsRpc",
    "authorization",
    "redaction",
    "outbox",
    "timers",
    "migrations",
    "purge",
  ],
  symbols: [
    "StatechartInspect.layerWith",
    "InspectRpc.toLayer",
    "StatechartEngine.StatechartOps",
    "OpsRpc.toLayer",
    "makeOps",
    "layerOpsHttpApi",
    "ops.listParked",
    "ops.incident",
    "ops.disposition",
    "ops.redriveParked",
    "ops.interruptParked",
    "ops.redriveOutbox",
    "TimelySqlMessageStorage.layerWith",
    "Migration.readsMessages",
    "StatechartMigration.recoverOrphaned",
    "StatechartMigration.abort",
    "Purge.purgeEndedTree",
    "Purge.purgeExpiredReceiptTombstones",
  ],
  diagnostics: [
    "InstanceParked",
    "AccessDenied",
    "ParkIncidentConflict",
    "CheckpointIncompatible",
    "Conflict",
    "ReceiptExpired",
    "GenerationOutcomeUnknown",
    "TreeInstanceStillRunning",
    "TreeHasPendingDuties",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "first-five-minutes",
      heading: "1. First five minutes: tell stuck symptoms apart",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When something looks stuck or failing in production at 2 AM, resist calling an engine read or retrying a mutation first. Start with a cold read against `StatechartInspect` (or `InspectRpc`) using a read-only database role. It reads persisted heads, outbox rows, steps, and park entries without waking any entity, acquiring a shard, or mutating a single row.",
        },
        {
          _tag: "Paragraph",
          text: "Five symptoms cover almost every production alert, and each one leaves a distinct signature in storage:",
        },
        {
          _tag: "Table",
          headers: ["Symptom", "Cold-read signature", "Safe first action", "Deep dive"],
          rows: [
            [
              "Parked root",
              '`headCheckpoint` shows `status: "parked"` with an `incidentId`; ordinary client reads and sends fail with `InstanceParked`.',
              "Read `ops.listParked` and `ops.incident`. Fix the root handler or add `on(Child.Defect)`, then call `ops.redriveParked` or `ops.interruptParked` with the exact `expectedIncidentId` and a fresh `requestId`.",
              "[Incidents & Parking](/docs/operations/incidents-and-parking)",
            ],
            [
              "Jammed or exhausted outbox",
              "`headCheckpoint` is still `running` (or already terminal) and `listParked` is empty, while `outboxPending` lists `pending`, `delivering`, or `exhausted` outbound rows with `lastError`.",
              "Page `outboxPending` with the composite `(seq, actionIndex)` cursor, fix the downstream webhook or provider sink, and reopen only the affected outbound row IDs with `ops.redriveOutbox(chartName, instanceId, rowIds)`.",
              "[Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance) and [.emit](/docs/side-effects/emit)",
            ],
            [
              "Stuck timer or late wake",
              "`headCheckpoint` is `running` with no park incident. While armed in durable storage, `outboxPending` retains a `pending` `Timer` duty carrying `nextDeliverAt` (that row disappears once the owning state exits).",
              "Read `steps` and `outboxPending` (or `snapshot.timers`) to confirm the owning state did not already exit and remove the timer. If the `Timer` duty is still `pending` past `nextDeliverAt`, check runner health and `TimelySqlMessageStorage` deadline rediscovery (or tab visibility in browser workers). Do not pass a `Timer` duty ID to `ops.redriveOutbox`: timer rows are ineligible for outbox redrive.",
              "[Timers and arm](/docs/time/timers-and-arm) and [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
            ],
            [
              "Version or codec mismatch",
              'Reads or replies fail with `CheckpointIncompatible` (`phase: "BeforeCommit" | "Read" | "Reply"`), cross-machine messages back up retrying with backoff up to 1 minute, or a rollout left open migration fences.',
              "Check `Migration.Lineage` (`readsMessagesFrom`), `openFences`, and `findMigrationReceipt`. Deploy a compatible reader, run `StatechartMigration.migrateTree`, or clear expired epochs with `recoverOrphaned` or `abort`.",
              "[Versioning & Migrations](/docs/versioning-and-migrations/overview) and [Migrations](/docs/versioning-and-migrations/migrations)",
            ],
            [
              "Lost client reply or uncertain write",
              'A caller timed out, hit `StorageError` with `phase: "AfterCommit" | "Unknown"`, or saw `GenerationOutcomeUnknown` after a browser worker swap.',
              "For keyed events, retry the exact event address, `PrimaryKey`, and encoded payload inside receipt retention (`Conflict` means changed bytes, `ReceiptExpired` means past cutoff). For unkeyed sends, inspect `headCheckpoint` and `steps` before retrying.",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine) and [Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Do not reach for redriveParked when a state machine is still running",
          text: "An exhausted `emit` notification, a delayed timer, or a backing-up downstream webhook never parks an instance. Calling `ops.redriveParked` only resolves a parked root incident. Check `headCheckpoint.status` and `outboxPending` (watching duty `kind` and `status`) so you act on the actual lane that stalled, and reserve `ops.redriveOutbox` for eligible outbound rows rather than `Timer` duties.",
        },
        triageConsole,
      ],
    },
    {
      id: "wiring-operator-surfaces",
      heading: "2. Wiring up operator APIs and RPCs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep customer traffic, read-only diagnostics, and mutating operator actions on three separate surfaces with separate credentials. Customer traffic should only ever see declared views and accepted commands through `ViewRpc.make(surface)` or `ViewHttpApi.make(surface)` (see [Views & RPC](/docs/views-and-rpc/overview)). Internal tooling gets two dedicated operator layers from `@radiantops/motive-rpc`:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`StatechartInspect` and `InspectRpc.toLayer` (read-only triage).",
              detail:
                "Construct `StatechartInspect.layerWith({ prefix })` over a read-only SQL connection. It runs zero DDL, registers no state machines, and never wakes a cluster entity. Expose its six projections (`headCheckpoint`, `members`, `steps`, `outboxPending`, `instancesByStatus`, `parkJournal`) with `InspectRpc.toLayer(StatechartInspect, allowRead)`.",
            },
            {
              lead: "`StatechartEngine.StatechartOps` and `OpsRpc.toLayer` (privileged recovery).",
              detail:
                "Bind `OpsRpc.toLayer(policy, delivery?)` against your engine host to serve `StatechartOps/listParked`, `disposition`, `incident`, `redriveParked`, `interruptParked`, and opt-in `redriveOutbox`. If your admin console prefers unary JSON endpoints, mount `makeOps(chart).toLayer(policy)` or `layerOpsHttpApi(chart, policy)` from `@radiantops/motive-rpc/http` under `/statecharts/<chart>/ops/*`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Verify the caller at your auth boundary, scope every policy hook to the intended state machine, and separate read-only inspection from mutating operator calls:",
        },
        {
          _tag: "Code",
          filename: "operator-rpc.ts",
          language: "ts",
          expand: true,
          code: `import { AccessDenied, InspectRpc, OpsRpc } from "@radiantops/motive-rpc"
import type { Engine } from "@radiantops/motive/driver"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Context, Effect, Layer } from "effect"

type Role = "viewer" | "operator" | "admin"
interface OperatorSession {
  readonly role: Role
  readonly allowedCharts: ReadonlySet<string>
}

export class OperatorAuth extends Context.Service<
  OperatorAuth,
  {
    readonly verify: (
      headers: Readonly<Record<string, string>>,
    ) => Effect.Effect<OperatorSession, AccessDenied>
  }
>()("ops/OperatorAuth") {}

const ORDER_CHART = "Order"

const authorizeOrder = (
  headers: Readonly<Record<string, string>>,
  chartName: string,
  allowedRoles: readonly Role[],
) =>
  Effect.gen(function* () {
    const auth = yield* OperatorAuth
    const session = yield* auth.verify(headers)
    if (
      chartName !== ORDER_CHART ||
      !session.allowedCharts.has(chartName) ||
      !allowedRoles.includes(session.role)
    ) {
      return yield* new AccessDenied()
    }
    return session
  })

const readOnlyOps = new Set(["listParked", "disposition", "incident"])

const chartOf = (request: OpsRpc.Request) =>
  "target" in request ? request.target.chartName : request.chartName

const redactForRole = (
  record: Engine.Incident,
  role: Role,
): Engine.Incident => ({
  ...record,
  cause: record.cause.map(({ kind, index }) => ({ kind, index })),
  duties: record.duties.map((duty) => ({
    ...duty,
    destination: role === "admin" ? duty.destination : "[redacted]",
  })),
})

export const inspectHandlers = InspectRpc.toLayer(
  StatechartInspect,
  (request, headers) =>
    authorizeOrder(headers, request.payload.chartName, ["admin"]).pipe(
      Effect.as(true),
    ),
)

export const opsHandlers = OpsRpc.toLayer(
  {
    authorize: (request, headers) => {
      const roles: readonly Role[] = readOnlyOps.has(request.operation)
        ? ["viewer", "operator", "admin"]
        : ["operator", "admin"]
      return authorizeOrder(headers, chartOf(request), roles).pipe(
        Effect.as(true),
      )
    },
    authorizeRow: (request, headers) => {
      const roles: readonly Role[] =
        request.operation === "redriveOutbox"
          ? ["admin"]
          : ["operator", "admin"]
      return authorizeOrder(headers, request.target.chartName, roles).pipe(
        Effect.as(true),
      )
    },
    // Required before StatechartOps/incident serves any record.
    redactIncident: (record, headers) =>
      authorizeOrder(headers, record.target.chartName, [
        "viewer",
        "operator",
        "admin",
      ]).pipe(Effect.map((session) => redactForRole(record, session.role))),
  },
  // Omit this second argument to disable redriveOutbox completely.
  // Pass "engine" for engine-verified row ownership, or { inspect, mailbox }.
  "engine",
)

export const operatorRpcLayer = Layer.mergeAll(inspectHandlers, opsHandlers)`,
        },
        {
          _tag: "Paragraph",
          text: 'Notice the second argument to `OpsRpc.toLayer`. Leaving `delivery` omitted disables `StatechartOps/redriveOutbox` completely (`AccessDenied`), which is the right default when you only want park resolution exposed. Passing `"engine"` lets the durable engine verify row ownership and eligibility while holding the target, draining due outbound duties without stealing an active claim, resurrecting a deleted row, or redriving a `Timer` duty. Passing `{ inspect, mailbox }` adds a preliminary `outboxPending` check before waking the target. On `StatechartEngine.layerMemory`, `redriveOutbox` is a no-op.',
        },
      ],
    },
    {
      id: "locking-down-access-and-redaction",
      heading: "3. Locking down operator access, row scope, and incident redaction",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Operator APIs touch retained state history, incident metadata, and delivery queues that customers must never see. `OpsRpc` enforces request authorization, per-row checks, and incident redaction; `InspectRpc` has only its request authorization hook. Across these surfaces, Motive applies five fail-closed boundaries:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Policy errors and throws always fail closed.",
              detail:
                "Returning `false`, failing with `AccessDenied`, or throwing an unexpected exception inside `authorize`, `authorizeRow`, or `redactIncident` all collapse into `AccessDenied`. The server logs the exception internally and never sends raw stack traces over RPC.",
            },
            {
              lead: "Separate request authorization from per-row checks.",
              detail:
                "`authorize` runs once per request against the operation and target. `authorizeRow` runs once for each explicitly supplied `dutyId` on `redriveParked` or each `rowId` on `redriveOutbox`. An unnamed outbox wake (`rowIds` omitted) skips `authorizeRow`, so `authorize` must enforce target wake authority on its own. Through durable `OpsRpc`, unavailable outbound rows (another state machine's row, a deleted or already delivered row, or a non-outbound `Timer` duty) return `AccessDenied` so callers cannot probe foreign IDs. On `redriveParked`, an authorized call with a nonexistent `dutyId` returns `ParkIncidentConflict`.",
            },
            {
              lead: "Cross-instance error disclosure requires a second check.",
              detail:
                "If `redriveParked` or `interruptParked` fails with an error naming a different state machine (such as a parked ancestor that must be resolved first), `OpsRpc` calls `authorize` again against that named target before forwarding the error. If the caller lacks permission there, `OpsRpc` returns `AccessDenied` instead.",
            },
            {
              lead: "`StatechartOps/incident` is disabled until you supply `redactIncident`.",
              detail:
                "Omitting `redactIncident` causes every `incident` lookup to fail closed with `AccessDenied` before touching the engine. When supplied, `OpsRpc` runs `redactIncident` on the results of `incident` and on every row returned by `listParked`, re-validates each result against `Engine.Incident` (stripping undeclared fields even over in-memory RPC), and refuses any response that altered `target` or `incidentId`. Redaction applies to `OpsRpc` incident responses only; restrict `InspectRpc` callers separately because `parkJournal` and `steps` return unredacted stored records.",
            },
            {
              lead: "Separate RPC redaction from storage and log hygiene.",
              detail:
                "`Engine.Incident.cause` stores payload-free `Engine.Evidence` (`kind`, `index`, `operation`). In `v0.1.3`, Cluster parking logs include only incident coordinates by default. Logging the original exception is opt-in. Retained `steps` rows, transport payloads, and `<clusterPrefix>_messages` can still contain state fields or raw Activity defects unless you lock down database roles and sanitize vendor errors at the Activity boundary. See [Incidents & Parking](/docs/operations/incidents-and-parking#sanitizing-boundaries) and [Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing).",
            },
          ],
        },
        policyGate,
      ],
    },
    {
      id: "migrations-fences-and-purge",
      heading: "4. Stranded migrations, open fences, and purging ended trees",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Three operational tasks sit outside day-to-day incident parking: clearing stranded migrations, purging finished instance trees, and pruning expired receipt tombstones.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Inspecting and clearing stranded migrations.",
              detail:
                "When a tree migration stops mid-flight, check open fences with `openFences(db, targets)` from `@radiantops/motive-storage` and check which children already committed via `StatechartMigration.listReceiptsByEpoch` or `findMigrationReceipt`. Call `StatechartMigration.recoverOrphaned` to clean up expired migrations, or `StatechartMigration.abort({ epoch })` to release remaining open fences without rolling back leaves that already committed. For live upgrades and manifest lineage checks, see [Versioning & Migrations](/docs/versioning-and-migrations/overview) and [Migrations](/docs/versioning-and-migrations/migrations).",
            },
            {
              lead: "Purging finished instance trees.",
              detail:
                "`Purge.purgeEndedTree(db, { chartName, instanceId })` locks the entire root-to-descendant tree in one SQL transaction and removes its heads, steps, receipts, park records, ledgers, births, fences, and Cluster messages. An absent root returns zero counts (`purgedInstances: 0`) rather than failing. When the root exists, purge refuses any tree with a missing descendant head (`TreeInstanceNotEnded`), a running state machine (`TreeInstanceStillRunning`), an unresolved park incident (`TreeInstanceParked`), pending outbox rows (`TreeHasPendingDuties`), open Resource publications, grants, or preparations, open migration fences (`OpenMigrationFence`), or unfinished `Apply` messages (`TreeHasUnfinishedMessages`).",
            },
            {
              lead: "Pruning expired receipt tombstones.",
              detail:
                "`Purge.purgeExpiredReceiptTombstones(db, { chartName?, beforeMs, limit? })` removes expired command receipt keys in bounded batches (up to 10,000 per call). Keep `beforeMs` strictly older than any possible client retry window; once a tombstone is removed, a replayed command key is accepted as a brand new command.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "maintenance.ts",
          language: "ts",
          code: `import {
  Purge,
  StatechartStorage,
  openFences,
} from "@radiantops/motive-storage"
import { Clock, Effect } from "effect"

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

export const retireCompletedOrder = (instanceId: string) =>
  Effect.gen(function* () {
    const { db } = yield* StatechartStorage
    const target = { chartName: "Order", instanceId }

    // Confirm no migration fence is open before attempting retirement.
    const fences = yield* openFences(db, [target])
    if (fences.length > 0) {
      return { _tag: "MigrationInFlight" as const, fences }
    }

    // Absent roots return zero counts; missing descendants fail typed.
    const purged = yield* Purge.purgeEndedTree(db, target)
    if (purged.purgedInstances === 0) {
      return { _tag: "NotFound" as const, target }
    }

    // Prune expired tombstones older than your longest client retry window.
    const beforeMs = (yield* Clock.currentTimeMillis) - SEVEN_DAYS_MS
    const prunedReceipts = yield* Purge.purgeExpiredReceiptTombstones(db, {
      chartName: "Order",
      beforeMs,
      limit: 1000,
    })

    return { _tag: "Retired" as const, purged, prunedReceipts }
  })`,
        },
      ],
    },
    {
      id: "where-to-go-next",
      heading: "5. Related guides",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Continue into the dedicated operational and observability guides:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "[Incidents & Parking](/docs/operations/incidents-and-parking):",
              detail:
                "Child defect escalation vs. `on(Child.Defect)`, what `InstanceParked` blocks, FIFO held-delivery draining, `redriveParked` vs. `interruptParked`, and Activity boundary sanitization.",
            },
            {
              lead: "[Inspect an Instance](/docs/observability/inspect-an-instance):",
              detail:
                "Match every caller privilege and debugging question to the narrowest reader (`View`, `client.snapshot`, `client.timeline`, `StatechartInspect`, `resourceLedger`, `StatechartOps`) and decode every empty result or read error.",
            },
            {
              lead: "[Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance):",
              detail:
                "Read SQL and IndexedDB checkpoints without waking entities, page multi-action commits in `outboxPending` with `(seq, actionIndex)` cursors, and align rows with exported diagram artifacts.",
            },
            {
              lead: "[Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing):",
              detail:
                "Follow timer firings and follow-up commits back to `ExternalAdmission` and `CommittedIntent`, and separate ambient OpenTelemetry correlation from durable provenance.",
            },
            {
              lead: "[Explorer](/docs/observability/explorer):",
              detail:
                "Pin historical steps in the interactive Workbench and fork side-effect-free `Simulator` branches to reproduce a decision without touching live handlers.",
            },
            {
              lead: "[Versioning & Migrations](/docs/versioning-and-migrations/overview) and [Migrations](/docs/versioning-and-migrations/migrations):",
              detail:
                "Compare compiled manifests and `readsMessagesFrom` compatibility, restore destination state without replaying entry actions, and run fenced tree migrations with `migrateTree`.",
            },
            {
              lead: "[Views & RPC](/docs/views-and-rpc/overview):",
              detail:
                "Serve authorized customer views over WebSocket, HTTP NDJSON, or unary HTTP alongside `InspectRpc` and `OpsRpc`, and confirm writes with causal `after: receipt.position` reads.",
            },
            {
              lead: "[Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery) and [Choose an Engine](/docs/run-and-observe/choose-an-engine):",
              detail:
                "Database transaction boundaries, `TimelySqlMessageStorage` timer wakeups, `ProviderFence` epochs, and safe retries after lost replies or shard handoffs.",
            },
            {
              lead: "[Infrastructure as Effects](/docs/deployment/overview):",
              detail:
                "Production host wiring with `@radiantops/motive-alchemy`, single `SqlClient` architecture, vault-backed credentials, and deploying a read-only Workbench.",
            },
          ],
        },
      ],
    },
  ],
})

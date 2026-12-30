import { coldReadInspector, coherenceGuard } from "../../demos/CommittedInspectionExplorables.js"
import { defineLesson } from "../authoring.js"

export const committedInspection = defineLesson({
  id: "observability/committed-inspection-and-provenance",
  title: "Committed Inspection & Provenance",
  pageLayout: "reference",
  examplePrefix: "committed-inspection-and-provenance",
  deck: "Query SQL and IndexedDB tables directly without waking idle state machines or registering every chart, page multi-action commits with composite cursors, and keep diagram artifacts coherent with live rows across concurrent writes.",
  summary:
    "Read committed checkpoints, members, steps, outbox duties, fleet status listings, and park journals via `StatechartInspect`, `BrowserInspect`, and `InspectRpc`, then reconstruct and validate UI views with `ReadModel` when builds or concurrent commits drift.",
  keywords: ["SQL", "IndexedDB", "artifact", "cursor", "history", "outbox", "provenance"],
  symbols: [
    "StatechartInspect",
    "StatechartInspect.layerWith",
    "BrowserInspect",
    "IndexedDbInspect.portable",
    "InspectRpc.group",
    "InspectRpc.toLayer",
    "ReadModel.exportStatechart",
    "ReadModel.decodeStatechart",
    "ReadModel.projectStatechart",
    "ReadModel.inspectSteps",
    "ReadModel.projectInspection",
  ],
  diagnostics: ["ReadModelProjectionError", "StorageError", "AccessDenied"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "cold-read",
      heading: "Read committed tables without waking instances or registering charts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you are building an admin dashboard, an audit query, or a custom inspector over persisted Motive tables, do not go through `StatechartClient` or `Engine.Driver`. Both of those paths expect the chart definition to be registered in the calling process, and on Effect Cluster a live read wakes an idle entity on a runner.",
        },
        {
          _tag: "Paragraph",
          text: "Motive separates cold storage inspection into a read-only layer that reads persisted rows directly and leaves every application payload encoded as JSON. You never register the state machine, you never supply codec services from the release that saved it, and you never wake an entity (`Wakes: 0`).",
        },
        {
          _tag: "Paragraph",
          text: "Two backend services implement the same six projections with two small differences at the boundary:",
        },
        {
          _tag: "Table",
          headers: [
            "Surface",
            "Package",
            "How you provide it",
            "`headCheckpoint` return type",
            "Error channel",
          ],
          rows: [
            [
              "`StatechartInspect`",
              "`@radiantops/motive-storage`",
              '`StatechartInspect.layerWith({ prefix })` (default prefix `"statechart"`) over a `SqlClient`',
              "`Effect<Inspection.Head | undefined, Engine.StorageError>`",
              '`Engine.StorageError` (`phase: "Read"`)',
            ],
            [
              "`BrowserInspect`",
              "`@radiantops/motive-browser`",
              "`IndexedDbStorage.layer(...)` in a worker/store, or `BrowserStatechartClient.layerResident(...)` in a tab",
              "`Effect<Option.Option<InspectHead>, BrowserInspectError>`",
              "`StorageError | GenerationProtocolFailure | RequestCapacityExceeded`",
            ],
            [
              "`InspectRpc`",
              "`@radiantops/motive-rpc`",
              "`InspectRpc.toLayer(inspect, authorize)` over any structural `InspectRpc.Reader`",
              "`Effect<Inspection.Head | undefined, Engine.StorageError | AccessDenied>`",
              "`Engine.StorageError | AccessDenied`",
            ],
          ],
        },
        { _tag: "Paragraph", text: "A few runtime details matter when you wire these up in production:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Read-only SQL role safe.",
              detail:
                "`StatechartInspect.layerWith({ prefix })` runs no DDL, runs no migrations, takes no row locks, and talks to no Cluster shard. On PostgreSQL, standalone `StatechartInspect` executes statements as `.unprepared` so a fallback `search_path` schema cannot pin a stale prepared plan if a writer later creates tables in a nearer schema. On SQLite, the first read verifies the namespace spelling (guarding against case-insensitive namespace collisions) and checks the storage format version so older `duties` tables still decode cleanly.",
            },
            {
              lead: "Unborn reservations stay invisible.",
              detail:
                "Both backends treat a missing row and a reserved unborn placeholder (`seq === 0`) identically: SQL returns `undefined` and `BrowserInspect` returns `Option.none()`. `instancesByStatus` filters `seq > 0` for the same reason.",
            },
            {
              lead: "Read-only IndexedDB snapshots.",
              detail:
                'Each `BrowserInspect` call opens a single `"readonly"` IndexedDB transaction over only the object stores that projection touches (`heads`, `members`, `steps`, `duties`, or `park_incidents`). If you want to serve a browser store behind `InspectRpc`, wrap it with `IndexedDbInspect.portable(reader)`: it unwraps `headCheckpoint` via `Option.getOrUndefined` and maps `GenerationProtocolFailure` and `RequestCapacityExceeded` into `Engine.StorageError` (`phase: "Read"`).',
            },
            {
              lead: "Operator authorization boundary.",
              detail:
                "`InspectRpc.Reader` is structural on purpose so browser clients can import `InspectRpc.group` without pulling in a SQL driver or Node adapter. Every RPC in `InspectRpc.toLayer(inspect, authorize)` passes `{ operation, payload }` and request `headers` to `authorize` before touching storage. Returning `false`, failing with `new AccessDenied()`, or throwing inside `authorize` all return `AccessDenied` without disclosing whether the instance exists. Any unexpected defect inside the reader is logged server-side and returned as a sanitized `Engine.StorageError`.",
            },
          ],
        },
        {
          _tag: "Callout",
          title:
            "Treat `StatechartInspect`, `BrowserInspect`, and `InspectRpc` as internal operator surfaces.",
          text: "Retained `head`, `members`, `steps`, `outboxPending` payloads, and `parkJournal` causes can contain private state fields that no customer `View` exposes. For user-facing reads, see [Inspect an Instance](/docs/observability/inspect-an-instance).",
          tone: "warning",
        },
        {
          _tag: "Code",
          filename: "sql-cold-inspect.ts",
          language: "ts",
          expand: false,
          code: `import type { InspectRpc } from "@radiantops/motive-rpc"
import { StatechartInspect } from "@radiantops/motive-storage"
import type { Head, Job, MemberRow, Step } from "@radiantops/motive-storage"
import type { Engine, Inspection } from "@radiantops/motive/driver"
import { Effect } from "effect"

export const inspectLayer = StatechartInspect.layerWith({ prefix: "orders" })

export interface OrderAuditReport {
  readonly head: Head | undefined
  readonly members: readonly MemberRow[]
  readonly steps: readonly Step[]
  readonly pendingDuties: readonly Job[]
  readonly exhaustedDuties: readonly Job[]
  readonly parkedFleet: readonly Inspection.InstanceSummary[]
  readonly incidents: readonly Inspection.ParkEntry[]
}

const drainOutbox = (
  inspect: Pick<InspectRpc.Reader, "outboxPending">,
  target: { readonly chartName: string; readonly instanceId: string },
): Effect.Effect<readonly Job[], Engine.StorageError> =>
  Effect.gen(function* () {
    const collected: Job[] = []
    let after: readonly [number, number] | undefined
    while (true) {
      const page = yield* inspect.outboxPending({
        ...target,
        ...(after !== undefined ? { after } : {}),
        limit: 1,
      })
      if (page.length === 0) break
      collected.push(...page)
      const last = page[page.length - 1]
      if (last === undefined) break
      // Advance by (seq, actionIndex) so actionIndex 1 inside the same commit is never skipped.
      after = [last.seq, last.actionIndex]
    }
    return collected
  })

export const auditFulfillmentOrder = (
  instanceId: string,
): Effect.Effect<OrderAuditReport, Engine.StorageError, StatechartInspect> =>
  Effect.gen(function* () {
    const inspect = yield* StatechartInspect
    const target = { chartName: "Fulfillment", instanceId }

    // Safe with a read-only SQL role: zero DDL, zero chart registrations, zero entity wakes.
    const head = yield* inspect.headCheckpoint(target)
    const members = yield* inspect.members(target)
    const steps =
      head !== undefined
        ? yield* inspect.steps({ ...target, fromSeq: 1, toSeq: head.seq, limit: 100 })
        : []

    // Includes pending, delivering, and exhausted rows in (seq, actionIndex) order.
    const pendingDuties = yield* drainOutbox(inspect, target)
    const exhaustedDuties = pendingDuties.filter((duty) => duty.status === "exhausted")

    // Fleet status and park journal page with exclusive TimeCursor tuples.
    const firstFleetPage = yield* inspect.instancesByStatus({
      chartName: target.chartName,
      status: "parked",
      limit: 50,
    })
    const lastSummary = firstFleetPage[firstFleetPage.length - 1]
    const nextFleetPage =
      lastSummary !== undefined
        ? yield* inspect.instancesByStatus({
            chartName: target.chartName,
            status: "parked",
            after: [lastSummary.updatedAt, lastSummary.instanceId],
            limit: 50,
          })
        : []

    const incidents = yield* inspect.parkJournal({ ...target, limit: 25 })

    return {
      head,
      members,
      steps,
      pendingDuties,
      exhaustedDuties,
      parkedFleet: [...firstFleetPage, ...nextFleetPage],
      incidents,
    }
  })`,
        },
        {
          _tag: "Code",
          filename: "browser-cold-inspect.ts",
          language: "ts",
          expand: false,
          code: `import {
  BrowserInspect,
  IndexedDbInspect,
  type BrowserInspectError,
  type InspectHead,
} from "@radiantops/motive-browser"
import type { InspectRpc } from "@radiantops/motive-rpc"
import { Effect, Option } from "effect"

export const readBrowserHead = (
  instanceId: string,
): Effect.Effect<string, BrowserInspectError, BrowserInspect> =>
  Effect.gen(function* () {
    const inspect = yield* BrowserInspect
    const head: Option.Option<InspectHead> = yield* inspect.headCheckpoint({
      chartName: "Fulfillment",
      instanceId,
    })
    return Option.match(head, {
      onNone: () => "Unborn or missing",
      onSome: (row) => \`\${row.status} #\${row.seq}\`,
    })
  })

// Bridge BrowserInspect into the structural InspectRpc.Reader contract:
// headCheckpoint unwraps Option<InspectHead> to Head | undefined, and browser
// transport faults map cleanly to Engine.StorageError (phase: "Read").
export const portableBrowserReader: Effect.Effect<InspectRpc.Reader, never, BrowserInspect> =
  Effect.map(BrowserInspect, (reader) => IndexedDbInspect.portable(reader))`,
        },
        {
          _tag: "Code",
          filename: "inspect-rpc-boundary.ts",
          language: "ts",
          expand: false,
          code: `import { AccessDenied, InspectRpc } from "@radiantops/motive-rpc"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"
import { RpcClient } from "effect/rpc"

const allowedCharts = new Set(["Fulfillment", "Ticket"])

// InspectRpc.toLayer accepts any structural InspectRpc.Reader:
// pass StatechartInspect on a SQL server, or portableBrowserReader in a browser host.
export const inspectRpcLayer = InspectRpc.toLayer(
  StatechartInspect,
  (request, headers) => {
    const role = headers["x-operator-role"]
    if (role !== "support-readonly" && role !== "oncall") {
      return Effect.fail(new AccessDenied())
    }
    return Effect.succeed(allowedCharts.has(request.payload.chartName))
  },
)

export const readNextOutboxDuty = (
  instanceId: string,
  after?: readonly [number, number],
) =>
  Effect.gen(function* () {
    const rpc = yield* RpcClient.make(InspectRpc.group)
    return yield* rpc["StatechartInspect/outboxPending"]({
      chartName: "Fulfillment",
      instanceId,
      ...(after !== undefined ? { after } : {}),
      limit: 1,
    })
  })`,
        },
      ],
    },
    {
      id: "projections",
      heading: "The six InspectRpc projections, composite cursors, and exhausted rows",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`InspectRpc.group` exposes exactly six read-only RPCs (`StatechartInspect/headCheckpoint`, `StatechartInspect/members`, `StatechartInspect/steps`, `StatechartInspect/outboxPending`, `StatechartInspect/instancesByStatus`, and `StatechartInspect/parkJournal`). Both SQL and IndexedDB clamp `limit` to `[1, 1000]` with a default of `100` (non-integers fall back to `100`).",
        },
        {
          _tag: "Table",
          headers: ["Projection", "Data returned", "Ordering & cursor / scope"],
          rows: [
            [
              "`headCheckpoint`",
              "Current committed checkpoint (`seq`, `status`, `epoch`, `updatedAt`, `incidentId`, `lineage`, encoded `head`, `birthDigest`, `resolving`, `through`)",
              "Single target `{ chartName, instanceId }`",
            ],
            [
              "`members`",
              "Keyed family member rows (`mountId`, `memberKey`, encoded `member`) stored separately from `head`",
              "Single target `{ chartName, instanceId }`",
            ],
            [
              "`steps`",
              "Retained decision history (`seq`, `occurredAt`, `event`, `provenance`, `trace`, `undo`, optional `rules` digest)",
              "Inclusive `fromSeq` (default `1`) and `toSeq` (default unbounded), ascending by `seq`",
            ],
            [
              "`outboxPending`",
              "Pending, delivering, or exhausted outbox duties (`id`, `seq`, `actionIndex`, `kind`, `source`, `destination`, `lane`, `payload`, `origin`, `status`, `failures`, `redriven`, `lastError`, `attempts`, `claimEpoch`, `nextDeliverAt`)",
              "Exclusive composite `after: readonly [seq, actionIndex]`, ascending by `(seq, actionIndex)`",
            ],
            [
              "`instancesByStatus`",
              "Fleet summaries (`chartName`, `instanceId`, `seq`, `status`, `updatedAt`, `incidentId`) for one `chartName` and `Inspection.Status` (`running`, `done`, `error`, `escalated`, `interrupted`, `cancelled`, `parked`), `seq > 0`",
              "Exclusive composite `after: Inspection.TimeCursor` (`[updatedAt, instanceId]`), ascending by `(updatedAt, instanceId)`",
            ],
            [
              "`parkJournal`",
              "Recorded operational park incidents (`incidentId`, `seq`, `occurredAt`, `cause`) for one target",
              "Exclusive composite `after: Inspection.TimeCursor` (`[occurredAt, incidentId]`), ascending by `(occurredAt, incidentId)`",
            ],
          ],
        },
        { _tag: "Subheading", text: "Why composite cursors matter inside one commit" },
        {
          _tag: "Paragraph",
          text: "A single macrostep commit can enqueue multiple outbound duties in the same transaction. In the `Fulfillment` state machine below, entering `Processing` at `#1` runs `entry().emit(Pick).emit(Label)`, writing two rows to the `duties` table at the same `seq`:",
        },
        {
          _tag: "List",
          items: [
            { lead: "", detail: "`(seq: 1, actionIndex: 0)` for `Pick`" },
            { lead: "", detail: "`(seq: 1, actionIndex: 1)` for `Label`" },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you paged `outboxPending` with a single-column cursor (`seq > last.seq`), a page boundary between `Pick` and `Label` would jump straight to `seq > 1` and silently skip `Label [1]`. Instead, `outboxPending` orders by `(seq, actionIndex)` and accepts an exclusive tuple `after: [last.seq, last.actionIndex]` (starting from `(0, -1)` on page 1 so `(0, 0)` and `(1, 0)` are included).",
        },
        {
          _tag: "Paragraph",
          text: "The same tie-breaker rule applies to `instancesByStatus` and `parkJournal`. Two instances can commit in the same millisecond, and two park incidents can share a timestamp. Passing `Inspection.TimeCursor` as `[last.updatedAt, last.instanceId]` or `[last.occurredAt, last.incidentId]` advances strictly past the last returned row without skipping ties.",
        },
        { _tag: "Subheading", text: "Why `outboxPending` includes `exhausted` rows" },
        {
          _tag: "Paragraph",
          text: "Both SQL and IndexedDB filter `outboxPending` to `status IN ('pending', 'delivering', 'exhausted')` (leaving out park-held `failed` copies and `deferred` rows). That inclusion is deliberate: when an outbound emit or delivery burns through its `redelivery.maxAttempts` budget, Motive stops automatic retries and marks the row `exhausted` with its `failures` count and sanitized `lastError`, but the obligation itself is still unfulfilled.",
        },
        {
          _tag: "Paragraph",
          text: "If `outboxPending` only returned `pending` and `delivering` rows, an exhausted webhook or cleanup duty would drop off your admin dashboard the moment automatic retries stopped. Keeping `exhausted` rows in `outboxPending` ensures dashboards and audit queries always see stuck deliveries so an operator can fix the downstream sink and explicitly call `ops.redriveOutbox` (covered in [Operations](/docs/operations/overview)).",
        },
        {
          _tag: "Paragraph",
          text: '(Note on `nextDeliverAt`: `Inspection.Duty.nextDeliverAt` decodes to `Option<DateTime.Utc>`. On IndexedDB, duties that are due immediately (`nextDeliverAt === 0`) or parked (`source === "Held"`) normalize to `Option.none()`.)',
        },
        { _tag: "Subheading", text: "Step pagination and concurrent pruning" },
        {
          _tag: "Paragraph",
          text: "`steps` takes an inclusive `fromSeq` / `toSeq` window. On PostgreSQL, `StatechartInspect` fetches `start_id` from `heads` in the same snapshot as the step page so a purged-and-recreated instance reusing the same `seq` cannot mix oversized field values across lifetimes. If retention prunes a step row while you are paging, the pruned row is omitted from the result rather than crashing the query. `ReadModel.inspectSteps` accepts a shorter contiguous suffix ending at the head. A gap inside that suffix or a missing tail gives you `InvalidWindow`. An empty page returns no rows, so check for it before you select a step.",
        },
        coldReadInspector,
      ],
    },
    {
      id: "geometry",
      heading: "Keep diagram builds, head checkpoints, and step rows coherent mid-read",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Persisted rows intentionally store state names, mount IDs, numeric trace indices, and a `rules` digest without embedding a copy of your diagram. To render a state tree, highlight active paths, or compute diffs in a custom inspector without waking the state machine, you pair those cold rows with an exported diagram artifact from `@radiantops/motive-ui`.",
        },
        { _tag: "Subheading", text: "Archive a build artifact per release, never key by chart name alone" },
        {
          _tag: "Paragraph",
          text: "While the executable state machine is still in scope at build or release time, export a portable `StatechartDocument`:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "",
              detail:
                "`ReadModel.exportStatechart(chart)` emits `{ formatVersion: 1, chartName, root, semanticOrder, accepts, rules? }`, where `rules` is the deterministic `ruleDigest` of the compiled rules and topology.",
            },
            {
              lead: "",
              detail:
                'Store that JSON artifact beside each release build. Two builds can share `chartName: "Ticket"` while having completely different states (for example, a helpdesk `Ticket` with `Unassigned / Assigned / Resolved` versus a publishing `Ticket` with `Draft / Published`), or the same state names with reordered transitions.',
            },
            {
              lead: "",
              detail:
                "When loading an archived or untrusted artifact in an inspector, call `ReadModel.decodeStatechart(chartName, document)` rather than `ReadModel.projectStatechart(chartName, document)`. `decodeStatechart` returns `Result<StatechartReadModel, ReadModelProjectionError>` (`InvalidDocument` on schema or selector corruption, `IdentityMismatch` if `document.chartName !== chartName`, `UnknownState` or `UnknownMount` on broken references), whereas the two-argument `projectStatechart` calls `Result.getOrThrow`.",
            },
          ],
        },
        {
          _tag: "Subheading",
          text: "Reconstruct history with `ReadModel.inspectSteps` and project with `ReadModel.projectInspection`",
        },
        {
          _tag: "Paragraph",
          text: "Cold storage keeps the full checkpoint at `headCheckpoint` + `members` and stores reverse `undo` deltas on each row of `steps`. Pass all three together with your `StatechartReadModel` into `ReadModel.inspectSteps({ head, members, steps, model })`. It validates the head and member rows against `model` and walks backwards from `head.seq` through each step's `undo` delta to reconstruct a contiguous ascending array of `InspectStepRow` values.",
        },
        {
          _tag: "Paragraph",
          text: "Then pass one selected row, `armingRows`, and a deterministic `referenceTime: DateTime.Utc` (plus optional `predecessor` and `coherentHead`) into `ReadModel.projectInspection(...)`. It never reads a wall clock, an engine, or a chart registry, and returns `Result<{ selected: SelectedMacrostep; views: InspectorViews }, ReadModelProjectionError>`.",
        },
        {
          _tag: "Subheading",
          text: "What happens when another tab or runner commits mid-read, or when a build drifts",
        },
        {
          _tag: "Paragraph",
          text: "Because `headCheckpoint`, `members`, and `steps` are independent read-only queries, another tab or Cluster runner can commit `#3` between your `headCheckpoint` read and your `steps` read. Here is exactly what Motive's `ReadModel` catches and how your UI should react:",
        },
        {
          _tag: "Table",
          headers: ["Condition", "What `ReadModel` returns", "What your inspector UI should do"],
          rows: [
            [
              "Live head advanced (`#3`) while your step suffix stopped at `#2` (or a step was pruned inside the window, or a step has the wrong `seq`)",
              '`ReadModel.inspectSteps` fails with `ReadModelProjectionError { reason: "InvalidWindow" }`',
              "Keep the last valid render visible. **Refresh rows** (`headCheckpoint` + `members` + `steps` together) until `steps.at(-1).seq === head.seq`.",
            ],
            [
              "`coherentHead` passed to `projectInspection` is behind `selected.seq` (`head.seq < selected.seq`)",
              "`projectInspection` succeeds, but drops live-head enrichments (`coherentHeadStorageStatus`, timer `remainingMillis`, `resourceAdmissions`)",
              "Refresh `headCheckpoint` so live countdowns and storage status stay synchronized with the selected step.",
            ],
            [
              "Loaded a namesake build whose states do not match the stored checkpoint (`Draft / Published` vs `Assigned`)",
              '`inspectSteps` and `projectInspection` fail with `ReadModelProjectionError { reason: "UnknownState" }` (or `"UnknownMount"` for missing work sites)',
              "Keep the last valid render visible and flag a build mismatch. **Reload the build artifact** matching that release without discarding your fetched rows.",
            ],
            [
              "Loaded a different build with the **same state names** but reordered or edited rules (`step.rules !== model.rules`)",
              '`projectInspection` succeeds with `selected.matchesChart === false` and empties `microsteps[].transitions`, entry/exit actions, and `candidates` so it never attributes a step to the wrong rule. Calling `ReadModel.projectStepCandidates(selected, model)` (or supplying a `seq - 1` `predecessor` whose states conflict with renumbered exits) fails with `ReadModelProjectionError { reason: "ChartMismatch" }`.',
              'Show the state snapshot with a "rules unavailable for this build" notice, and reload the `StatechartDocument` whose `rules` digest matches `step.rules`.',
            ],
            [
              "`document.chartName !== expectedChartName` or a step belongs to another instance",
              '`ReadModelProjectionError { reason: "IdentityMismatch" }`',
              "Reject the mismatched payload and keep the previous coherent render.",
            ],
            [
              "Corrupt JSON, duplicate member slots, or unrewindable `undo` delta",
              '`ReadModelProjectionError { reason: "InvalidRecord" }` or `"InvalidDocument"`',
              "Hold the last good view and surface the `reason` and `seq` without quoting raw untrusted row data.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Notice the operational rule this leads to: **separate row refresh from diagram-build reload, and never blank the last valid render when a check fails.** Refreshing rows fixes a mid-read commit race (`head` vs `steps`), while reloading the build artifact fixes a release or namesake mismatch (`rules` / `UnknownState`). When a live head advances ahead of a historical step you are inspecting (for example, `#3` migrated to a newer schema while you are pinned at `#2`), `projectInspection` intentionally drops live-head enrichments for the unreadable newer head while keeping the historical `#2` view intact.",
        },
        coherenceGuard,
        {
          _tag: "Code",
          filename: "read-model-coherence.ts",
          language: "ts",
          expand: false,
          code: `import type { Engine, Inspection } from "@radiantops/motive/driver"
import { ReadModel } from "@radiantops/motive-ui"
import type { Statechart } from "@radiantops/motive"
import { DateTime, Result } from "effect"

export interface ArchivedBuild {
  readonly buildId: string
  readonly document: ReadModel.StatechartDocument
}

// 1. Export once at build/release time while the executable state machine is in scope.
export const archiveBuild = (
  chart: Statechart.AnyStatechart,
  buildId: string,
): ArchivedBuild => ({
  buildId,
  document: ReadModel.exportStatechart(chart),
})

export type CoherentRender =
  | {
      readonly _tag: "Show"
      readonly buildId: string
      readonly seq: number
      readonly matchesChart: boolean
      readonly inspection: ReadModel.Inspection
    }
  | {
      readonly _tag: "Hold"
      readonly reason:
        | ReadModel.ReadModelProjectionError["reason"]
        | "HeadStepSequenceDrift"
      readonly detail: string
      readonly lastValid: ReadModel.Inspection | undefined
    }

// 2. Reconstruct and project cold storage rows without waking any instance.
export const projectCoherentView = (input: {
  readonly chartName: string
  readonly build: ArchivedBuild
  readonly head: Inspection.Head
  readonly members: readonly Inspection.Member[]
  readonly steps: readonly Inspection.Step[]
  readonly lastValid?: ReadModel.Inspection | undefined
}): CoherentRender => {
  const { chartName, build, head, members, steps, lastValid } = input

  // Validate the archived artifact without throwing.
  const decodedModel = ReadModel.decodeStatechart(chartName, build.document)
  if (Result.isFailure(decodedModel)) {
    return {
      _tag: "Hold",
      reason: decodedModel.failure.reason,
      detail: decodedModel.failure.detail,
      lastValid,
    }
  }
  const model = decodedModel.success

  // Guard against a concurrent commit between headCheckpoint and steps.
  const tail = steps[steps.length - 1]
  if (tail === undefined || tail.seq !== head.seq) {
    return {
      _tag: "Hold",
      reason: "HeadStepSequenceDrift",
      detail: \`Head is #\${head.seq} but step suffix ends at #\${tail?.seq ?? 0}. Refresh rows together.\`,
      lastValid,
    }
  }

  // Reconstruct InspectStepRow[] backwards from head + members via step undo deltas.
  const reconstructed = ReadModel.inspectSteps({ head, members, steps, model })
  if (Result.isFailure(reconstructed)) {
    return {
      _tag: "Hold",
      reason: reconstructed.failure.reason,
      detail: reconstructed.failure.detail,
      lastValid,
    }
  }

  const rows = reconstructed.success
  const selected = rows[rows.length - 1]
  if (selected === undefined) {
    return {
      _tag: "Hold",
      reason: "InvalidWindow",
      detail: "No reconstructed step rows available.",
      lastValid,
    }
  }
  const predecessor = rows[rows.length - 2]

  const projected = ReadModel.projectInspection({
    model,
    selected,
    predecessor,
    coherentHead: { ...head, members },
    armingRows: rows,
    referenceTime: DateTime.makeUnsafe(selected.occurredAt),
  })
  if (Result.isFailure(projected)) {
    return {
      _tag: "Hold",
      reason: projected.failure.reason,
      detail: projected.failure.detail,
      lastValid,
    }
  }

  return {
    _tag: "Show",
    buildId: build.buildId,
    seq: selected.seq,
    // True when rules match; false when state names match but rules drifted.
    matchesChart: projected.success.selected.matchesChart,
    inspection: projected.success,
  }
}

export type ColdStorageReadError = Engine.StorageError`,
        },
        {
          _tag: "Paragraph",
          text: "For how Workbench turns these same projections into an interactive timeline scrubber and simulation fork, continue to [Explorer](/docs/observability/explorer). For tracking `ExternalAdmission` and `CommittedIntent` across timers and spawned children, see [Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing).",
        },
      ],
    },
  ],
})

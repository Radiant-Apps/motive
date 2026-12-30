import { coldReadInspector, coherenceGuard } from "../../demos/CommittedInspectionExplorables.js"
import { defineLesson } from "../authoring.js"

export const committedInspection = defineLesson({
  id: "observability/committed-inspection-and-provenance",
  title: "Committed Inspection & Provenance",
  pageLayout: "reference",
  examplePrefix: "committed-inspection-and-provenance",
  deck: "Check which step committed, which deliveries are still due, and whether the diagram you loaded can explain the result.",
  summary:
    "Inspect committed SQL and IndexedDB rows, page through outbox duties, and match retained steps to the state machine build that produced them.",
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
      heading: "Read a checkpoint without loading the state machine",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An audit tool can read committed rows with `StatechartInspect` on SQL or `BrowserInspect` on IndexedDB. `InspectRpc` exposes either reader to authorized callers. None of these reads requires importing the state machine definition, registering its codecs, supplying its schema services, or starting a runner.",
        },
        {
          _tag: "Paragraph",
          text: "`steps` exposes each committed step’s provenance metadata, and [Provenance, Causation & Tracing](/docs/observability/provenance-causation-and-tracing) shows how to follow a request end to end.",
        },
        {
          _tag: "Code",
          filename: "inspect-order.ts",
          language: "ts",
          expand: true,
          code: `import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"

const orders = StatechartInspect.layerWith({ prefix: "orders" })

export const inspectOrder = (instanceId: string) =>
  Effect.gen(function* () {
    const inspect = yield* StatechartInspect
    const target = { chartName: "Fulfillment", instanceId }
    const head = yield* inspect.headCheckpoint(target)
    const duties = yield* inspect.outboxPending(target)
    return { head, duties }
  }).pipe(Effect.provide(orders))`,
        },
        {
          _tag: "Paragraph",
          text: "Supply a read-only `SqlClient` for the database that holds the orders. The SQL reader runs no DDL or migrations, takes no row locks, and contacts no Cluster shard. Each IndexedDB projection reads one snapshot in a single read-only transaction.",
        },
        {
          _tag: "Table",
          headers: ["Surface", "Package & provider", "`headCheckpoint`", "Error channel"],
          rows: [
            [
              "`StatechartInspect`",
              "`@radiantops/motive-storage` via `StatechartInspect.layerWith`",
              "`Head | undefined`",
              "`StorageError`",
            ],
            [
              "`BrowserInspect`",
              "`@radiantops/motive-browser` via `IndexedDbStorage.layer`",
              "`Option<InspectHead>`",
              "`BrowserInspectError`",
            ],
            [
              "`InspectRpc`",
              "`@radiantops/motive-rpc` via `InspectRpc.toLayer`",
              "`Head | undefined`",
              "`StorageError | AccessDenied`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "A missing instance and an unborn reservation both have no committed head. The browser reader returns `Option.none()`. Its `IndexedDbInspect.portable` adapter gives RPC the same `Head | undefined` and `StorageError` contract as SQL.",
        },
        {
          _tag: "Callout",
          title: "Restrict inspection to authorized operators.",
          text: "Rows can contain private state, delivery payloads, and incident causes. `InspectRpc.toLayer` forwards raw request headers. Supply an `OperatorAuth` service that verifies the bearer token and loads the operator’s permissions before any read. For customer access, expose a [narrow view](/docs/observability/inspect-an-instance).",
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
  readonly _tag: "Report"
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

type Hold = { readonly _tag: "Hold"; readonly reason: "HeadChanged" }

export const auditFulfillmentOrder = (
  instanceId: string,
): Effect.Effect<OrderAuditReport | Hold, Engine.StorageError, StatechartInspect> =>
  Effect.gen(function* () {
    const inspect = yield* StatechartInspect
    const target = { chartName: "Fulfillment", instanceId }

    const head = yield* inspect.headCheckpoint(target)
    const members = yield* inspect.members(target)
    const steps =
      head !== undefined
        ? yield* inspect.steps({
            ...target,
            fromSeq: Math.max(1, head.seq - 99),
            toSeq: head.seq,
            limit: 100,
          })
        : []

    // A keyed member can settle in a later commit and keep its original revision.
    // If the head moved, keep the last render and retry all three reads together.
    const afterHead = yield* inspect.headCheckpoint(target)
    if (afterHead?.seq !== head?.seq) return { _tag: "Hold", reason: "HeadChanged" } as const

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
      _tag: "Report" as const,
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
import { Context, Effect } from "effect"
import { RpcClient } from "effect/rpc"

interface OperatorSession {
  readonly role: "support-readonly" | "oncall" | "viewer"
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

export const inspectRpcLayer = InspectRpc.toLayer(
  StatechartInspect,
  ({ payload }, headers) =>
    Effect.gen(function* () {
      const auth = yield* OperatorAuth
      const session = yield* auth.verify(headers)
      return (
        payload.chartName === "Fulfillment" &&
        session.allowedCharts.has(payload.chartName) &&
        (session.role === "support-readonly" || session.role === "oncall")
      )
    }),
)

export const readNextOutboxDuty = (
  token: string,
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
    }).pipe(RpcClient.withHeaders({ authorization: "Bearer " + token }))
  })`,
        },
      ],
    },
    {
      id: "projections",
      heading: "Page through committed rows",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`InspectRpc.group` exposes the same six projections as the storage readers. Paged reads default to 100 rows and clamp integer limits to 1 through 1,000. Rows arrive in ascending order. For a composite cursor, omit `after` on the first page. Pass the last pair to continue strictly after it.",
        },
        {
          _tag: "Table",
          headers: ["Projection", "Returns", "Scope or order"],
          rows: [
            ["`headCheckpoint`", "Latest checkpoint and storage status", "One instance"],
            ["`members`", "Keyed family members", "One instance"],
            [
              "`steps`",
              "Event, provenance, trace, undo data, rules digest",
              "`fromSeq` to `toSeq` inclusive",
            ],
            ["`outboxPending`", "Pending, delivering, or exhausted duties", "`[seq, actionIndex]`"],
            ["`instancesByStatus`", "Summaries by state machine and status", "`[updatedAt, instanceId]`"],
            ["`parkJournal`", "Incidents and causes for one instance", "`[occurredAt, incidentId]`"],
          ],
        },
        { _tag: "Subheading", text: "Two duties in one commit" },
        {
          _tag: "Paragraph",
          text: "At step #1, `entry().emit(Pick).emit(Label)` queues two duties. With a page size of one, `Pick` fills the first page. Try **Next page** with `after:\u00a0[1,\u00a00]` to see `Label`. A cursor using only `seq > 1` would skip it.",
        },
        {
          _tag: "Paragraph",
          text: "The lab archives two memory-engine runs. **BrowserInspect** reads the archive directly. **InspectRpc** uses `IndexedDbInspect.portable` and an in-process RPC client. Delivery statuses and attempt counts are fixtures. The lab runs no SQL or IndexedDB queries.",
        },
        coldReadInspector,
        {
          _tag: "Paragraph",
          text: "Switch to `headCheckpoint` and select 404 to compare missing results. On parked instance 99, compare `parkJournal` with `outboxPending`. Parking leaves independent outbound duties in place.",
        },
        {
          _tag: "Paragraph",
          text: "An `exhausted` duty stays visible after automatic retries stop. Check `failures` and `lastError`, fix the destination, then use [Operations](/docs/operations/overview) to redrive the delivery.",
        },
      ],
    },
    {
      id: "geometry",
      heading: "Match the step history to the checkpoint and build",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A trace identifies rules by position. If two releases of `Ticket` put different rules first, the same index can highlight the wrong transition. Save a diagram for each build so an inspector can interpret old steps.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "At build time,",
              detail:
                "save the `StatechartDocument` from `ReadModel.exportStatechart(chart)` with the release. It includes the state tree and rules digest.",
            },
            {
              lead: "When loading the diagram,",
              detail:
                "use `ReadModel.decodeStatechart(chartName, document)` to handle a failed `Result`. The two-argument `projectStatechart` throws on failure.",
            },
            {
              lead: "When reading history,",
              detail:
                "pass `head`, `members`, `steps`, and the decoded model to `ReadModel.inspectSteps`. It walks backward through the undo data and returns snapshots in ascending order.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Fetch a contiguous range ending at `head.seq`. For the last 100 steps, start at `Math.max(1, head.seq - 99)`. Retention can shorten that range. If it is empty, there is no step to select.",
        },
        {
          _tag: "Paragraph",
          text: "Pass the selected row, model, arming rows, and a reference time to `ReadModel.projectInspection`. Include the predecessor for a diff and a coherent head for live details. The reads are independent, so another writer can advance the head between calls.",
        },
        {
          _tag: "Table",
          headers: ["Condition", "What to display"],
          rows: [
            [
              "Head ahead of cached steps",
              "`InvalidWindow` means the suffix has a gap or misses the head. Hold the last good view and refresh the head, members, and steps together.",
            ],
            [
              "Head behind the selection",
              "`projectInspection` omits live details such as countdowns and storage status. Keep the selected step and refresh the head.",
            ],
            [
              "Namesake chart build",
              "On `UnknownState` or `UnknownMount`, keep the last good view and load the matching build.",
            ],
            [
              "Drifted rules digest",
              "When `matchesChart` is false, show the snapshot with “Rules unavailable for this build”. `projectStepCandidates` reports `ChartMismatch`. Reload the matching build to show rules.",
            ],
            [
              "Wrong target",
              "On `IdentityMismatch`, reject the mismatched document or step and check the state machine and instance IDs.",
            ],
            [
              "Corrupt document or row",
              "On `InvalidDocument` or `InvalidRecord`, keep the last good view. Report the reason and available sequence without exposing raw data.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Add a note in Tab B. The head moves to #3 while the inspector holds #2. **Refresh rows**, then choose **Drifted rules**. The note is still visible, but only the exact build can explain which rule ran.",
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

  // The SQL reader already rechecked the head after reading members and steps.
  // Here we only check that the step suffix ends at this head.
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
    // A rules mismatch hides the rule details but keeps the snapshot.
    matchesChart: projected.success.selected.matchesChart,
    inspection: projected.success,
  }
}

export type ColdStorageReadError = Engine.StorageError`,
        },
        {
          _tag: "Paragraph",
          text: "Explore the same projections in a [Workbench timeline and simulation fork](/docs/observability/explorer).",
        },
      ],
    },
  ],
})

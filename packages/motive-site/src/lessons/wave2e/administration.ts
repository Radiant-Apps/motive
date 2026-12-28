import { FulfillmentChart } from "./charts/fulfillment.js"
import { original } from "./charts/releases.js"
import { details, list, repair } from "./durable.js"
import { fulfillment } from "./operations.js"
import { page, paragraph, shows, snippet } from "./page.js"
import { rollout } from "./rollout.js"
import { sources } from "./sources.js"

export const administration = [
  page({
    section: "operations",
    slug: "overview",
    title: "Operations",
    chart: FulfillmentChart,
    deck: "Keep read-only triage separate from authorized repairs, using incident IDs so stale operator commands cannot overwrite newer failures.",
    summary:
      "Distinguish parked incidents, pending outbox duties, lost replies, stranded migrations, and ended-tree cleanup.",
    keywords: ["operator", "authority", "outbox", "reconciliation", "retirement"],
    symbols: [
      "OpsRpc.toLayer",
      "PrimaryKey",
      "StatechartMigration.recoverOrphaned",
      "Purge.purgeEndedTree",
    ],
    diagnostics: ["AccessDenied", "ParkIncidentConflict", "GenerationOutcomeUnknown"],
    steps: [
      {
        title: "Verify role authorization and current incident ID",
        source: sources.fulfillment,
        createRuntime: fulfillment("triage"),
        body: "Attempt a repair with read-only access (`AccessDenied`), then as an operator holding stale incident `P6` (`ParkIncidentConflict`), and finally refresh to current incident `P7`.",
        focus: ["entry().emit(Pick)", "const target"],
        prompt: "Trigger `ParkIncidentConflict` by repairing with stale incident `P6`.",
        expected: "`Result` is `ParkIncidentConflict` because `P6` does not match active incident `P7`.",
        check: shows({ Result: "ParkIncidentConflict" }),
      },
    ],
    proseSections: [
      {
        id: "triage",
        heading: "Operational recovery playbook",
        blocks: [
          {
            _tag: "Table",
            headers: ["Condition", "Inspect first", "Action and scope"],
            rows: [
              [
                "Parked instance",
                "Read the incident and its failed duties.",
                "Redrive or interrupt with the exact `expectedIncidentId`, then check `disposition`.",
              ],
              [
                "Pending outbox duty",
                "Check pending or delivering outbox rows.",
                "`StatechartOps/redriveOutbox` wakes the target; it does not steal active claims or restore deleted work.",
              ],
              [
                "Lost client reply",
                "Keep the event address, `PrimaryKey`, and encoded payload.",
                "Retry the identical keyed command within receipt retention; on `GenerationOutcomeUnknown`, inspect head state first.",
              ],
              [
                "Stranded migration",
                "Inspect epoch, open fences, and committed receipts.",
                "`StatechartMigration.recoverOrphaned` cleans expired work; `abort` releases open fences without rolling back already-committed leaves.",
              ],
              [
                "Ended-tree cleanup",
                "Verify the entire tree has ended with no pending duties.",
                "`Purge.purgeEndedTree` deletes ended trees and their Cluster messages, refusing live, parked, or unsettled trees. Prune expired receipt keys separately with `Purge.purgeExpiredReceiptTombstones`.",
              ],
            ],
          },
          paragraph(
            "Keep the receipt tombstone cutoff older than any possible client retry; once purged, a replayed key can be accepted as new.",
          ),
        ],
      },
      {
        id: "policy",
        heading: "Separating inspection from mutation authority",
        blocks: [
          paragraph(
            '`OpsRpc.toLayer({ authorize, authorizeRow }, "engine")` checks access to the target and each named row. The engine verifies ownership of the entire batch before waking the target. Pass `{ inspect, mailbox }` instead of `"engine"` to check the rows against inspection first.',
          ),
          paragraph(
            "Every park mutation requires `(target, expectedIncidentId)` so stale operator retries fail with `ParkIncidentConflict`. Motive intentionally provides no raw status-override flag that would bypass unresolved duties.",
          ),
        ],
      },
    ],
  }),
  page({
    section: "operations",
    slug: "incidents-and-parking",
    title: "Incidents & Parking",
    chart: FulfillmentChart,
    deck: "Repair a failed Activity and two exhausted notifications independently.",
    summary: "Find the parked order, retry its two notifications and redrive the failed check.",
    keywords: ["Park", "duty", "redrive", "interrupt", "disposition"],
    symbols: [
      "Engine.Incident",
      "Engine.StatechartOps",
      "ops.listParked",
      "ops.incident",
      "ops.disposition",
      "ops.redriveParked",
      "ops.interruptParked",
    ],
    diagnostics: ["InstanceParked", "ParkIncidentConflict"],
    steps: [
      {
        title: "List parked orders",
        mode: "host",
        source: list,
        createRuntime: fulfillment("list"),
        body: "An unhandled defect in the `Check` Activity parks the order at incident `P7`. The `Pick` and `Label` notifications exhaust their separate delivery budgets.",
        focus: ["ops.listParked", "activities: { Check", "entry().emit(Pick)"],
        prompt: "Find the parked order and count exhausted deliveries.",
        expected: "The order is parked at `P7` and two notifications have exhausted their attempts.",
        check: shows({ "Instance status": "Parked · P7", Exhausted: "2" }),
      },
      {
        title: "Inspect incident details and prior request dispositions",
        mode: "host",
        source: details,
        createRuntime: fulfillment("incident"),
        body: "Read incident `P7` and query `ops.disposition` for `check-again` before issuing a new redrive request.",
        focus: ["ops.incident(", "ops.disposition(", "Effect.flip(client.snapshot)"],
        prompt: "Inspect the exhausted notifications and confirm `check-again` has no prior request.",
        expected: "`Exhausted` lists `Pick, Label` and `check-again` shows `No request`.",
        check: shows({ Exhausted: "Pick, Label", "check-again": "No request" }),
      },
      {
        title: "Retry the notifications and redrive the check",
        mode: "host",
        source: repair,
        createRuntime: fulfillment("repair"),
        body: "Retry `Pick` and `Label` with `redriveOutbox`. The order stays parked. Try stale incident `P6`, then redrive `Check` with `P7`. Reset to compare `interruptParked`.",
        focus: [
          "ops.redriveParked({ target",
          "ops.disposition(target, requestId)",
          'expectedIncidentId: "older"',
        ],
        prompt: "Retry both notifications and resume the order with incident `P7`.",
        expected: "`Disposition` is `ReplayCommitted` and `Held suffix` is `Resumed`.",
        check: shows({ Disposition: "ReplayCommitted", "Held suffix": "Resumed" }),
      },
    ],
    proseSections: [
      {
        id: "overlay",
        heading: "Operational parking vs. domain states",
        blocks: [
          paragraph(
            "Parking is an operational fence around an instance: ordinary client reads fail with `InstanceParked`, while the committed domain snapshot still shows `Processing`. Domain pauses like `Paused` are modeled inside the chart itself (as in `/workbench?scenario=incident`).",
          ),
          paragraph(
            "`ops.listParked(chartName)` returns active `Engine.Incident` records with `target`, `incidentId`, `seq`, `occurredAt`, sanitized `Engine.Evidence`, and per-duty status. `ops.incident(target, incidentId)` keeps historical incident records readable after resolution.",
          ),
        ],
      },
      {
        id: "request",
        heading: "Tracking redrive and interrupt dispositions",
        blocks: [
          paragraph(
            "Pass a unique `requestId` for each distinct operator action (reuse it only to repeat the same request). If redrive returns `Queued`, poll `ops.disposition(target, requestId)`. For `StillParked`, check `ops.listParked` for the current incident and its failed duties. `ReplayCommitted` releases held work, and `Superseded` means an interrupt replaced this redrive.",
          ),
          paragraph(
            "Here `Check` belongs to the root. After you repair its handler, `redriveParked` can run it again and reach `ReplayCommitted`. If a child already committed a defect, redrive delivers the same `ChildOutcome` to the parent. Fixing the child alone leaves the parent `StillParked`. Handle `on(Child.Defect)` in the parent and decide whether to start a fresh child.",
          ),
          paragraph(
            "A terminal `Done` or `Error` records the machine’s result. Durable compensation can settle later. Before reporting that cleanup finished, check the outstanding duties and confirm the external change with the provider.",
          ),
          paragraph(
            "`ops.interruptParked` terminates the whole instance (omit `dutyId`). `Interrupted` means that the machine has ended. Inspect `outboxPending` separately for outstanding notifications, cleanup and publications, including exhausted deliveries.",
          ),
          snippet(
            "interrupt",
            `import { Engine } from "@radiantops/motive/driver"
import { Effect } from "effect"

export function interrupt({ target, incidentId }: Engine.Incident, requestId: string) {
  return Effect.flatMap(Engine.StatechartOps, ops =>
    ops.interruptParked({ target, expectedIncidentId: incidentId, requestId }))
}`,
          ),
        ],
      },
    ],
  }),
  page({
    section: "versioning-and-migrations",
    slug: "overview",
    title: "Versioning & Migrations",
    chart: original,
    companionScenario: "migration",
    deck: "Compare compiled manifests and release lineage before deploying chart upgrades, and require Migration.make whenever persisted codecs change.",
    summary:
      "Compare four Fulfillment chart revisions (rename, stableId, field rename, nested child) and inspect bidirectional message compatibility.",
    keywords: ["release", "codec", "rollback", "stableId", "lineage"],
    symbols: [
      "Migration.Manifest",
      "Migration.Lineage",
      "Migration.versioned",
      "Migration.canonical",
      "Migration.readsMessages",
      "Migration.make",
    ],
    diagnostics: ["CheckpointIncompatible", "StorageError"],
    steps: [
      {
        title: "Compare manifests and message compatibility across revisions",
        source: sources.releases,
        createRuntime: rollout,
        body: "Compare renaming `Packed` to `Boxed` with and without `stableId`, renaming `units` to `count`, and adding a child state to see when direct activation fails and `Migration.make` is required.",
        focus: [
          "Migration.versioned(manifest",
          "Migration.canonical",
          "Migration.readsMessages",
          "static stableId",
        ],
        prompt: "Select the revision that renames `units` to `count`.",
        expected: "`V2` has the field `count` and `Decision` requires `Migration.make`.",
        check: shows({ V2: "Packed · Atomic · count", Decision: "Migration.make" }),
      },
    ],
    proseSections: [
      {
        id: "lineage",
        heading: "Manifests, stableId, and release lineage",
        blocks: [
          paragraph(
            "`Migration.formatVersion` is `1` in Motive 0.1.1. A `Migration.Manifest` captures state paths, IDs, fields, topology, mounts, and event addresses. `static stableId` preserves a state's identity across a class rename without automatically verifying decoders or rule changes.",
          ),
          paragraph(
            "`Migration.versioned` attaches a `Migration.Lineage` (`{ release, build }`) to the manifest. List compatible peer releases in `readsMessagesFrom`, version Resource contracts with `providers`, and compare manifests deterministically via `Migration.canonical`.",
          ),
          paragraph(
            "Cluster checks stored manifests before loading checkpoints. Whenever persisted shapes or live obligations change, define an explicit `Migration.make` plan to restore destination state and account for active timers, Activities, resources, and children.",
          ),
        ],
      },
      {
        id: "rollback",
        heading: "Bidirectional message compatibility and error phases",
        blocks: [
          paragraph(
            "Both Cluster and Browser engines decode incoming messages directly when possible. If decoding fails between versioned machines, `Migration.readsMessages` checks whether the sender's release and build appear in the recipient's `readsMessagesFrom` list.",
          ),
          paragraph(
            "Messages from any unlisted incompatible build (older or newer) stay queued at the sender, retrying with backoff capped at one minute until a compatible release takes over, while cancellation, resource wakes, and expiries never block on this check. Before rolling back, confirm no in-flight messages require decoders from the newer release.",
          ),
          paragraph(
            "Messages from matching or listed builds, and messages involving unversioned builds, follow standard error handling. Inspect `CheckpointIncompatible.phase` (`BeforeCommit`, `Read`, `Reply`) and `StorageError.phase` (`BeforeCommit`, `AfterCommit`, `Read`, `Unknown`), and check receipts before retrying an uncertain write. See the Migrations guide (`migration-commit-01`) for a full SQLite example.",
          ),
        ],
      },
    ],
  }),
]

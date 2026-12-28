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
                "`Purge.purgeEndedTree` refuses live or parked trees and commands without an answer. It also removes the tree's Cluster messages. If `purgedInstances` is positive but `purgedMessages` is missing, no Cluster engine has used this storage yet. `Purge.purgeExpiredReceiptTombstones` prunes expired receipt keys separately.",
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
            "`Migration.formatVersion` is `1` in Motive 0.1.0. A `Migration.Manifest` captures state paths, IDs, fields, topology, mounts, and event addresses. `static stableId` preserves a state's identity across a class rename without automatically verifying decoders or rule changes.",
          ),
          paragraph(
            '`Migration.versioned` adds a `Migration.Lineage` to the manifest. Usually a release and a build are enough: `{ release: "2", build: "standard" }`. `readsMessagesFrom` lists other releases whose messages this one can read. `providers` gives a contract version to a Resource that the chart provides, so that a migration can replace it with another Resource of the same version. `Migration.canonical` serializes manifests deterministically for comparison.',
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
            "Cluster and the browser try to decode the message first. Readable messages cross builds, even if neither lists the other. If decoding fails between versioned state machines, `Migration.readsMessages` checks the sender against the recipient's own release and build and the pairs in `readsMessagesFrom`.",
          ),
          paragraph(
            "A failed decode from an unlisted build waits with the sender. Different build names per chart can turn an ordinary decoding bug into a warning and a retry. Check the payload and deploy a compatible decoder. A retry may take up to a minute. Cancellation, resource wakes and expiry never wait for this check.",
          ),
          paragraph(
            "The usual failure handling still applies to the same or a listed build, to an unversioned recipient and to a message saved by an unversioned sender. Before going back to an older release, make sure no messages need a decoder that only the newer one has. They and the messages behind them wait until a release that can read them runs again.",
          ),
          paragraph(
            "Inspect `CheckpointIncompatible.phase` (`BeforeCommit`, `Read`, `Reply`) and `StorageError.phase` (`BeforeCommit`, `AfterCommit`, `Read`, `Unknown`). Check receipts before retrying an uncertain write or a lost reply. See the Migrations guide (`migration-commit-01`) for a full SQLite migration example.",
          ),
        ],
      },
    ],
  }),
]

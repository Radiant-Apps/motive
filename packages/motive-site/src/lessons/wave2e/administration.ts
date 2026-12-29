import { FulfillmentChart } from "./charts/fulfillment.js"
import { original } from "./charts/releases.js"
import { fulfillment } from "./operations.js"
import { page, paragraph, shows } from "./page.js"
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
    section: "versioning-and-migrations",
    slug: "overview",
    title: "Versioning & Migrations",
    chart: original,
    companionScenario: "migration",
    deck: "Compare compiled manifests and release lineage before deploying chart upgrades, and require Migration.make whenever persisted codecs change.",
    summary:
      "Compare four Order chart revisions (rename, stableId, field rename, nested child) and inspect bidirectional message compatibility.",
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
            "`Migration.formatVersion` is `1` in Motive 0.1.3. A `Migration.Manifest` captures state paths, IDs, fields, topology, mounts, and event addresses. `static stableId` preserves a state's identity across a class rename without automatically verifying decoders or rule changes.",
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

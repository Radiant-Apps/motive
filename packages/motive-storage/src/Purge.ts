import { Effect } from "effect"
import { Identity } from "@radiantops/motive/driver"
import type { Fragment } from "effect/sql/Statement"
import { type Database, type Failure, failure } from "./Database.js"

export interface PurgeEndedTreeRequest {
  readonly chartName: string
  readonly instanceId: string
}

export interface PurgeEndedTreeResult {
  readonly purgedInstances: number
  readonly purgedSteps: number
  readonly purgedReceipts: number
  /** Cluster requests removed with their replies. Missing when no
   * Cluster engine has used this storage yet. */
  readonly purgedMessages?: number
}

export interface PurgeReceiptsRequest {
  readonly chartName?: string
  readonly beforeMs: number
  readonly limit?: number
}

interface TreeRow {
  readonly chart_name: string
  readonly instance_id: string
  readonly epoch: number
  readonly status: string | null
  readonly incident_id: string | null
  readonly resolving: string | null
}

const terminal = new Set(["done", "error", "interrupted", "cancelled", "escalated"])
const empty = Object.freeze({ purgedInstances: 0, purgedSteps: 0, purgedReceipts: 0 })

// Cluster stores a settlement's consumer in its commit ID and the encoded
// Activity reference in operation.owner. Only inspect identity fields, never
// a substring of an arbitrary key, application payload or similarly named ID.
function openPublication(db: Database) {
  const { sql } = db
  const json = (value: Fragment) =>
    db.pg
      ? sql`CASE WHEN ${value} IS JSON THEN (${db.readable(value)})::json END`
      : sql`CASE WHEN json_valid(${value}) THEN ${value} END`
  return sql`WITH publications AS (
      SELECT provider_id, ${json(sql`obligation_id`)} AS settlement,
        ${json(sql`payload_json`)} AS payload
      FROM ${db.table("publication_obligations")}
    ), identities AS (
      SELECT *, ${json(sql`payload->'operation'->>'owner'`)} AS activity,
        ${json(sql`payload->'confirmation'->'header'->'packet'->>'ref'`)} AS confirmation
      FROM publications
    )
    SELECT 1 FROM identities WHERE provider_id IN (SELECT provider_id FROM providers)
      OR (settlement->>0='Settlement/v1' AND (settlement->>1,settlement->>2) IN (SELECT * FROM tree))
      OR (activity->>0='Ref/v1' AND (activity->>1,activity->>2) IN (SELECT * FROM tree))
      OR (confirmation->>0='Ref/v1' AND (confirmation->>1,confirmation->>2) IN (SELECT * FROM tree))
      OR (payload->>'chartName',payload->>'instanceId') IN (SELECT * FROM tree)
      OR (payload->'consumer'->>'chartName',payload->'consumer'->>'instanceId') IN (SELECT * FROM tree)
      OR (payload->'owner'->>'chartName',payload->'owner'->>'instanceId') IN (SELECT * FROM tree)
      OR (activity->>'chartName',activity->>'instanceId') IN (SELECT * FROM tree)`
}

/** Remove the requests and replies of a tree whose heads are locked. A caller
 * that still waits for one of these replies learns that it is gone. */
function clearMessages(db: Database, prefix: string, members: Fragment, request: PurgeEndedTreeRequest) {
  const { sql } = db
  const messages = sql(prefix + "_messages")
  const replies = sql(prefix + "_replies")
  // An equality on processed would make SQLite read every machine's messages.
  const own = sql`(entity_type,entity_id) IN
    (SELECT 'Statechart/' || chart_name,instance_id FROM (${members}) AS members) AND kind=0`
  return Effect.gen(function* () {
    // An Apply holds the text of an event. A runner still has to answer it.
    if (
      (yield* sql`SELECT 1 FROM ${messages} WHERE ${own} AND tag='Apply' AND processed<>true LIMIT 1`)
        .length
    )
      return yield* failure(request, "TreeHasUnfinishedMessages", "Outstanding tree work")
    // The others only wake a machine or stop its work. None is left, and one that
    // arrives later would bring back an empty machine. Wait for a locked message,
    // as skipping it would leave its text behind, and lock in Cluster's order.
    const removable = sql`SELECT id FROM ${messages} WHERE ${own}
      AND (processed<>false OR tag<>'Apply') ORDER BY rowid${db.lock}`
    // At READ COMMITTED, wait for saveReply before the DELETE takes its snapshot.
    // Otherwise it misses the new reply and the next DELETE keeps the request.
    if (db.pg) yield* sql`SELECT count(*) FROM (${removable}) AS locked`
    yield* sql`DELETE FROM ${replies} WHERE request_id IN (${removable})`
    // One can arrive and finish between the two statements. Its reply keeps it.
    const requests = yield* sql<{ kind: number }>`DELETE FROM ${messages} WHERE request_id IN (${removable})
      AND NOT EXISTS (SELECT 1 FROM ${replies} r WHERE r.request_id=${messages}.request_id) RETURNING kind`
    return requests.filter((row) => Number(row.kind) === 0).length
  })
}

export function purgeEndedTree(
  db: Database,
  request: PurgeEndedTreeRequest,
): Effect.Effect<PurgeEndedTreeResult, Failure> {
  const { sql } = db
  const { chartName, instanceId } = request
  if (instanceId.startsWith("child-")) return failure(request, "PurgeRequiresRootInstance", instanceId)
  // Its own savepoint, so a purge that fails inside a caller's transaction
  // leaves nothing half deleted when the caller handles that and commits.
  const purge = sql.withTransaction(
    Effect.gen(function* () {
      // Lock only the heads relation inside the CTE. The outer join keeps queued
      // births visible without attempting FOR UPDATE on the nullable side.
      const rows = yield* sql<TreeRow>`WITH RECURSIVE tree(chart_name, instance_id) AS (
      SELECT chart_name, instance_id FROM ${db.table("heads")}
        WHERE chart_name=${chartName} AND instance_id=${instanceId}
      UNION
      SELECT b.child_chart, b.child_instance FROM ${db.table("births")} b
        JOIN tree t ON b.parent_chart=t.chart_name AND b.parent_instance=t.instance_id
    ), locked AS (
      SELECT h.chart_name, h.instance_id, h.epoch, h.status, h.incident_id, h.resolving
        FROM ${db.table("heads")} h JOIN tree t USING (chart_name, instance_id)
        ORDER BY h.chart_name, h.instance_id${db.lock}
    )
    SELECT t.chart_name,t.instance_id,h.epoch,h.status,h.incident_id,h.resolving
      FROM tree t LEFT JOIN locked h USING (chart_name, instance_id)`
      if (!rows.length) return empty
      if (rows.some((row) => row.status === null))
        return yield* failure(request, "TreeInstanceNotEnded", "Missing head")
      if (rows.some((row) => row.incident_id !== null || row.resolving !== null || row.status === "parked"))
        return yield* failure(request, "TreeInstanceParked", "Unresolved incident")
      if (rows.some((row) => !row.status || !terminal.has(row.status)))
        return yield* failure(request, "TreeInstanceStillRunning", "Non-terminal head")

      const keys = db.rows(
        rows.map(({ chart_name, instance_id }) => ({ chart_name, instance_id })),
        { chart_name: "text", instance_id: "text" },
      )
      const member = sql`(chart_name,instance_id) IN (${keys})`
      const ledgers = yield* sql<{
        provider_id: string
      }>`SELECT provider_id FROM ${db.table("provider_ledgers")}
      WHERE ${member} ORDER BY provider_id${db.lock}`
      const providers = db.rows(ledgers, { provider_id: "text" })
      // A commit ID begins with the machine that made it, so an index finds all of them.
      const ids = db.rows(
        rows.map((row) => {
          const id = JSON.stringify(["Settlement/v1", row.chart_name, row.instance_id]).slice(0, -1)
          // In both databases "-" comes right after ",".
          return { low: id + ",", high: id + "-" }
        }),
        { low: "text", high: "text" },
      )
      const preparations = db.table("preparations")
      // A writer could have finished while the recursive read waited for a
      // head. Recheck the boundary under the locks before deleting either end.
      const [check] = yield* sql<{
        reason: string | null
      }>`WITH tree AS (${keys}), providers AS (${providers})
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM ${db.table("births")}
          WHERE (parent_chart,parent_instance) IN (SELECT * FROM tree)
          AND (child_chart,child_instance) NOT IN (SELECT * FROM tree)) THEN 'TreeInstanceNotEnded'
        WHEN EXISTS (SELECT 1 FROM ${db.table("duties")}
          WHERE (chart_name,instance_id) IN (SELECT * FROM tree)) THEN 'TreeHasPendingDuties'
        WHEN EXISTS (${openPublication(db)}) THEN 'OpenPublicationObligation'
        WHEN EXISTS (SELECT 1 FROM ${db.table("provider_obligations")}
          WHERE provider_id IN (SELECT * FROM providers)) THEN 'OpenProviderObligation'
        WHEN EXISTS (SELECT 1 FROM ${preparations} AS p
          WHERE provider_id IN (SELECT * FROM providers) AND (disposition<>'Committed'
            OR EXISTS (SELECT 1 FROM ${db.table("duties")} WHERE id=p.obligation_id)))
          THEN 'OpenResourcePreparation'
        WHEN EXISTS (SELECT 1 FROM ${db.table("provider_entries")}
          WHERE provider_id IN (SELECT * FROM providers)) THEN 'OpenResourceGrant'
        WHEN EXISTS (SELECT 1 FROM ${db.table("migration_fences")}
          WHERE (chart_name,instance_id) IN (SELECT * FROM tree) AND status='open') THEN 'OpenMigrationFence'
      END AS reason`
      if (check?.reason) return yield* failure(request, check.reason, "Outstanding tree work")

      // The last refusal. A caller can handle it and still commit, so it has to
      // come before anything else is deleted.
      // The saved prefix also serves a process that has no Cluster engine.
      const [cluster] = yield* sql<{ prefix: string }>`SELECT prefix FROM ${db.table("cluster")}`
      const cleared = cluster && (yield* clearMessages(db, cluster.prefix, keys, request))
      // Capture even a reservation whose owner paused before installing it.
      // Preserve no command data or raw address. Choose the next start once,
      // so retrying a rolled-back reservation at an external fence is idempotent.
      const retired = db.table("retired")
      const marks = db.rows(
        rows.map(({ chart_name, instance_id, epoch }) => ({
          address_digest: Identity.digest(JSON.stringify([chart_name, instance_id])),
          epoch,
          next_start: Identity.random(),
        })),
        { address_digest: "text", epoch: "integer", next_start: "text" },
      )
      yield* sql`INSERT INTO ${retired}(address_digest,epoch,next_start)
        SELECT address_digest,epoch,next_start FROM (${marks}) AS marks WHERE true
        ON CONFLICT(address_digest) DO UPDATE SET epoch=excluded.epoch,next_start=excluded.next_start
        WHERE ${retired}.epoch<excluded.epoch`
      const [steps, receipts] = yield* sql.batch([
        sql`DELETE FROM ${db.table("steps")} WHERE ${member} RETURNING 1`,
        sql`DELETE FROM ${db.table("receipts")} WHERE ${member} RETURNING 1`,
        sql`DELETE FROM ${db.table("step_providers")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("head_fields")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("member_fields")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("members")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("park_incidents")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("park_duties")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("park_dispositions")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("provider_changes")} WHERE provider_id IN (${providers})`,
        sql`DELETE FROM ${db.table("provider_ledgers")} WHERE provider_id IN (${providers})`,
        sql`DELETE FROM ${preparations} WHERE disposition='Committed' AND provider_id IN (${providers})`,
        // What the tree published to a provider outside it. Nothing else removes
        // these rows. Each database needs its own form to use the index.
        db.pg
          ? sql`DELETE FROM ${preparations} AS p USING (${ids}) AS own WHERE p.disposition='Committed'
              AND p.obligation_id ~>=~ own.low AND p.obligation_id ~<~ own.high`
          : sql`DELETE FROM ${preparations} WHERE rowid IN (SELECT p.rowid FROM (${ids}) AS own
              CROSS JOIN ${preparations} AS p WHERE p.disposition='Committed'
              AND p.obligation_id>=own.low AND p.obligation_id<own.high)`,
        sql`DELETE FROM ${db.table("provider_fences")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("births")} WHERE (child_chart,child_instance) IN (${keys})
        OR (parent_chart,parent_instance) IN (${keys})`,
        sql`DELETE FROM ${db.table("migration_fences")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("migration_receipts")} WHERE ${member}`,
        sql`DELETE FROM ${db.table("ownership")} WHERE ${member}`,
      ])
      const heads = yield* sql`DELETE FROM ${db.table("heads")} WHERE ${member} RETURNING 1`
      return {
        purgedInstances: heads.length,
        purgedSteps: steps.length,
        purgedReceipts: receipts.length,
        ...(cleared !== undefined && { purgedMessages: cleared }),
      }
    }),
  )
  return db.transaction(purge)
}

export function purgeExpiredReceiptTombstones(
  db: Database,
  request: PurgeReceiptsRequest,
): Effect.Effect<number, Failure> {
  const { sql } = db
  const { chartName, beforeMs, limit = 1000 } = request
  const target = { chartName: chartName ?? "", instanceId: "" }
  if (!Number.isFinite(beforeMs)) return failure(target, "InvalidPurgeBeforeMs", beforeMs)
  if (!Number.isInteger(limit) || limit <= 0) return failure(target, "InvalidPurgeLimit", limit)
  const scope = chartName === undefined ? sql.literal("") : sql`AND r.chart_name=${chartName}`
  return db.transaction(
    Effect.map(
      sql`WITH candidates AS MATERIALIZED (
    SELECT r.chart_name,r.instance_id,r.address,r.receipt_key FROM ${db.table("receipts")} r
    WHERE ((r.expires_at IS NOT NULL AND r.expires_at<=${beforeMs})
      OR (r.content_digest IS NULL AND r.position_seq IS NULL AND r.expires_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM ${db.table("heads")} h
          WHERE h.chart_name=r.chart_name AND h.instance_id=r.instance_id AND h.updated_at>${beforeMs})))
      ${scope}
    ORDER BY r.chart_name,r.instance_id,r.address,r.receipt_key LIMIT ${Math.min(10000, limit)}${db.lock}
  ) DELETE FROM ${db.table("receipts")} WHERE (chart_name,instance_id,address,receipt_key)
    IN (SELECT * FROM candidates) RETURNING 1`,
      (rows) => rows.length,
    ),
  )
}

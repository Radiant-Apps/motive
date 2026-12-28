import { Effect } from "effect"
import { outboundKinds } from "@radiantops/motive/internal"
import { coordinateColumns, failure } from "./Database.js"
import type { Database, Failure, Target } from "./Database.js"
import * as Births from "./Births.js"
import { stale, type Grant, type Reserved } from "./Heads.js"
import type { Job } from "./Inspect.js"
import * as MessageSize from "./MessageSize.js"
import { columnsOf } from "./Migrations.js"

/** Work that a step leaves behind. Never use its `id` again, not even for
 * another start of the same machine after a purge. `take`, `takeTimer` and
 * `release` find work by its ID, so a late call from the old start would reach
 * the new work. */
export type Enqueue = Omit<Job, "status" | "attempts" | "claim_epoch">
const columns = {
  id: "text",
  chart_name: "text",
  instance_id: "text",
  seq: "double precision",
  action_index: "integer",
  kind: "text",
  source: "text",
  destination: "text",
  lane: "text",
  payload_json: "text",
  next_deliver_at: "double precision",
} as const

/** Work that ends in a step of this machine or of its family. */
const outbound =
  "source<>'Held' AND kind IN (" + outboundKinds.map((kind) => "'" + kind + "'").join(",") + ")"
const steps = "'Activity','Timer','Retry','Birth','Send','ChildEmit','ChildOutcome'"

/** Matches each `Stop` that a machine owes to a child it has left. Nobody else
 * can stop that child, so no incident of the machine holds it back. One with
 * the source `Held` is an order that the machine has received itself. */
const ownStop = "(kind='Stop' AND source<>'Held')"

/** Work without its payload, which can be large. */
export type Listed = Pick<
  Job,
  "id" | "kind" | "source" | "seq" | "action_index" | "destination" | "status" | "attempts"
>
const listed = "id,kind,source,seq,action_index,destination,status,attempts"

/** The rows own recovery. Cluster carries ordered wakeups, including a wake at
 * the earliest absolute timer deadline. Never wait for a worker in this unit. */
export class Duties {
  constructor(readonly db: Database) {}
  enqueue(rows: readonly Enqueue[]): Effect.Effect<void, Failure> {
    const { db } = this
    const { sql } = db
    if (!rows.length) return Effect.void
    return Effect.gen({ self: this }, function* () {
      for (const row of rows) yield* this.checkPayload(row)
      yield* sql`INSERT INTO ${db.table("duties")}(id,chart_name,instance_id,seq,action_index,kind,source,destination,lane,payload_json,next_deliver_at,status)
        SELECT batch.*,'pending' FROM (${db.rows(rows, columns)}) AS batch`
    })
  }
  /** @internal Refuse work that nobody could read again. */
  checkPayload(row: Pick<Job, "chart_name" | "instance_id" | "payload_json">) {
    const { chart_name: chartName, instance_id: instanceId, payload_json: payload } = row
    return MessageSize.check(
      this.db,
      { chartName, instanceId },
      () => MessageSize.describe(payload),
      payload,
    )
  }
  /** @internal The work of this machine that this server cannot read. Another one,
   * with a higher limit, has saved it. */
  unread({ chartName, instanceId }: Target) {
    const { sql } = this.db
    return sql<MessageSize.Unread>`SELECT id,octet_length(payload_json) AS size,substr(payload_json,1,4000) AS start
      FROM ${this.db.table("duties")} WHERE chart_name=${chartName} AND instance_id=${instanceId}
        AND octet_length(payload_json)>${MessageSize.room(this.db) ?? Infinity}`
  }

  /** Only the head of an ordered lane can run. A ready worker for another
   * destination may proceed, even while an erasure is blocked. A held duty
   * stays unclaimed and keeps its place in its lane. Deliveries that waited for
   * a parked machine run by action index, because one that fails again is stored
   * under a later seq than those behind it. */
  claim(
    grant: Reserved,
    now: number,
    limit = 64,
    held: readonly Pick<Job, "id">[] = [],
  ): Effect.Effect<readonly Job[], Failure> {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId, epoch, startId } = grant
    const jobs = db.table("duties")
    return db.transaction(
      Effect.gen(function* () {
        const [head] = yield* sql<{
          epoch: number
          start_id: string
          incident_id: string | null
          resolving: string | null
        }>`SELECT epoch,start_id,incident_id,resolving FROM ${db.table("heads")}
        WHERE chart_name=${chartName} AND instance_id=${instanceId}${db.lock}`
        // A purge has removed it. A failure would restart its entity, and with it
        // an empty machine would come back.
        if (!head) return []
        if (head.epoch !== epoch || head.start_id !== startId) return yield* stale(grant)
        // Independent deliveries and mandatory child stops still run while
        // the incident holds the machine's decisions.
        const parked = head.incident_id !== null && !head.resolving
        // Most held deliveries wait for a redrive to end, so only those it can
        // run take turns. Their source is written so that SQLite reads the live
        // work instead of walking the index of all held deliveries.
        const turns = yield* sql<Pick<Job, "id" | "kind">>`SELECT id,kind FROM ${jobs}
        WHERE chart_name=${chartName} AND instance_id=${instanceId} AND ${sql.literal(
          head.resolving
            ? "status IN ('pending','delivering') AND source NOT IN ('Boot','Step') AND kind<>'Stop'"
            : "source='Held'",
        )} ORDER BY action_index LIMIT 2`
        const [first] = turns
        // Nothing in line can run below a migration or an incident. A held Stop
        // still can. It goes ahead of the line.
        const blocked =
          !!first && first.kind !== "Stop" && !head.resolving && (yield* Births.blocked(db, grant))
        const next = blocked ? "" : (turns.find((turn) => turn.kind !== "Stop")?.id ?? "")
        const ready = held.length
          ? sql` AND d.id NOT IN (${db.rows(
              held.map(({ id }) => ({ id })),
              { id: "text" },
            )})`
          : sql.literal("")
        // Work that cannot run now stays first in line. What the machine
        // already owes to others does not wait for it.
        const stuck = blocked || held.some(({ id }) => id === first?.id)
        const fifo = parked
          ? sql` AND (${sql.literal(outbound)} OR ${sql.literal(ownStop)})`
          : first && !stuck && !head.resolving
            ? sql` AND d.id=${first.id}`
            : sql.literal("")
        return yield* sql<Job>`UPDATE ${jobs} SET status='delivering',claim_epoch=${epoch},attempts=attempts+1
        WHERE id IN (
          SELECT d.id FROM ${jobs} AS d
            WHERE d.chart_name=${chartName} AND d.instance_id=${instanceId}
              AND d.status IN ('pending','delivering')
              AND (d.status='pending' OR d.claim_epoch<${epoch})
              AND (d.next_deliver_at IS NULL OR d.next_deliver_at<=${now})${fifo}${ready}
              AND (d.lane IS NULL OR CASE WHEN d.source='Held'
                THEN d.id=${next} ELSE NOT EXISTS(
                  SELECT 1 FROM ${jobs} AS prior
                  WHERE prior.chart_name=d.chart_name AND prior.instance_id=d.instance_id
                    AND prior.lane=d.lane AND (prior.seq,prior.action_index)<(d.seq,d.action_index)) END)
          ORDER BY d.seq,d.action_index LIMIT ${limit}
        ) RETURNING ${columnsOf(db, "duties")}`
      }),
    )
  }

  /** @internal What `claim` can choose from while no redrive runs. Of the deliveries in
   * line that is only the first, and the line can be very long. */
  candidates({ chartName, instanceId }: Target, without: Iterable<string> = []) {
    const { db } = this
    const { sql } = db
    const jobs = db.table("duties")
    return sql<Job>`SELECT ${columnsOf(db, "duties")} FROM ${jobs}
      WHERE chart_name=${chartName} AND instance_id=${instanceId} AND (source<>'Held' OR lane IS NULL OR id=(SELECT id FROM ${jobs}
        WHERE chart_name=${chartName} AND instance_id=${instanceId} AND source='Held' AND kind<>'Stop'
        ORDER BY action_index LIMIT 1))${this.except(without)}
      ORDER BY seq,action_index`
  }

  /** Call in the same transaction as the consuming decision. A duplicate
   * envelope after a terminal reply cannot execute an already consumed job. */
  take(id: string, epoch: number, attempt: number) {
    const { db } = this
    const { sql } = db
    return sql<Job>`DELETE FROM ${db.table("duties")} AS d WHERE id=${id}
        AND claim_epoch=${epoch} AND attempts=${attempt} AND status='delivering'
        AND EXISTS(SELECT 1 FROM ${db.table("heads")} AS h WHERE h.chart_name=d.chart_name
          AND h.instance_id=d.instance_id AND h.epoch=${epoch}) RETURNING ${columnsOf(db, "duties")}`.pipe(
      Effect.map((rows) => rows[0]),
    )
  }

  /** @internal Take the first delivery in line, even one that a worker has
   * claimed. A worker only brings such work back to its machine, and then finds
   * it gone. Lock the machine's head first, or two turns could take work out of
   * order. */
  takeFirst(target: Target, now: number) {
    const { db } = this
    const { sql } = db
    const jobs = db.table("duties")
    // The first one keeps its place, and the others wait behind it.
    const max = MessageSize.room(db)
    const readable = max === undefined ? sql.literal("") : sql` AND octet_length(payload_json)<=${max}`
    return sql<Job>`DELETE FROM ${jobs} WHERE id=(SELECT id FROM ${jobs}
        WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId} AND source='Held'
        ORDER BY action_index LIMIT 1)
      AND status IN ('pending','delivering') AND (next_deliver_at IS NULL OR next_deliver_at<=${now})${readable}
      RETURNING ${columnsOf(db, "duties")}`.pipe(Effect.map((rows) => rows[0]))
  }

  /** Hold back the work of a machine that parks because `failed` has failed.
   * Leave independent outbound work and mandatory child stops claimable. */
  park({ chartName, instanceId }: Target, failed: string) {
    const { sql } = this.db
    return sql`UPDATE ${this.db.table("duties")} SET status=CASE WHEN id=${failed} OR status='failed' THEN 'failed' ELSE 'deferred' END
      WHERE chart_name=${chartName} AND instance_id=${instanceId}
        AND (id=${failed} OR NOT (${sql.literal(ownStop)} OR (${sql.literal(outbound)})))`
  }

  /** What an incident names: the work that it holds back or that has failed. */
  parked({ chartName, instanceId }: Target) {
    const { sql } = this.db
    return sql<Listed>`SELECT ${sql.literal(listed)} FROM ${this.db.table("duties")}
      WHERE chart_name=${chartName} AND instance_id=${instanceId} AND (status='failed' OR NOT (${sql.literal(ownStop)} OR (${sql.literal(outbound)})))
      ORDER BY seq,action_index`
  }

  /** A transport outage is not a failed chart decision. Only the current
   * attempt can give the row back to the recovery scanner. A later retry time
   * keeps duties that cannot run yet from crowding out newer ones. */
  release(grant: Grant, job: Job, retryAt?: number, lastError?: string) {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId, epoch } = grant
    return db
      .transaction(sql`UPDATE ${db.table("duties")} SET status=${lastError && retryAt === undefined ? "exhausted" : "pending"},claim_epoch=NULL
      ${
        lastError
          ? sql`,failures=failures+1,last_error=${lastError},next_deliver_at=${retryAt ?? null}`
          : retryAt === undefined
            ? sql.literal("")
            : sql`,next_deliver_at=${retryAt}`
      }
      WHERE chart_name=${chartName} AND instance_id=${instanceId} AND id=${job.id} AND attempts=${job.attempts}
        AND status='delivering' AND claim_epoch=${epoch}
        AND EXISTS(SELECT 1 FROM ${db.table("heads")} WHERE chart_name=${chartName} AND instance_id=${instanceId}
          AND epoch=${epoch})`)
      .pipe(Effect.asVoid)
  }

  /** Lock the owner before selecting rows, as claim does. The count check is
   * before any writes, even when joining an outer transaction. */
  redrive(target: Target, ids?: readonly string[]) {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId } = target
    return db.transaction(
      Effect.gen(function* () {
        const refused = () => failure(target, "OutboxRowUnavailable", undefined)
        if (ids && (!ids.length || new Set(ids).size !== ids.length)) return yield* refused()
        yield* sql`SELECT epoch FROM ${db.table("heads")} WHERE chart_name=${chartName} AND instance_id=${instanceId}${db.lock}`
        const selected = ids
          ? sql`status IN ('pending','exhausted') AND id IN (${db.rows(
              ids.map((id) => ({ id })),
              { id: "text" },
            )})`
          : sql`status='pending'`
        if (ids) {
          const eligible = yield* sql`SELECT id FROM ${db.table("duties")}
          WHERE chart_name=${chartName} AND instance_id=${instanceId} AND ${sql.literal(outbound)} AND ${selected}${db.lock}`
          if (eligible.length !== ids.length) return yield* refused()
        }
        const changed = yield* sql`UPDATE ${db.table("duties")} SET next_deliver_at=NULL,
        failures=0,redriven=1,status='pending'
        WHERE chart_name=${chartName} AND instance_id=${instanceId} AND ${sql.literal(outbound)} AND ${selected} RETURNING id`
        if (ids && changed.length !== ids.length) return yield* refused()
        return changed.length > 0
      }),
    )
  }

  /** A single owner timer needs no external dispatch. Its persisted alarm
   * consumes it in the same transaction as the chart decision. */
  takeTimer(grant: Grant, id: string, now: number) {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId, epoch } = grant
    return sql<Job>`DELETE FROM ${db.table("duties")} WHERE id=${id} AND chart_name=${chartName} AND instance_id=${instanceId}
      AND kind IN ('Timer','Retry') AND status='pending' AND next_deliver_at<=${now}
      AND EXISTS(SELECT 1 FROM ${db.table("heads")} WHERE chart_name=${chartName} AND instance_id=${instanceId} AND epoch=${epoch})
      RETURNING ${columnsOf(db, "duties")}`.pipe(Effect.map((rows) => rows[0]))
  }
  nextInBatch(target: Target, seq: number, after: number) {
    const { sql } = this.db
    return sql<{ next_deliver_at: number }>`SELECT next_deliver_at FROM ${this.db.table("duties")}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId} AND seq=${seq} AND status='pending'
        AND next_deliver_at>${after} ORDER BY next_deliver_at LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]?.next_deliver_at),
    )
  }
  /** @internal A condition that leaves out what the caller knows that it cannot read. */
  except(without: Iterable<string>) {
    const { db } = this
    const { sql } = db
    const ids = Array.from(without, (id) => ({ id }))
    return ids.length ? sql` AND id NOT IN (${db.rows(ids, { id: "text" })})` : sql.literal("")
  }
  list(target: Target, without: Iterable<string> = []) {
    const { db } = this
    const { sql } = db
    return sql<Job>`SELECT ${columnsOf(db, "duties")} FROM ${db.table("duties")}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId}${this.except(without)}
      ORDER BY seq,action_index`
  }
  /** @internal Check every locked owner without reading held payloads. */
  failedMany(owners: readonly Pick<Job, "chart_name" | "instance_id">[]) {
    const { sql } = this.db
    return sql<Pick<Job, "chart_name" | "instance_id" | "id">>`SELECT chart_name,instance_id,id
      FROM ${this.db.table("duties")} WHERE status='failed'
        AND (chart_name,instance_id) IN (${this.db.rows(owners, coordinateColumns)})
      ORDER BY chart_name,instance_id,seq,action_index`
  }

  /** @internal All work for one machine, without the payloads. */
  listed(target: Target) {
    const { sql } = this.db
    return sql<Listed>`SELECT ${sql.literal(listed)} FROM ${this.db.table("duties")}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId} ORDER BY seq,action_index`
  }

  /** Keyset scans include claims made by dead owners. A locked or absent
   * registration is never mistaken for an empty database.
   *
   * Leave out machines that a migration keeps from their work, because waking
   * one costs several commits: a machine with a fence, or one below a root with
   * a fence that only waits for events it holds. The conditions belong in the
   * group, so that SQLite can stop at the limit instead of sorting all machines. */
  live(chart: string, after: string, now: number, limit = 128) {
    const { db } = this
    const { sql } = db
    const root = (field: string) =>
      sql.literal(
        db.pg
          ? `b.ancestors_json::jsonb->0->>'${field}'`
          : `json_extract(b.ancestors_json,'$[0].${field}')`,
      )
    return sql<{
      instance_id: string
      oldest: number
    }>`SELECT d.instance_id, MIN(CASE WHEN d.status='pending' THEN 0 ELSE d.claim_epoch END) AS oldest
      FROM ${db.table("duties")} AS d
      WHERE d.chart_name=${chart} AND d.instance_id>${after} AND d.status IN ('pending','delivering')
        AND (d.next_deliver_at IS NULL OR d.next_deliver_at<=${now})
        AND (d.lane IS NULL OR d.source='Held' OR NOT EXISTS(
          SELECT 1 FROM ${db.table("duties")} AS prior
          WHERE prior.chart_name=d.chart_name AND prior.instance_id=d.instance_id
            AND prior.lane=d.lane AND (prior.seq,prior.action_index)<(d.seq,d.action_index)))
      GROUP BY d.instance_id
      HAVING NOT EXISTS(SELECT 1 FROM ${db.table("migration_fences")} AS f
          WHERE f.chart_name=${chart} AND f.instance_id=d.instance_id AND f.status='open')
        AND NOT (SUM(CASE WHEN d.source<>'Held' AND d.kind NOT IN (${sql.literal(steps)}) THEN 1 ELSE 0 END)=0
          AND EXISTS(SELECT 1 FROM ${db.table("duties")} AS q
            WHERE q.chart_name=${chart} AND q.instance_id=d.instance_id AND q.source='Held')
          AND EXISTS(SELECT 1 FROM ${db.table("births")} AS b JOIN ${db.table("migration_fences")} AS f
            ON f.chart_name=${root("chartName")} AND f.instance_id=${root("instanceId")}
            WHERE b.child_chart=${chart} AND b.child_instance=d.instance_id AND f.status='open'))
      ORDER BY d.instance_id LIMIT ${limit}`
  }
  next(target: Target) {
    const { sql } = this.db
    return sql<{ next_deliver_at: number }>`SELECT next_deliver_at FROM ${this.db.table("duties")}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId} AND status='pending'
        AND next_deliver_at IS NOT NULL ORDER BY next_deliver_at LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]?.next_deliver_at),
    )
  }
}

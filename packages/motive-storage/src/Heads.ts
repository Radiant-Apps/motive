import { Effect, Option, Schema } from "effect"
import type { Statement } from "effect/sql"
import { Duties, type Enqueue } from "./Duties.js"
import { Engine, Identity, ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import * as Fields from "./Fields.js"
import * as Births from "./Births.js"
import * as Manifests from "./Manifests.js"
import * as Members from "./Members.js"
import { tellState, unreadable } from "./MessageSize.js"
import { columnsOf } from "./Migrations.js"
import { coordinateColumns, Database, failure, type Target } from "./Database.js"

export interface Head {
  readonly chart_name: string
  readonly instance_id: string
  readonly seq: number
  readonly epoch: number
  readonly start_id: string
  readonly status: string
  readonly lineage_json: string
  readonly head_json: string
  readonly updated_at: number
  readonly birth_digest: string | null
  readonly incident_id: string | null
  /** The request ID of the redrive that is running. */
  readonly resolving: string | null
  readonly through: number
}
type LockedHead = Pick<Fields.Physical, "incident_id" | "status" | "seq" | "fields_json"> & {
  readonly metadata_bytes?: number
}
export interface MemberRow {
  readonly mount_id: string
  readonly member_key: string
  readonly member_json: string
}
export interface Removed {
  readonly mount_id: string
  readonly member_key: string
}
export interface Step {
  readonly seq: number
  readonly occurred_at: number
  readonly event_json: string
  readonly provenance_json: string
  readonly trace_json: string
  readonly undo_json: string
  /** The digest of the chart's rules. A reader treats null as unknown. */
  readonly rules?: string | null
}
export interface Commit {
  readonly epoch: number
  /** The `start_id` of the head that this change follows. After a purge, another
   * machine can have the same address and step. */
  readonly startId: string
  /** Only the acknowledged Cancel protocol may drain below its fenced parent. */
  readonly cleanupEpoch?: string
  readonly previous: number
  readonly status: string
  readonly encoded: string
  readonly lineage?: string
  readonly birthDigest?: string
  readonly through: number
  /** Original arming sequence, including attempts in retry backoff. */
  readonly oldestActivitySeq?: number
  readonly providerRevisions?: Readonly<Record<string, number>>
  readonly step: Step
  readonly put: readonly MemberRow[]
  readonly remove: readonly Removed[]
}
export interface MigrationCommit extends Commit {
  readonly migrationId: string
  readonly migrationEpoch: string
  readonly lineage: string
  readonly duties?: readonly Enqueue[]
  /** Lock the providers that the sidecars change. A step below holds them while
   * it waits for this machine, so this runs before `Births.lockBelow`. */
  readonly lockProviders?: Effect.Effect<void, import("./Database.js").Failure>
  /** Already prepared SQL sidecars only. No handlers or external callbacks. */
  readonly writeSidecars?: Effect.Effect<void, import("./Database.js").Failure>
}
export interface FenceRow {
  readonly chart_name: string
  readonly instance_id: string
  readonly root_chart: string
  readonly root_instance: string
  readonly migration_epoch: string
  readonly migration_id: string
  readonly status: "open" | "closed"
  readonly created_at: number
  readonly updated_at: number
}
const identities = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      chartName: Schema.NonEmptyString,
      instanceId: Schema.NonEmptyString,
    }),
  ),
)
export function ancestry(birth: Pick<Births.Birth, "ancestors_json">): readonly Target[] {
  return Schema.decodeSync(identities)(birth.ancestors_json)
}
export const coordinates = (targets: readonly Target[]) =>
  targets.map((t) => ({ chart_name: t.chartName, instance_id: t.instanceId }))
export const targetKey = (t: Target) => JSON.stringify([t.chartName, t.instanceId])
/** One indexed tuple lookup, including self. A step first locks its own head and
 * shares the lock of each machine above it, so a concurrent fence opener cannot
 * insert into an empty gap. */
export function openFences(db: Database, targets: readonly Target[]) {
  // jsonb_to_recordset otherwise estimates 100 ancestors even for a root,
  // turning an indexed point lookup into a scan of every active fence.
  const count = db.pg ? db.sql` LIMIT ${targets.length}` : db.sql.literal("")
  return db.sql<FenceRow>`SELECT ${columnsOf(db, "migration_fences")} FROM ${db.table("migration_fences")}
    WHERE (chart_name,instance_id) IN (${db.rows(coordinates(targets), coordinateColumns)}${count})
      AND status='open' ORDER BY chart_name,instance_id${db.share}`
}
export function verifyFences(
  target: Target,
  ancestors: readonly Target[],
  rows: readonly FenceRow[],
  epoch: string,
  migrationId?: string,
) {
  const indexed = new Map(rows.map((r) => [JSON.stringify([r.chart_name, r.instance_id]), r]))
  const root = ancestors[0] ?? target
  for (const ancestor of ancestors) {
    const row = indexed.get(targetKey(ancestor))
    if (!row) return failure(target, "MissingAncestorFence", ancestor)
    if (
      row.migration_epoch !== epoch ||
      row.root_chart !== root.chartName ||
      row.root_instance !== root.instanceId
    )
      return failure(target, "StaleMigrationEpoch", ancestor)
  }
  if (migrationId !== undefined) {
    const own = indexed.get(targetKey(target))
    if (
      !own ||
      own.migration_epoch !== epoch ||
      own.migration_id !== migrationId ||
      own.root_chart !== root.chartName ||
      own.root_instance !== root.instanceId
    )
      return failure(target, "StaleMigrationEpoch", epoch)
  }
}
export interface Grant extends Target {
  readonly epoch: number
}
/** `startId` is set once, when the machine's first row is written. */
export interface Reserved extends Grant {
  readonly startId: string
}
export function stale(target: Target) {
  return failure(target, "StaleEpochOrSequence", "CommitExpectedHeadMismatch")
}

const named = ({ lineage }: Commit) => (lineage === undefined ? null : Manifests.digest(lineage))

/** A closed edge can still owe expiry. Require the original frame, a real
 * retained generation and its matching settlement in this transaction.
 * An event label alone never authorizes a direct checkpoint writer. */
function retainedExpiry(db: Database, target: Target, change: Commit) {
  const { sql } = db
  const { chartName, instanceId } = target
  const { step } = change
  if (
    step.event_json !== '{"_tag":"Expire"}' ||
    change.lineage !== undefined ||
    change.birthDigest !== undefined ||
    change.put.length ||
    change.remove.length
  )
    return Effect.succeed(false)
  return Effect.gen(function* () {
    const [row] = yield* sql<{ payload_json: string }>`SELECT d.payload_json
      FROM ${db.table("heads")} AS h JOIN ${db.table("duties")} AS d
        ON d.chart_name=h.chart_name AND d.instance_id=h.instance_id
      WHERE h.chart_name=${chartName} AND h.instance_id=${instanceId} AND h.through=${change.through}
        AND d.seq=${step.seq} AND d.action_index=0 AND d.kind='Expire'${db.lock}`
    if (!row) return false
    const original = yield* Fields.read(db, target, "write")
    if (!original) return false
    const before: { status: string; providers: Record<string, number> } = JSON.parse(original.head_json)
    const after: typeof before = JSON.parse(change.encoded)
    if (
      before.status.toLowerCase() !== change.status ||
      Protocol.canonical({ ...after, providers: before.providers }) !== Protocol.canonical(before)
    )
      return false
    const settlement: {
      provider: string
      operation: { _tag: string; keyId: string; grant: { id: string } }
    } = JSON.parse(row.payload_json)
    const { operation, provider } = settlement
    if (operation._tag !== "Expire") return false
    const [owed] = yield* sql<{ payload_json: string; revision: unknown }>`SELECT o.payload_json,p.revision
      FROM ${db.table("provider_ledgers")} AS p JOIN ${db.table("provider_obligations")} AS o ON o.provider_id=p.provider_id
      WHERE p.provider_id=${provider} AND p.chart_name=${chartName} AND p.instance_id=${instanceId}
        AND o.kind='Retention' AND o.obligation_id=${operation.keyId} AND o.next_deliver_at<=${step.occurred_at}${db.lock}`
    if (!owed || after.providers[provider] !== db.integer(owed.revision) + 1) return false
    const retained: Protocol.Retention = JSON.parse(owed.payload_json)
    return retained.generation === operation.grant.id && retained.keyId === operation.keyId
  })
}

const listedMember = Schema.Struct({ ref: Schema.String, attempt: Schema.Int, status: Schema.String })
const readMember = Schema.decodeUnknownOption(Schema.fromJsonString(listedMember))
const readSingles = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      work: Schema.Record(Schema.String, Schema.Struct({ single: Schema.optionalKey(listedMember) })),
    }),
  ),
)
/** Birth and ownership prove how a child was identified. Reviving a child
 * additionally requires the exact live attempt in the parent head. That head is
 * not locked. Callers also require a fence on the parent, which stops its steps. */
function parentLists(db: Database, birth: Births.Origin, status: "Running" | "Retrying") {
  const { sql } = db
  return Effect.gen(function* () {
    const rows = yield* sql<{
      head_json: string
      member_json: string | null
    }>`SELECT h.head_json,m.member_json
      FROM ${db.table("heads")} AS h LEFT JOIN ${db.table("members")} AS m
        ON (m.chart_name,m.instance_id)=(h.chart_name,h.instance_id)
          AND m.member_key=${birth.member_key}
      WHERE h.chart_name=${birth.parent_chart} AND h.instance_id=${birth.parent_instance}`
    // A migration can move this attempt to a renamed site. The immutable
    // arming Ref still spells the birth address, including the original key.
    const current = (member?: typeof listedMember.Type) =>
      member?.status === status && member.ref === birth.generation && member.attempt === birth.attempt
    if (birth.member_key !== "null")
      return rows.some(
        (r) => r.member_json !== null && current(Option.getOrUndefined(readMember(r.member_json))),
      )
    const head = rows[0] && Option.getOrUndefined(readSingles(rows[0].head_json))
    return !!head && Object.values(head.work).some((entry) => current(entry.single))
  })
}

/** On ChildRetry the parent closes the previous attempt's ownership edge,
 * but still lists that exact attempt until the retry fires. It may migrate
 * its terminal checkpoint. Never extend this exception to an ancestor.
 * requireOpen locks the chain and checks identities from the root down
 * before reporting the first closed edge. */
export function requireMigrationOwner(db: Database, target: Target, birth: Births.Origin) {
  return Births.requireOpen(db, target, birth).pipe(
    Effect.catchTag("StorageError", (error) =>
      Effect.gen(function* () {
        if (error.operation !== "OwnershipFenceClosed" || !(yield* parentLists(db, birth, "Retrying")))
          return yield* error
        const chain = ancestry(birth)
        const root = chain[0]!
        const rows = yield* db.sql<{
          status: string
          incident_id: string | null
          chart_name: string
          instance_id: string
          open: number | null
        }>`SELECT h.status,h.incident_id,h.chart_name,h.instance_id,o.open
        FROM ${db.table("heads")} AS h LEFT JOIN ${db.table("ownership")} AS o
          ON (h.chart_name,h.instance_id)=(o.chart_name,o.instance_id)
        WHERE (h.chart_name,h.instance_id) IN (${db.rows(coordinates(chain), coordinateColumns)})`
        if (rows.length !== chain.length) return yield* error
        for (const row of rows) {
          if (row.incident_id !== null)
            return yield* new Engine.InstanceParked({
              chartName: row.chart_name,
              instanceId: row.instance_id,
              incidentId: row.incident_id,
            })
          const isRoot = row.chart_name === root.chartName && row.instance_id === root.instanceId
          if (row.status !== "running" || (!isRoot && row.open !== 1)) return yield* error
        }
      }),
    ),
  )
}

export class Heads {
  /** Machines whose state this server cannot read. The log names each one once. */
  private readonly told = new Set<string>()
  /** The error of the read that has failed for each of them. */
  private readonly refused = new Map<string, unknown>()
  constructor(readonly db: Database) {}
  tellState(target: Target) {
    return Effect.suspend(() => {
      const key = targetKey(target)
      if (this.told.has(key)) return Effect.void
      this.told.add(key)
      return tellState(this.db, target)
    })
  }
  /** A row that is too large costs a connection, and all children can ask for the
   * state of the same parent. So once a read has failed, `large` first looks for a
   * row that cannot fit in any case. A state may take all of the limit. */
  private readable<A, E>(
    target: Target,
    large: (where: Statement.Fragment, max: number) => Effect.Effect<readonly unknown[], E>,
    read: Effect.Effect<A, E>,
  ) {
    const { sql, maxMessageSize } = this.db
    return Effect.suspend(() => {
      const key = targetKey(target)
      const first = this.refused.get(key)
      const checked = Effect.tapError(read, (error) => {
        if (!unreadable(error)) return Effect.void
        this.refused.set(key, error)
        return this.tellState(target)
      })
      if (first === undefined) return checked
      const where = sql`chart_name=${target.chartName} AND instance_id=${target.instanceId}`
      return Effect.flatMap(large(where, maxMessageSize!), (rows) =>
        // The same error, so that everybody treats it as before.
        rows.length ? Effect.fail(first as E) : checked,
      )
    })
  }
  head(target: Target, lock: "write" | "read" | "none" = "none") {
    const { sql } = this.db
    return this.readable(
      target,
      (where, max) => sql`SELECT 1 FROM ${this.db.table("heads")} WHERE ${where}
          AND octet_length(head_json)+COALESCE(octet_length(fields_json),0)>${max}
        UNION ALL SELECT 1 FROM ${this.db.table("head_fields")} WHERE ${where}
          AND octet_length(value_json)>${max} LIMIT 1`,
      Fields.read(this.db, target, lock),
    )
  }

  /** Serializes birth without manufacturing a visible instance. A crash between
   * reservation and provider installation leaves an unexposed grant. */
  reserve(who: Target, verify: Effect.Effect<void, import("./Database.js").Failure> = Effect.void) {
    const { db } = this
    const { sql } = db
    const heads = db.table("heads")
    return db.transaction(
      Effect.gen(function* () {
        // External transactions bypass Database.setup. A snapshot taken before
        // waiting for a concurrent purge cannot see its retirement marker.
        if (db.pg) {
          const [level] = yield* sql<{ transaction_isolation: string }>`SHOW transaction_isolation`
          if (level?.transaction_isolation !== "read committed")
            return yield* failure(who, "ReserveRequiresReadCommitted", level?.transaction_isolation)
        }
        yield* verify
        const [row] = yield* sql<{ epoch: number; start_id: string }>`INSERT INTO ${heads}
        (chart_name,instance_id,seq,epoch,start_id,status,head_json,updated_at)
        VALUES (${who.chartName},${who.instanceId},0,1,${Identity.random()},'unborn','{}',0)
        ON CONFLICT(chart_name,instance_id) DO UPDATE SET
          epoch=${heads}.epoch+1 RETURNING epoch,start_id`
        if (!row) return yield* stale(who)
        // A concurrent purge can commit while INSERT waits. Read its mark in
        // a new statement, after taking the head lock, so PostgreSQL sees it.
        if (row.epoch === 1) {
          const digest = Identity.digest(JSON.stringify([who.chartName, who.instanceId]))
          const [last] = yield* sql<{
            epoch: number
            next_start: string
          }>`SELECT epoch,next_start FROM ${db.table("retired")}
            WHERE address_digest=${digest}`
          if (last) {
            row.epoch = last.epoch + 1
            row.start_id = last.next_start
            yield* sql`UPDATE ${heads} SET epoch=${row.epoch},start_id=${row.start_id}
              WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}`
          }
        }
        // Serialize takeover with *consumption* on the claimed row itself.
        // A cross-mailbox acknowledgement must not take the sender head after
        // locking the receiver (a child may concurrently lock its ancestors).
        // If DELETE won, its decision committed first. Otherwise a delayed
        // DELETE rechecks claim_epoch and status on this newer tuple.
        if (row.epoch > 1)
          yield* sql`UPDATE ${db.table("duties")} SET status='pending',claim_epoch=NULL
        WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}
          AND status='delivering' AND claim_epoch<${row.epoch}`
        const reserved: Reserved = {
          chartName: who.chartName,
          instanceId: who.instanceId,
          epoch: row.epoch,
          startId: row.start_id,
        }
        return reserved
      }),
    )
  }
  members(target: Target) {
    const { sql } = this.db
    return this.readable(
      target,
      (where, max) => sql`SELECT 1 FROM ${this.db.table("members")} WHERE ${where}
          AND octet_length(member_json)+COALESCE(octet_length(fields_json),0)>${max}
        UNION ALL SELECT 1 FROM ${this.db.table("member_fields")} WHERE ${where}
          AND octet_length(value_json)>${max} LIMIT 1`,
      Members.read(this.db, target),
    )
  }

  /** The epoch has its own predicate. An unchanged seq cannot authorize an
   * old owner after a handoff. No rows in another table change on a miss. */
  compareAndSet(target: Target, change: Commit) {
    return this.db.transaction(
      Effect.flatMap(this.authorize(target, change), (prior) => this.advance(target, change, prior)),
    )
  }

  private advance(target: Target, change: Commit, prior: LockedHead) {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId } = target
    const { epoch, previous, status, encoded, step, through } = change
    return Effect.gen(function* () {
      if (previous + 1 !== step.seq) return yield* stale(target)
      const parts = yield* Effect.try({
        try: () => Fields.pack(encoded),
        catch: () => failure(target, "InvalidCheckpointFields", step.seq),
      })
      const rows = Fields.headRows(prior.metadata_bytes ?? 0, status)
      yield* Fields.checkSize(db, target, parts, rows, change.lineage)
      const [row] = yield* sql<{
        seq: number
      }>`UPDATE ${db.table("heads")} SET seq=${step.seq},status=CASE WHEN incident_id IS NULL THEN ${status} ELSE 'parked' END,head_json=${parts.body},fields_json=${parts.index},
        manifest_digest=COALESCE(${named(change)},manifest_digest),birth_digest=COALESCE(${change.birthDigest ?? null},birth_digest),
        updated_at=${step.occurred_at},through=${through}
        WHERE chart_name=${chartName} AND instance_id=${instanceId} AND epoch = ${epoch} AND seq = ${previous} RETURNING seq`
      if (!row) return yield* stale(target)
      if (change.lineage !== undefined) yield* Manifests.save(db, change.lineage)
      if (prior.fields_json !== null || parts.index !== null)
        yield* Fields.save(db, target, prior.fields_json, parts, change)
    })
  }
  private authorize(target: Target, change: Commit, migration?: MigrationCommit) {
    const { db } = this
    const { sql } = db
    // Count the text the UPDATE will leave in the other columns, except for the
    // three that an incident changes: headRows counts those. Use the locked row
    // for retained values without bringing them back to the client.
    const metadata = db.pg
      ? sql`,octet_length(chart_name)+octet_length(instance_id)+octet_length(start_id)
          +COALESCE(octet_length(COALESCE(${named(change)},manifest_digest)),0)
          +COALESCE(octet_length(COALESCE(${change.birthDigest ?? null},birth_digest)),0) AS metadata_bytes`
      : sql.literal("")
    const head = sql<LockedHead>`SELECT incident_id,status,seq,fields_json${metadata}
      FROM ${db.table("heads")} WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId}
        AND start_id=${change.startId}${db.lock}`
    return Effect.gen(function* () {
      // The lock serializes an opener even if this is the very first fence.
      const [current] = yield* head
      if (migration?.lockProviders) yield* migration.lockProviders
      const birth = yield* Births.lookup(db, target).pipe(
        Effect.catchTag("InstanceNotStarted", () =>
          Effect.fail(failure(target, "OwnershipFenceClosed", "MissingBirth")),
        ),
      )
      const ancestors = birth ? ancestry(birth) : []
      const expiry = !migration && !!birth && (yield* retainedExpiry(db, target, change))
      const cancelling = !migration && !!birth && change.status === "cancelled"
      if (birth && !expiry && !cancelling) {
        const verify = migration ? requireMigrationOwner : Births.requireOpen
        yield* verify(db, target, birth).pipe(
          Effect.catchTag("InstanceParked", () =>
            Effect.fail(failure(target, "OwnershipFenceClosed", "ParkedAncestor")),
          ),
        )
      } else if (birth) {
        // A closed ownership edge can still owe cancellation or settlement.
        yield* Births.lockAbove(db, ancestors)
      }
      if (!current) return yield* stale(target)
      if (migration) yield* Births.lockBelow(db, target)
      const fences = yield* openFences(db, [...ancestors, target])
      if (migration) {
        const conflict = verifyFences(
          target,
          ancestors,
          fences,
          migration.migrationEpoch,
          migration.migrationId,
        )
        if (conflict) return yield* conflict
        if (current.incident_id !== null || current.status === "parked")
          return yield* failure(target, "MigrationParkedInstance", current.seq)
        if (current.seq !== change.previous || !current.seq) return yield* stale(target)
        if (
          birth &&
          change.status === "running" &&
          (current.status !== "running" || !(yield* parentLists(db, birth, "Running")))
        )
          return yield* failure(target, "MigrationChildNotActive", current.status)
      } else if (fences.length) {
        const self = fences.some(
          (f) => f.chart_name === target.chartName && f.instance_id === target.instanceId,
        )
        const acknowledged =
          cancelling &&
          change.cleanupEpoch &&
          change.step.event_json === '{"_tag":"Cancel"}' &&
          fences.every((f) => f.migration_epoch === change.cleanupEpoch)
        if (self || (!expiry && !acknowledged))
          return yield* failure(target, "MigrationFenceActive", fences[0]!.migration_epoch)
      }
      return current
    })
  }

  commit(target: Target, change: Commit) {
    return this.write(target, change)
  }

  commitMigration(target: Target, change: MigrationCommit) {
    return this.write(target, change, change)
  }

  private write(target: Target, change: Commit, migration?: MigrationCommit) {
    const { db } = this
    const { sql } = db
    const { chartName, instanceId } = target
    const { step, put, remove } = change
    const event = migration
      ? JSON.stringify({
          _tag: "Migrate",
          migrationId: migration.migrationId,
          sourceSeq: change.previous,
          epoch: migration.migrationEpoch,
        })
      : step.event_json
    const check = this.authorize(target, change, migration)
    const advance = (prior: LockedHead) => this.advance(target, change, prior)
    return db.transaction(
      Effect.gen(function* () {
        const prior = yield* check
        const members = yield* Members.pack(db, target, put)
        yield* advance(prior)
        yield* Members.save(db, target, members, remove)
        const keep = db.retention > 0 || db.redeliveryWindowMs > 0 || change.oldestActivitySeq !== undefined
        if (keep)
          yield* sql`INSERT INTO ${db.table("steps")}
        (chart_name,instance_id,seq,occurred_at,event_json,provenance_json,trace_json,undo_json,rules)
        VALUES(${chartName},${instanceId},${step.seq},${step.occurred_at},${event},${step.provenance_json},${step.trace_json},${step.undo_json},${step.rules ?? null})`
        const pins = Object.entries(change.providerRevisions ?? {}).map(([provider_id, revision]) => ({
          provider_id,
          revision,
        }))
        if (keep && pins.length)
          yield* sql`INSERT INTO ${db.table("step_providers")}(chart_name,instance_id,seq,provider_id,revision)
            SELECT ${chartName},${instanceId},${step.seq},p.* FROM (${db.rows(pins, { provider_id: "text", revision: "bigint" })}) AS p`
        let through = Math.min(step.seq - db.retention, (change.oldestActivitySeq ?? step.seq + 1) - 1)
        if (through > 0) {
          const owned = sql`chart_name=${chartName} AND instance_id=${instanceId}`
          // Keep a contiguous suffix even when the clock moves backwards.
          if (db.redeliveryWindowMs > 0) {
            const [first] = yield* sql<{ seq: number }>`SELECT seq FROM ${db.table("steps")}
              WHERE ${owned} AND occurred_at>=${step.occurred_at - db.redeliveryWindowMs}
              ORDER BY seq LIMIT 1`
            if (first) through = Math.min(through, first.seq - 1)
          }
          if (through > 0)
            yield* sql.batch([
              sql`DELETE FROM ${db.table("steps")} WHERE ${owned} AND seq<=${through}`,
              sql`DELETE FROM ${db.table("step_providers")} WHERE ${owned} AND seq<=${through}`,
            ])
        }
        if (migration) {
          const { migrationId, migrationEpoch, duties = [] } = migration
          if (
            duties.some(
              (d) => d.chart_name !== chartName || d.instance_id !== instanceId || d.seq !== step.seq,
            )
          )
            return yield* failure(target, "MigrationDutyMismatch", step.seq)
          yield* new Duties(db).enqueue(duties)
          if (migration.writeSidecars) yield* migration.writeSidecars
          yield* sql`INSERT INTO ${db.table("migration_receipts")}
            (chart_name,instance_id,migration_id,source_seq,target_seq,migration_epoch,committed_at)
            VALUES(${chartName},${instanceId},${migrationId},${change.previous},${step.seq},${migrationEpoch},${step.occurred_at})`
          const [closed] = yield* sql`UPDATE ${db.table("migration_fences")}
            SET status='closed',updated_at=${step.occurred_at}
            WHERE chart_name=${chartName} AND instance_id=${instanceId} AND migration_id=${migrationId}
              AND migration_epoch=${migrationEpoch} AND status='open' RETURNING migration_epoch`
          if (!closed) return yield* failure(target, "StaleMigrationEpoch", migrationEpoch)
        }
      }),
    )
  }

  /** Compare a canonical digest even after the corresponding diary step
   * has gone. The address and key alone survive the expiry transition, which
   * `readOnly` leaves to somebody else. */
  receipt(who: Target, address: string, key: string, digest: string, now: number, readOnly = false) {
    const { db } = this
    const { sql } = db
    const where = sql`chart_name=${who.chartName} AND instance_id=${who.instanceId} AND address=${address} AND receipt_key=${JSON.stringify(key)}`
    const table = db.table("receipts")
    return Effect.gen(function* () {
      const [row] = yield* sql<{
        content_digest: string | null
        position_seq: number | null
        expires_at: number | null
      }>`SELECT content_digest,position_seq,expires_at FROM ${table} WHERE ${where}`
      if (!row) return
      if (
        row.content_digest === null ||
        row.position_seq === null ||
        (row.expires_at !== null && row.expires_at <= now)
      ) {
        if (row.content_digest !== null && !readOnly)
          yield* sql`UPDATE ${table} SET content_digest=NULL,position_seq=NULL,expires_at=NULL WHERE ${where}`
        // Return this as an ordinary value so the tombstone can commit.
        return new Engine.ReceiptExpired({ ...who, address, key })
      }
      if (row.content_digest !== digest) return new Engine.Conflict({ ...who, address, key })
      return Engine.CommandReceipt.make({
        outcome: "Handled",
        position: { chart: who.chartName, instance: who.instanceId, seq: row.position_seq },
        address,
        key,
        contentDigest: digest,
        ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
      })
    })
  }
  record(receipt: Engine.CommandReceipt, sentKey?: string) {
    const { db } = this
    const { sql } = db
    const { position, address, key, contentDigest, expiresAt } = receipt
    const values = (id: string) =>
      sql`(${position.chart},${position.instance},${address},${JSON.stringify(id)},${contentDigest},${position.seq},${expiresAt ?? null})`
    return sql`INSERT INTO ${db.table("receipts")}(chart_name,instance_id,address,receipt_key,content_digest,position_seq,expires_at)
      VALUES ${values(key)}${sentKey === undefined ? sql`` : sql`,${values(sentKey)}`}`
  }
}

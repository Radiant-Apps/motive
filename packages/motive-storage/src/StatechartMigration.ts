import { Cause, Clock, Context, Effect, Equal, Option, Schedule, Schema } from "effect"
import { SqlError } from "effect/sql"
import type { Fragment } from "effect/sql/Statement"
import { Migration } from "@radiantops/motive"
import {
  Delivery,
  Engine,
  Identity,
  ruleDigest,
  type Decision,
  type Declaration as Chart,
  type Snapshot,
} from "@radiantops/motive/driver"
import { admitKey, outcomes, report, TreeUpgrade } from "@radiantops/motive/internal"
import { driverStorage, type StatechartStorage, type DriverStorage as Storage } from "./Storage.js"
import {
  coordinateColumns,
  failure,
  transactionFailure,
  transient,
  type Database,
  type Failure,
  type Target,
} from "./Database.js"
import * as Births from "./Births.js"
import { expectResults } from "./ChildResults.js"
import * as Fields from "./Fields.js"
import * as Manifests from "./Manifests.js"
import { columnsOf } from "./Migrations.js"
import {
  ancestry,
  coordinates,
  openFences,
  requireMigrationOwner,
  targetKey,
  verifyFences,
  type Head,
  type MigrationCommit,
} from "./Heads.js"

const identity = { chartName: Schema.String, instanceId: Schema.String }
export class MigrationFenceActive extends Schema.TaggedError<
  MigrationFenceActive,
  { readonly brand: unique symbol }
>()("MigrationFenceActive", identity) {}
export class MissingAncestorFence extends Schema.TaggedError<
  MissingAncestorFence,
  { readonly brand: unique symbol }
>()("MissingAncestorFence", identity) {}
export class StaleMigrationEpoch extends Schema.TaggedError<
  StaleMigrationEpoch,
  { readonly brand: unique symbol }
>()("StaleMigrationEpoch", identity) {}
export class ChildMigrationAcknowledgementMismatch extends Schema.TaggedError<
  ChildMigrationAcknowledgementMismatch,
  { readonly brand: unique symbol }
>()("ChildMigrationAcknowledgementMismatch", identity) {}
export class MigrationParkedInstance extends Schema.TaggedError<
  MigrationParkedInstance,
  { readonly brand: unique symbol }
>()("MigrationParkedInstance", identity) {}
export class MigrationCycleDetected extends Schema.TaggedError<
  MigrationCycleDetected,
  { readonly brand: unique symbol }
>()("MigrationCycleDetected", identity) {}
export class MigrationSourceNotFound extends Schema.TaggedError<
  MigrationSourceNotFound,
  { readonly brand: unique symbol }
>()("MigrationSourceNotFound", identity) {}
export class MigrationDeclarationMismatch extends Schema.TaggedError<
  MigrationDeclarationMismatch,
  { readonly brand: unique symbol }
>()("MigrationDeclarationMismatch", identity) {}
export class ChildDeclarationMismatch extends Schema.TaggedError<
  ChildDeclarationMismatch,
  { readonly brand: unique symbol }
>()("ChildDeclarationMismatch", identity) {}
export class MigrationSourceChanged extends Schema.TaggedError<
  MigrationSourceChanged,
  { readonly brand: unique symbol }
>()("MigrationSourceChanged", identity) {}
export class MigrationChildNotActive extends Schema.TaggedError<
  MigrationChildNotActive,
  { readonly brand: unique symbol }
>()("MigrationChildNotActive", identity) {}
export type MigrationError =
  | MigrationFenceActive
  | MissingAncestorFence
  | StaleMigrationEpoch
  | ChildMigrationAcknowledgementMismatch
  | MigrationParkedInstance
  | MigrationCycleDetected
  | MigrationSourceNotFound
  | MigrationDeclarationMismatch
  | ChildDeclarationMismatch
  | MigrationSourceChanged
  | MigrationChildNotActive
  | Failure
function conflict(target: Target, error: Engine.StorageError): MigrationError {
  switch (error.operation) {
    case "MigrationFenceActive":
      return new MigrationFenceActive(target)
    case "MissingAncestorFence":
      return new MissingAncestorFence(target)
    case "StaleMigrationEpoch":
      return new StaleMigrationEpoch(target)
    case "MigrationParkedInstance":
      return new MigrationParkedInstance(target)
    case "MigrationChildNotActive":
      return new MigrationChildNotActive(target)
    case "ChildMigrationAcknowledgementMismatch":
      // The step of a child can fail for its parent.
      return new ChildMigrationAcknowledgementMismatch({
        chartName: error.chartName,
        instanceId: error.instanceId,
      })
    case "StaleEpochOrSequence":
      return new MigrationSourceChanged(target)
    default:
      return error
  }
}
export interface Receipt extends Target {
  readonly migrationId: string
  readonly sourceSeq: number
  readonly seq: number
  readonly epoch: string
  readonly committedAt: number
}
interface ReceiptRow {
  readonly chart_name: string
  readonly instance_id: string
  readonly migration_id: string
  readonly source_seq: number
  readonly target_seq: number
  readonly migration_epoch: string
  readonly committed_at: number
}
function receipt(row: ReceiptRow): Receipt {
  return {
    chartName: row.chart_name,
    instanceId: row.instance_id,
    migrationId: row.migration_id,
    sourceSeq: row.source_seq,
    seq: row.target_seq,
    epoch: row.migration_epoch,
    committedAt: row.committed_at,
  }
}
export function deriveEpoch(input: {
  readonly root: Target
  readonly sourceSeq: number
  readonly migrationId: string
}): string {
  return Identity.digest(
    JSON.stringify([
      "Migrate/v1",
      input.root.chartName,
      input.root.instanceId,
      input.sourceSeq,
      input.migrationId,
    ]),
  )
}

export interface Fence {
  readonly target: Target
  readonly root?: Target
  readonly sourceSeq: number
  readonly migrationId: string
  readonly epoch: string
}
interface Opening extends Fence {
  readonly root: Target
}
type Opened = { chart_name: string; instance_id: string; created_at: number }
function insertFences(db: Database, reservations: readonly Opening[], now: number) {
  const { sql } = db
  const fences = db.table("migration_fences")
  const batch = db.rows(
    reservations.map(({ target, root, epoch, migrationId }, position) => ({
      chart_name: target.chartName,
      instance_id: target.instanceId,
      migration_epoch: epoch,
      root_chart: root.chartName,
      root_instance: root.instanceId,
      migration_id: migrationId,
      position,
    })),
    {
      ...coordinateColumns,
      migration_epoch: "text",
      root_chart: "text",
      root_instance: "text",
      migration_id: "text",
      position: "integer",
    },
  )
  return Effect.gen(function* () {
    // Wall time can repeat or go backwards. Advance this row's creation time on every
    // reopening. Recovery still uses the actual update time.
    const opened = yield* sql<Opened>`INSERT INTO ${fences}
        (chart_name,instance_id,migration_epoch,root_chart,root_instance,migration_id,status,created_at,updated_at)
        SELECT chart_name,instance_id,migration_epoch,root_chart,root_instance,migration_id,'open',${now},${now}
        FROM (${batch}) AS input WHERE true ORDER BY position
        ON CONFLICT(chart_name,instance_id) DO UPDATE SET migration_epoch=excluded.migration_epoch,
          root_chart=excluded.root_chart,root_instance=excluded.root_instance,migration_id=excluded.migration_id,
          status='open',updated_at=excluded.updated_at,
          created_at=CASE WHEN ${fences}.created_at >= excluded.created_at
            THEN ${fences}.created_at + 1 ELSE excluded.created_at END
          WHERE ${fences}.status='closed' RETURNING chart_name,instance_id,created_at`
    if (opened.length !== reservations.length) {
      const keys = new Set(opened.map((r) => JSON.stringify([r.chart_name, r.instance_id])))
      return yield* new MigrationFenceActive(
        reservations.find((r) => !keys.has(targetKey(r.target)))!.target,
      )
    }
    return opened
  })
}
function checkHead(
  target: Target,
  row: Pick<Head, "seq" | "status" | "incident_id"> | undefined,
  expected?: number,
) {
  if (!row?.seq) return new MigrationSourceNotFound(target)
  if (row.incident_id !== null || row.status === "parked") return new MigrationParkedInstance(target)
  if (expected !== undefined && row.seq !== expected) return new MigrationSourceChanged(target)
}
/** A child step locks its own head before it waits on its ancestors. Take
 * every head before any lifecycle lock, descendants first. PostgreSQL sorts by
 * the immutable input ordinal before locking h. SQLite already owns the writer. */
function orderedHeads(db: Database, topDown: readonly Target[]) {
  const { sql } = db
  const upwards = coordinates(topDown)
    .reverse()
    .map((row, position) => ({ ...row, position }))
  return sql`FROM ${db.table("heads")} AS h
    JOIN (${db.rows(upwards, { ...coordinateColumns, position: "integer" })}) AS input
      ON (h.chart_name,h.instance_id)=(input.chart_name,input.instance_id)
    ORDER BY input.position${db.pg ? sql` FOR UPDATE OF h` : sql.literal("")}`
}

/** Reserve only the path to one child, without upgrading the ancestors. */
function openPath(db: Database, request: Fence, now: number, owner: Head, birth: Births.Origin) {
  const { target, epoch, migrationId } = request
  const path = [...ancestry(birth), target]
  const root = path[0]!
  return Effect.gen(function* () {
    const rows = yield* db.sql<Fields.Physical>`SELECT ${columnsOf(db, "heads", (name) => "h." + name)}
      ${orderedHeads(db, path)}`
    const locked = yield* Fields.locked(db, rows)
    if (locked.length !== path.length) {
      const present = new Set(
        locked.map((r) => targetKey({ chartName: r.chart_name, instanceId: r.instance_id })),
      )
      return yield* new MigrationSourceNotFound(
        [...path].reverse().find((t) => !present.has(targetKey(t)))!,
      )
    }
    const leaf = locked[0]!
    if (leaf.epoch !== owner.epoch || leaf.start_id !== owner.start_id)
      return yield* new MigrationSourceChanged(target)
    const heads = locked.reverse()
    // The owner check verifies every immutable birth and ownership edge. Only
    // the selected child may be a closed attempt still held for retry.
    yield* Births.lockPath(db, path, "exclusive")
    for (const [i, who] of path.entries()) {
      const invalid = checkHead(who, heads[i], i === path.length - 1 ? request.sourceSeq : undefined)
      if (invalid) return yield* invalid
    }
    yield* requireMigrationOwner(db, target, birth).pipe(
      Effect.catchTag("InstanceParked", () => Effect.fail(new MigrationParkedInstance(target))),
    )
    if (!epoch || !migrationId) return yield* new MigrationDeclarationMismatch(root)
    const opened = yield* insertFences(
      db,
      path.map((target, i) => ({ target, root, epoch, migrationId, sourceSeq: heads[i]!.seq })),
      now,
    )
    return { opened, anchor: heads[0]! }
  })
}
function open(store: Storage, request: Fence, now: number, supplied = false, owner?: Head) {
  const { db } = store
  const { target, sourceSeq, epoch, migrationId } = request
  return db.transaction(
    Effect.gen(function* () {
      const birth = yield* Births.lookup(db, target).pipe(
        Effect.catchTag("InstanceNotStarted", () => Effect.fail(new MigrationSourceNotFound(target))),
      )
      const [head] = yield* db.sql<
        Pick<Head, "seq" | "epoch" | "start_id" | "status" | "incident_id">
      >`SELECT seq,epoch,start_id,status,incident_id FROM ${db.table("heads")}
        WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId}${db.lock}`
      const ancestors = birth ? ancestry(birth) : []
      const root = ancestors[0] ?? target
      if (request.root && targetKey(request.root) !== targetKey(root))
        return yield* new StaleMigrationEpoch(target)
      if (birth) {
        yield* requireMigrationOwner(db, target, birth).pipe(
          Effect.catchTag("InstanceParked", () => Effect.fail(new MigrationParkedInstance(target))),
        )
      }
      yield* Births.lockBelow(db, target)
      const invalid = checkHead(target, head, sourceSeq)
      if (invalid) return yield* invalid
      if (owner && (head?.epoch !== owner.epoch || head.start_id !== owner.start_id))
        return yield* new MigrationSourceChanged(target)
      const rows = yield* openFences(db, [...ancestors, target])
      const mismatch = verifyFences(target, ancestors, rows, epoch)
      if (mismatch) return yield* conflict(target, mismatch)
      const self = rows.find(
        (r) => r.chart_name === target.chartName && r.instance_id === target.instanceId,
      )
      if (self) {
        if (!supplied) return yield* new MigrationFenceActive(target)
        if (self.migration_epoch !== epoch || self.migration_id !== migrationId)
          return yield* new StaleMigrationEpoch(target)
        return []
      }
      if (supplied && !birth) return yield* new StaleMigrationEpoch(target)
      if (!epoch || !migrationId) return yield* new MigrationDeclarationMismatch(target)
      return yield* insertFences(db, [{ ...request, root }], now)
    }),
  )
}
/** An explicit reservation is useful for a grandchild-only rollout. */
export function beginMigrationFence(request: Fence) {
  const { target, migrationId, epoch } = request
  return Effect.gen(function* () {
    // These names come from an operator's own code, so nothing has checked them.
    yield* admitKey(target, "MigrationId", migrationId)
    yield* admitKey(target, "MigrationEpoch", epoch)
    yield* open(yield* driverStorage, request, yield* Clock.currentTimeMillis)
  })
}
/** The fences that one attempt has opened. */
interface Reservation {
  readonly epoch: string
  readonly opened: readonly Opened[]
}
/** Another attempt can use the same epoch: on a new machine at the same address, or once this one has finished and only
 * its wake is still running. Leave its fences open. */
function ours(db: Database, source: Head, { epoch, opened }: Reservation) {
  const keys = db.rows(opened, { ...coordinateColumns, created_at: "double precision" })
  return db.sql`migration_epoch=${epoch} AND (chart_name,instance_id,created_at) IN (${keys}) AND EXISTS (SELECT 1 FROM ${db.table("heads")}
    WHERE chart_name=${source.chart_name} AND instance_id=${source.instance_id}
      AND start_id=${source.start_id} AND seq=${source.seq})`
}
function close({ db }: Storage, target: Target, which: Fragment) {
  return db.transaction(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const [row] =
        yield* db.sql`UPDATE ${db.table("migration_fences")} SET status='closed',updated_at=${now}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId} AND ${which}
      RETURNING migration_epoch`
      if (!row) return yield* new StaleMigrationEpoch(target)
    }),
  )
}
export function closeMigrationFence(request: { readonly target: Target; readonly epoch: string }) {
  return Effect.flatMap(driverStorage, (store) =>
    close(store, request.target, store.db.sql`migration_epoch=${request.epoch}`),
  )
}
export function abort({ epoch }: { readonly epoch: string }) {
  return Effect.flatMap(driverStorage, ({ db }) =>
    db.transaction(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const rows =
          yield* db.sql`UPDATE ${db.table("migration_fences")} SET status='closed',updated_at=${now}
      WHERE migration_epoch=${epoch} AND status='open' RETURNING migration_epoch`
        return rows.length
      }),
    ),
  )
}
/** Operator-supplied cutoff. Never split an epoch with a recently opened
 * descendant or a recent receipt, even if the root itself looks old. */
export function recoverOrphaned({ beforeMs }: { readonly beforeMs: number }) {
  return Effect.flatMap(driverStorage, ({ db }) =>
    db.transaction(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const table = db.table("migration_fences")
        const rows = yield* db.sql<{
          migration_epoch: string
        }>`UPDATE ${table} SET status='closed',updated_at=${now}
      WHERE status='open' AND migration_epoch IN (
        SELECT f.migration_epoch FROM ${table} AS f GROUP BY f.migration_epoch
        HAVING MAX(f.updated_at)<${beforeMs})
      AND NOT EXISTS(SELECT 1 FROM ${db.table("migration_receipts")} AS r
        WHERE r.migration_epoch=${table}.migration_epoch AND r.committed_at>=${beforeMs})
      RETURNING migration_epoch`
        return [...new Set(rows.map((r) => r.migration_epoch))].sort()
      }),
    ),
  )
}
export function findMigrationReceipt({
  target,
  migrationId,
  sourceSeq,
}: {
  readonly target: Target
  readonly migrationId: string
  readonly sourceSeq?: number
}) {
  return Effect.flatMap(driverStorage, ({ db }) => {
    const { sql } = db
    const source = sourceSeq === undefined ? sql`r.target_seq=h.seq` : sql`r.source_seq=${sourceSeq}`
    return Effect.map(
      sql<ReceiptRow>`SELECT ${columnsOf(db, "migration_receipts", (name) => "r." + name)} FROM ${db.table("migration_receipts")} AS r
      LEFT JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(r.chart_name,r.instance_id)
      WHERE r.chart_name=${target.chartName} AND r.instance_id=${target.instanceId}
        AND r.migration_id=${migrationId} AND ${source}`,
      (rows) => rows[0] && receipt(rows[0]),
    )
  })
}
export function listReceiptsByEpoch({ epoch }: { readonly epoch: string }) {
  return Effect.flatMap(driverStorage, ({ db }) =>
    Effect.map(
      db.sql<ReceiptRow>`SELECT ${columnsOf(db, "migration_receipts")} FROM ${db.table("migration_receipts")}
      WHERE migration_epoch=${epoch} ORDER BY committed_at,chart_name,instance_id,source_seq`,
      (rows) => rows.map(receipt),
    ),
  )
}

export interface Read {
  readonly target: Target
  readonly from: Chart
  readonly to: Chart
  readonly head: Head
  readonly epoch: string
  readonly migrationId: string
  readonly store: Storage
}
export interface Plan extends Decision {
  readonly aliases: readonly Migration.RetainedAddress[]
  readonly retained: readonly Snapshot.Member[]
  readonly cancelled: readonly Migration.ChildBirth[]
  readonly withdrawn: readonly Migration.BoundOutput[]
  readonly dispositions: Migration.Dispositions
}
export type ParticipantError = MigrationError | Engine.Fault | Schema.SchemaError
export interface PreparedWrite {
  readonly providerRevisions?: Readonly<Record<string, number>>
  /** Encoded and re-decoded by the destination owner before stopping fibers. */
  readonly encoded: string
  readonly put: MigrationCommit["put"]
  readonly remove: MigrationCommit["remove"]
  readonly duties?: MigrationCommit["duties"]
  readonly through?: number
  readonly provenance?: string
  readonly undo?: string
  readonly lockProviders?: NonNullable<MigrationCommit["lockProviders"]>
  readonly writeSidecars?: NonNullable<MigrationCommit["writeSidecars"]>
  readonly stop: Effect.Effect<number | void, ParticipantError>
  readonly wake: Effect.Effect<void, ParticipantError>
}
export interface Decoded {
  readonly snapshot: Snapshot.Frame
  readonly source?: Partial<Omit<Migration.Source<Chart>, "snapshot">>
  readonly options?: Migration.PrepareOptions<ParticipantError>
  readonly prepare: (plan: Plan) => Effect.Effect<PreparedWrite, ParticipantError>
}
/** The owner loads its complete resume plan and captures registration services
 * in the returned closures. Only writeSidecars executes in the SQL transaction.
 * Storage owns the CAS, receipt and fence. Wake observes a committed head. */
export interface Participant {
  /** Runs for every machine of a tree before the first of them commits. */
  readonly check?: (request: Read) => Effect.Effect<void, ParticipantError>
  readonly decode: (request: Read) => Effect.Effect<Decoded, ParticipantError>
  /** True if the destination release saved this checkpoint. False if it did
   * not. Undefined, like a missing check, if only a migration receipt can tell. */
  readonly upgraded?: (request: Pick<Read, "from" | "to" | "head">) => boolean | undefined
}
export class MigrationParticipant extends Context.Service<MigrationParticipant, Participant>()(
  "@radiantops/motive-storage/MigrationParticipant",
) {}
export interface Callbacks<E = never, R = never> {
  readonly resolveTimer?: (
    request: Migration.TimerRequest,
  ) => Effect.Effect<import("effect").DateTime.Utc, E, R>
  readonly cancelChild?: (
    request: Migration.ChildRequest & { readonly epoch: string },
  ) => Effect.Effect<Migration.ChildAcknowledgement, E, R>
}
interface Position {
  readonly migrationId: string
  readonly sourceSeq: number
  readonly seq: number
  readonly epoch: string
}
export interface Migrated extends Position {
  readonly _tag: "Migrated"
}
export interface AlreadyMigrated extends Position {
  readonly _tag: "AlreadyMigrated"
}
export type Result = Migrated | AlreadyMigrated
interface Current extends Head {
  readonly receipt_id: string | null
  readonly receipt_epoch: string | null
}
function already(head: Current, migrationId: string): AlreadyMigrated | undefined {
  if (head.receipt_id === migrationId && head.receipt_epoch !== null)
    return {
      _tag: "AlreadyMigrated",
      migrationId,
      sourceSeq: head.seq - 1,
      seq: head.seq,
      epoch: head.receipt_epoch,
    }
}
/** A receipt miss followed by a separate head read can see a concurrent
 * migration as a fresh source. Read both sides of the decision together. */
function current(db: Database, target: Target, migrationId: string) {
  return Effect.map(
    db.sql<Current>`SELECT ${columnsOf(db, "heads", (name) => "h." + name)},${Manifests.column(db)},r.migration_id AS receipt_id,r.migration_epoch AS receipt_epoch
    FROM ${db.table("heads")} AS h LEFT JOIN ${db.table("migration_receipts")} AS r
      ON (r.chart_name,r.instance_id,r.target_seq)=(h.chart_name,h.instance_id,h.seq)
        AND r.migration_id=${migrationId}
    WHERE h.chart_name=${target.chartName} AND h.instance_id=${target.instanceId}`,
    (rows) => rows[0],
  )
}
interface Execution {
  /** Its parent, if that is on the new release already. Then no step of it follows. */
  readonly upgradedParent?: Target | undefined
  readonly target: Target
  readonly head: Head
  readonly store: Storage
  readonly participant: Participant
  readonly epoch: string
}
/** Check the children of the parent's step against what they have saved. One that
 * it drops must have ended, however that happened, and loses its link here. One
 * that has not started yet can stay. `expectResults` looks at the others. Include
 * the birth address even when a retained site moved. A machine whose grant is
 * released must have stopped, however far below, whatever `cancelChild` answered.
 * Take no locks. `Births.lockBelow` already keeps the children's steps out, and
 * one that waits for it holds its own head. */
function settleChildren(db: Database, target: Target, plan: Plan) {
  const { sql } = db
  const origins = new Map(plan.aliases.map((a) => [a.ref, a.origin]))
  const children = plan.retained.flatMap((m) => {
    const site = plan.snapshot.program.mounts[m.mount]!
    if (site.site.kind !== "Child" || m.refusal !== undefined) return []
    return [
      {
        chart_name: site.tag,
        instance_id: Identity.child(m),
        generation: m.ref,
        attempt: m.attempt,
        mount_id: origins.get(m.ref) ?? site.id,
        member_key: JSON.stringify(m.key ?? null),
        dropped: 0,
      },
    ]
  })
  for (const { child, ref, attempt, origin } of plan.cancelled) {
    children.push({
      chart_name: child.chartName,
      instance_id: Identity.child({ ref, attempt }),
      generation: ref,
      attempt,
      mount_id: origin.mountId,
      member_key: JSON.stringify(origin.key ?? null),
      dropped: 1,
    })
  }
  // Only a cancelled child lets the core release a grant, so without children there is none.
  if (children.length === 0) return Effect.void
  const holders = (plan.dispositions.resourceGrants ?? []).flatMap(({ action, grant }) =>
    action === "Release" ? [grant.owner] : [],
  )
  const expected = db.rows(children, {
    ...coordinateColumns,
    generation: "text",
    attempt: "integer",
    mount_id: "text",
    member_key: "text",
    dropped: "integer",
  })
  return Effect.gen(function* () {
    const rows = yield* sql<{
      ancestors_json: string
      status: string | null
      dropped: number
    }>`SELECT b.ancestors_json,h.status,e.dropped FROM ${db.table("births")} AS b
      JOIN (${expected}) AS e ON (e.chart_name,e.instance_id,e.generation,e.attempt,e.mount_id,e.member_key)=
        (b.child_chart,b.child_instance,b.generation,b.attempt,b.mount_id,b.member_key)
      LEFT JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance)
      WHERE b.parent_chart=${target.chartName} AND b.parent_instance=${target.instanceId}`
    const chain = JSON.stringify(plan.snapshot.ancestry.map(targetKey))
    if (
      rows.length !== children.length ||
      rows.some(
        (r) => (r.dropped && !isEnded(r.status)) || JSON.stringify(ancestry(r).map(targetKey)) !== chain,
      )
    )
      return yield* failure(target, "ChildMigrationAcknowledgementMismatch", children.length)
    if (holders.length) {
      const [running] = yield* sql`SELECT 1 FROM ${db.table("heads")}
        WHERE (chart_name,instance_id) IN (${db.rows(coordinates(holders), coordinateColumns)})
          AND status<>'cancelled' LIMIT 1`
      if (running) return yield* failure(target, "ChildMigrationAcknowledgementMismatch", holders.length)
    }
    yield* Births.create(
      db,
      [],
      plan.cancelled.map((birth) => birth.child),
    )
  })
}
/** End the children that the new parent drops. Their fences are in place, so no
 * child ends in the meantime. One that ended by itself needs nothing more. */
function endChildren<E, R>(
  db: Database,
  target: Target,
  requests: readonly Migration.ChildRequest[],
  cancelChild: Migration.PrepareOptions<E, R>["cancelChild"],
) {
  return Effect.gen(function* () {
    if (!requests.length) return
    const found = db.sql<
      Pick<Head, "chart_name" | "instance_id" | "status">
    >`SELECT chart_name,instance_id,status FROM ${db.table("heads")}
      WHERE (chart_name,instance_id) IN (${db.rows(coordinates(requests.map((r) => r.child)), coordinateColumns)})`
    const rows = yield* stored(db, target, found, "Read")
    const statuses = new Map(
      rows.map((h) => [targetKey({ chartName: h.chart_name, instanceId: h.instance_id }), h.status]),
    )
    for (const request of requests) {
      const { birth } = request
      const status = statuses.get(targetKey(birth.child))
      // Ask again about a cancelled child. Its handlers may still clean up.
      if (isEnded(status) && (status !== "cancelled" || !cancelChild)) continue
      if (!cancelChild) return yield* new ChildMigrationAcknowledgementMismatch(birth.child)
      const answer = yield* cancelChild(request)
      if (!Equal.equals(answer.birth, birth))
        return yield* new ChildMigrationAcknowledgementMismatch(birth.child)
    }
  })
}
/** The head that the upgrade was planned for, with all of its values. */
function sourceOf(store: Storage, target: Target, head: Head) {
  return Effect.filterOrFail(
    stored(store.db, target, store.head(target), "Read"),
    (source): source is Head =>
      source?.seq === head.seq && source.epoch === head.epoch && source.start_id === head.start_id,
    () => new MigrationSourceChanged(target),
  )
}
function publish<F extends Chart, T extends Chart, S extends Schema.Constraint, Services, E, R>(
  declaration: Migration.Declaration<F, T, S, Services>,
  { target, head, store, participant, epoch, upgradedParent }: Execution,
  callbacks: Callbacks<E, R>,
): Effect.Effect<Migrated, ParticipantError | S["Type"] | E, Services | R> {
  return Effect.gen(function* () {
    const { migrationId, from, to } = declaration
    const source = yield* sourceOf(store, target, head)
    const decoded = yield* participant.decode({ target, head: source, epoch, migrationId, from, to, store })
    if (
      decoded.snapshot.seq !== head.seq ||
      decoded.snapshot.instanceId !== target.instanceId ||
      decoded.snapshot.program.chart !== from
    )
      return yield* new MigrationSourceChanged(target)
    const input = Migration.source({ ...decoded.source, chart: from, snapshot: decoded.snapshot })
    const cancelChild: Migration.PrepareOptions<E | ParticipantError, R>["cancelChild"] =
      callbacks.cancelChild
        ? (request) => callbacks.cancelChild!({ ...request, epoch })
        : decoded.options?.cancelChild
    const requests: Migration.ChildRequest[] = []
    const options: Migration.PrepareOptions<E | ParticipantError, R> = {
      ...decoded.options,
      ownerEpoch: head.epoch,
      startId: source.start_id,
      ...(callbacks.resolveTimer && { resolveTimer: callbacks.resolveTimer }),
      // The core asks for one child after the other. All are ended together below.
      cancelChild: (request) =>
        Effect.sync(() => {
          requests.push(request)
          return { status: "cancelled", birth: request.birth }
        }),
    }
    const decision = yield* Migration.prepare(declaration, input, options)
    yield* endChildren(store.db, target, requests, cancelChild)
    const plan = { ...decision, dispositions: decision.restoration.dispositions }
    const write = yield* decoded.prepare(plan)
    const seq = head.seq + 1
    const manifest = options.manifest ?? decision.snapshot.program.manifest
    const oldest = decision.snapshot.activities.reduce(
      (first, member) => (member.status === "Settled" ? first : Math.min(first, member.revision)),
      Infinity,
    )
    const change: MigrationCommit = {
      ...(oldest !== Infinity && { oldestActivitySeq: oldest }),
      ...(write.providerRevisions && { providerRevisions: write.providerRevisions }),
      startId: source.start_id,
      migrationId,
      migrationEpoch: epoch,
      epoch: head.epoch,
      previous: head.seq,
      status: decision.snapshot._tag.toLowerCase(),
      encoded: write.encoded,
      lineage: Migration.canonical(manifest),
      through: write.through ?? head.through,
      put: write.put,
      remove: write.remove,
      duties: write.duties ?? [],
      ...(write.lockProviders && { lockProviders: theirs(write.lockProviders) }),
      writeSidecars: Effect.gen(function* () {
        const { db } = store
        yield* settleChildren(db, target, plan)
        if (write.writeSidecars) yield* theirs(write.writeSidecars)
        yield* expectResults(db, [target])
        // A child that goes on running leaves nobody waiting.
        if (upgradedParent && decision.snapshot._tag !== "Running")
          yield* expectResults(db, [upgradedParent], target)
      }),
      step: {
        seq,
        occurred_at: decision.meta.receivedAt,
        event_json: JSON.stringify({ _tag: "Migrate" }),
        provenance_json:
          write.provenance ??
          JSON.stringify({ _tag: "ExternalAdmission", admissionId: decision.meta.messageId }),
        trace_json: "[]",
        undo_json: write.undo ?? "[]",
        rules: ruleDigest(decision.snapshot.program),
      },
    }
    const stoppedEpoch = yield* write.stop
    const commitEpoch = typeof stoppedEpoch === "number" ? stoppedEpoch : head.epoch
    // Log what the application or a participant reported. An SQL error of the commit itself goes to the caller, and
    // the machine can have changed then.
    const commit = Effect.tapCause(
      store.commitMigration(target, { ...change, epoch: commitEpoch }),
      (cause) =>
        report(
          Cause.fromReasons(
            unwrapped(cause).reasons.filter(
              (reason) => Cause.isFailReason(reason) && reason.error instanceof Engine.StorageError,
            ),
          ),
          outcomes.unmigrated,
          target,
        ),
    )
    yield* stored(store.db, target, commit).pipe(
      Effect.mapError((error) => (error instanceof Engine.StorageError ? conflict(target, error) : error)),
      Effect.catchCause((cause) => Effect.failCause(unwrapped(cause))),
    )
    yield* write.wake
    return { _tag: "Migrated" as const, migrationId, sourceSeq: head.seq, seq, epoch }
  }).pipe(
    // An abort can also come before a child is cancelled or an Activity stops.
    // The machine that notices it can only answer with a StorageError.
    Effect.mapError((error) =>
      error instanceof Engine.StorageError && error.operation === "StaleMigrationEpoch"
        ? new StaleMigrationEpoch(target)
        : error,
    ),
  )
}
export interface Child<out E, out R> {
  readonly name: string
  readonly migrationId: string
  readonly valid: boolean
  /** Refuses what the whole tree must not start with. */
  readonly check: (execution: Execution) => Effect.Effect<void, ParticipantError>
  readonly publish: <A, B>(
    execution: Execution,
    callbacks: Callbacks<A, B>,
  ) => Effect.Effect<Migrated, ParticipantError | E | A, R | B>
}
const selected = new WeakMap<object, Pick<Read, "from" | "to">>()
export function child<F extends Chart, T extends Chart, S extends Schema.Constraint, R>(
  declaration: Migration.Declaration<F, T, S, R>,
): Child<S["Type"], R> {
  const selection: Child<S["Type"], R> = {
    name: declaration.from.name,
    migrationId: declaration.migrationId,
    valid: Migration.isDeclaration(declaration) && declaration.from.name === declaration.to.name,
    check: ({ target, head, store, participant, epoch }) =>
      Effect.gen(function* () {
        const { migrationId, from, to } = declaration
        const source = yield* sourceOf(store, target, head)
        const read = { target, head: source, epoch, migrationId, from, to, store }
        if (participant.check) yield* participant.check(read)
        // Decoding changes nothing. It finds what cannot be read, or not with this source, before another machine
        // has changed.
        yield* participant.decode(read)
      }),
    publish: (execution, callbacks) => publish(declaration, execution, callbacks),
  }
  selected.set(selection, declaration)
  return Object.freeze(selection)
}
export interface Candidate extends Target {
  readonly parent: Target
  readonly mountId: string
  readonly key?: string
  readonly ref: string
  readonly attempt: number
  readonly generation: Snapshot.Generation
  readonly seq: number
  readonly status: "Running"
}
export const noChildren = (_candidate: Candidate): Option.Option<Child<never, never>> => Option.none()

export interface Migrate<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  E,
  R,
> extends Callbacks<E, R> {
  readonly declaration: Migration.Declaration<F, T, S, Services>
  readonly instanceId: string
  readonly migrationEpoch?: string
  /** Fence the ownership path for this call, without migrating its ancestors. */
  readonly reserveAncestors?: boolean
}
export function migrate<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  E = never,
  R = never,
>(
  request: Migrate<F, T, S, Services, E, R>,
): Effect.Effect<
  Result,
  ParticipantError | S["Type"] | E,
  StatechartStorage | MigrationParticipant | Services | R
> {
  return Effect.gen(function* () {
    const { declaration, instanceId, migrationEpoch } = request
    const { migrationId } = declaration
    const target = { chartName: declaration.from.name, instanceId }
    if (!Migration.isDeclaration(declaration) || declaration.to.name !== target.chartName)
      return yield* new MigrationDeclarationMismatch(target)
    const store = yield* driverStorage
    const head = yield* stored(store.db, target, current(store.db, target, migrationId), "Read")
    if (!head?.seq) return yield* new MigrationSourceNotFound(target)
    const prior = already(head, migrationId)
    if (prior) {
      if (migrationEpoch !== undefined && prior.epoch !== migrationEpoch)
        return yield* new ChildMigrationAcknowledgementMismatch(target)
      return prior
    }
    const invalid = checkHead(target, head)
    if (invalid) return yield* invalid
    const sourceSeq = head.seq
    const participant = yield* MigrationParticipant
    const epoch = migrationEpoch ?? deriveEpoch({ root: target, sourceSeq, migrationId })
    const openedAt = yield* Clock.currentTimeMillis
    const acquire = store.db.transaction(
      Effect.gen(function* () {
        const fence = { target, epoch, migrationId, sourceSeq }
        if (request.reserveAncestors) {
          const birth = yield* Births.lookup(store.db, target)
          if (birth) return yield* openPath(store.db, fence, openedAt, head, birth)
        }
        const opened = yield* open(
          store,
          fence,
          openedAt,
          migrationEpoch !== undefined && !request.reserveAncestors,
          head,
        )
        return { opened, anchor: head }
      }),
    )
    return yield* Effect.acquireUseRelease(
      reserve(store.db, target, () => epoch, acquire),
      () =>
        publish(
          declaration,
          { store, participant, target, epoch, head },
          {
            ...(request.resolveTimer && { resolveTimer: request.resolveTimer }),
            ...(request.cancelChild && { cancelChild: request.cancelChild }),
          },
        ),
      ({ opened, anchor }, exit) =>
        opened.length > 0 && (exit._tag === "Failure" || anchor !== head)
          ? release(store.db, target, anchor, { epoch, opened })
          : Effect.void,
    )
  })
}
/** Report an error of our own statements. An error of the author's code stays as it is, and so does a defect. */
function stored<A, E, R>(
  { sql }: Database,
  target: Target,
  body: Effect.Effect<A, E, R>,
  phase: "Read" | "Write" = "Write",
) {
  // A failed statement must not abort the caller's transaction, even during a read.
  const whole = Effect.flatMap(Effect.serviceOption(sql.transactionService), (outer) =>
    Option.isSome(outer) ? sql.withTransaction(body) : body,
  )
  return Effect.mapError(whole, (error) => {
    if (!SqlError.isSqlError(error)) return error
    // PostgreSQL can have saved everything before the connection was lost.
    const saved = error.reason._tag === "ConnectionError" ? "Unknown" : "BeforeCommit"
    return transactionFailure(target, Cause.fail(error), phase === "Read" ? phase : saved)!
  })
}
/** Takes a participant's failure through our transaction, so that it is not reported as one of ours. */
class Theirs {
  constructor(readonly cause: Cause.Cause<Failure>) {}
}
function theirs(body: Effect.Effect<void, Failure>) {
  return Effect.catchCause(body, (cause) => Effect.die(new Theirs(cause)))
}
function unwrapped<E>(cause: Cause.Cause<E>) {
  return Cause.fromReasons(
    cause.reasons.flatMap((reason): readonly Cause.Reason<E | Failure>[] =>
      Cause.isDieReason(reason) && reason.defect instanceof Theirs ? reason.defect.cause.reasons : [reason],
    ),
  )
}
function mayBeOpen(root: Target, epoch: string, cause: Cause.Cause<unknown>) {
  return Effect.logError(
    `A migration fence may still be open. Check openFences. If no migration is using this epoch, call StatechartMigration.abort({ epoch: ${JSON.stringify(epoch)} }).`,
    cause,
  ).pipe(Effect.annotateLogs({ ...root, migrationEpoch: epoch }), Effect.ignoreCause)
}
/** If the answer to this is lost, nobody knows whether there is anything to release. */
function reserve<A, E, R>(db: Database, root: Target, epoch: () => string, body: Effect.Effect<A, E, R>) {
  return Effect.tapError(stored(db, root, body), (error) =>
    error instanceof Engine.StorageError && error.phase === "Unknown"
      ? mayBeOpen(root, epoch(), Cause.fail(error))
      : Effect.void,
  )
}
/** After a failed migration, let its machines go on. The caller needs to know why the migration failed, so do not fail
 * here. PostgreSQL waits only briefly for a lock, so repeat what it has undone. */
function release(db: Database, root: Target, source: Head, reservation: Reservation) {
  return Effect.flatMap(Effect.serviceOption(db.sql.transactionService), (outer) =>
    Effect.retry(stored(db, root, closeRemaining(db, source, reservation)), {
      while: (error) => db.pg && Option.isNone(outer) && transient(error),
      schedule: Schedule.spaced("250 millis").pipe(Schedule.upTo({ duration: "10 seconds" })),
    }),
  ).pipe(Effect.catchCause((cause) => mayBeOpen(root, reservation.epoch, cause)))
}
function closeRemaining(db: Database, source: Head, reservation: Reservation) {
  const { sql } = db
  return db.transaction(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      yield* sql`UPDATE ${db.table("migration_fences")} SET status='closed',updated_at=${now}
      WHERE status='open' AND ${ours(db, source, reservation)}`
    }),
  )
}

interface TreeRow extends Current {
  /** The last migration of any kind, in any attempt. */
  readonly migrated_id: string | null
  readonly migrated_seq: number | null
  readonly fence_epoch: string | null
  readonly tree_chart: string
  readonly tree_instance: string
  readonly parent_chart: string | null
  readonly parent_instance: string | null
  readonly mount_id: string
  readonly member_key: string
  readonly generation: string
  readonly attempt: number
  /** The step of the parent that started this attempt. A retry keeps the first
   * attempt's address, so the address does not tell. */
  readonly parent_seq: number
  readonly member_json: string | null
  readonly open: number | null
}
const jsonb = (db: Database, column: string) => db.sql`(${db.readable(db.sql.literal(column))})::jsonb`
/** The status under which a parent (ph) lists exactly the attempt of a birth (b). */
function listing(db: Database) {
  const { sql } = db
  const single = db.pg
    ? sql`(SELECT entries.value->'single'->>'status' FROM jsonb_each(${jsonb(db, "ph.head_json")}->'work') AS entries
      WHERE entries.value->'single'->>'ref'=b.generation
        AND (entries.value->'single'->>'attempt')::integer=b.attempt)`
    : sql`(SELECT json_extract(entry.value,'$.single.status') FROM json_each(ph.head_json,'$.work') AS entry
      WHERE json_extract(entry.value,'$.single.ref')=b.generation
        AND json_extract(entry.value,'$.single.attempt')=b.attempt)`
  const field = (name: string) =>
    db.pg
      ? sql`${jsonb(db, "fm.member_json")}->>${sql.literal(`'${name}'`)}`
      : sql`json_extract(fm.member_json,${sql.literal(`'$.${name}'`)})`
  return {
    member: sql`LEFT JOIN ${db.table("members")} AS fm ON (fm.chart_name,fm.instance_id,fm.member_key)=
      (b.parent_chart,b.parent_instance,b.member_key) AND ${field("ref")}=b.generation
        AND CAST(${field("attempt")} AS INTEGER)=b.attempt`,
    status: sql`(CASE WHEN b.member_key='null' THEN ${single} ELSE ${field("status")} END)`,
  }
}
function treeRows(db: Database, root: Target) {
  const { sql } = db
  // UNION bounds even a corrupted ownership cycle. Retrying children can have
  // a closed old edge while their parent still records the pending attempt.
  // Birth addresses never change. A renamed site is located by its original
  // generation, even if another child has since occupied the old address.
  const currentRef = db.pg
    ? sql`${jsonb(db, "m.member_json")}->>'ref'`
    : sql`json_extract(m.member_json,'$.ref')`
  const listed = listing(db)
  return sql<TreeRow>`WITH RECURSIVE tree(chart_name,instance_id) AS (
    SELECT CAST(${root.chartName} AS TEXT),CAST(${root.instanceId} AS TEXT)
    UNION
    SELECT b.child_chart,b.child_instance FROM tree AS t
    JOIN ${db.table("births")} AS b ON (b.parent_chart,b.parent_instance)=(t.chart_name,t.instance_id)
    LEFT JOIN ${db.table("ownership")} AS o ON (o.chart_name,o.instance_id)=(b.child_chart,b.child_instance)
    JOIN ${db.table("heads")} AS ph ON (ph.chart_name,ph.instance_id)=(b.parent_chart,b.parent_instance)
    ${listed.member}
    WHERE o.open IS NULL OR o.open=1 OR ${listed.status}='Retrying'
  ) SELECT t.chart_name AS tree_chart,t.instance_id AS tree_instance,${columnsOf(db, "heads", (name) => "h." + name)},${Manifests.column(db)},
    b.parent_chart,b.parent_instance,b.mount_id,b.member_key,b.generation,b.attempt,b.parent_seq,m.member_json,o.open,
    r.migration_id AS migrated_id,r.target_seq AS migrated_seq,f.migration_epoch AS fence_epoch,
    CASE WHEN r.target_seq=h.seq THEN r.migration_id END AS receipt_id,
    CASE WHEN r.target_seq=h.seq THEN r.migration_epoch END AS receipt_epoch
    FROM tree AS t
    LEFT JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(t.chart_name,t.instance_id)
    LEFT JOIN ${db.table("births")} AS b ON (b.child_chart,b.child_instance)=(t.chart_name,t.instance_id)
    LEFT JOIN ${db.table("ownership")} AS o ON (o.chart_name,o.instance_id)=(t.chart_name,t.instance_id)
      AND o.generation=b.generation AND o.attempt=b.attempt
    LEFT JOIN ${db.table("members")} AS m ON (m.chart_name,m.instance_id,m.member_key)=
      (b.parent_chart,b.parent_instance,b.member_key) AND ${currentRef}=b.generation
    LEFT JOIN ${db.table("migration_receipts")} AS r ON (r.chart_name,r.instance_id,r.target_seq)=
      (t.chart_name,t.instance_id,(SELECT MAX(target_seq) FROM ${db.table("migration_receipts")}
        WHERE (chart_name,instance_id)=(t.chart_name,t.instance_id)))
    LEFT JOIN ${db.table("migration_fences")} AS f ON (f.chart_name,f.instance_id)=(t.chart_name,t.instance_id)
      AND f.status='open'
    ORDER BY b.parent_chart,b.parent_instance,b.mount_id,b.member_key,t.chart_name,t.instance_id`
}
const Member = Schema.Struct({ ref: Schema.String, attempt: Schema.Int, status: Schema.String })
const marker = Schema.decodeUnknownOption(Schema.fromJsonString(Member))
const cohorts = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      work: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.Struct({ single: Schema.optionalKey(Member) })),
      ),
    }),
  ),
)
const memberKey = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.NullOr(Schema.String)))
const occurrence = Schema.decodeUnknownOption(Delivery.Ref)
/** Whether a machine with this saved status has ended. */
const isEnded = Schema.is(Engine.InstanceEnded.fields.status)
function who(row: TreeRow): Target {
  return { chartName: row.tree_chart, instanceId: row.tree_instance }
}
const lastOf = ({ migrated_id: migrationId, migrated_seq: seq }: TreeRow) =>
  migrationId !== null && seq !== null ? { migrationId, seq } : undefined
function childrenOf(row: TreeRow, edges: readonly TreeRow[]) {
  const parsed = cohorts(row.head_json)
  const parent = who(row)
  if (Option.isNone(parsed)) return failure(parent, "InvalidChildTopology", row.seq)
  const singles = new Map(
    Object.values(parsed.value.work ?? {}).flatMap((c) =>
      c.single ? [[c.single.ref, c.single] as const] : [],
    ),
  )
  const children: Array<{ row: TreeRow; started: number; candidate: Candidate }> = []
  for (const edge of edges) {
    const key = memberKey(edge.member_key)
    if (Option.isNone(key) || edge.open === null)
      return new ChildMigrationAcknowledgementMismatch(who(edge))
    const entry =
      key.value === null
        ? singles.get(edge.generation)
        : edge.member_json === null
          ? undefined
          : Option.getOrUndefined(marker(edge.member_json))
    // A member key can have many closed historical incarnations. Only its
    // exact ref and attempt identify the current child.
    if (entry && (entry.ref !== edge.generation || entry.attempt !== edge.attempt)) {
      if (!edge.open) continue
      return new ChildMigrationAcknowledgementMismatch(who(edge))
    }
    if (entry?.status === "Settled" || (!edge.open && entry?.status !== "Retrying")) continue
    if (!entry || (entry.status !== "Running" && entry.status !== "Retrying"))
      return new ChildMigrationAcknowledgementMismatch(who(edge))
    const ref = occurrence(edge.generation)
    if (
      Option.isNone(ref) ||
      ref.value[1] !== parent.chartName ||
      ref.value[2] !== parent.instanceId ||
      ref.value[3] !== edge.mount_id ||
      ref.value[4] !== key.value ||
      Identity.child({ ref: edge.generation, attempt: edge.attempt }) !== edge.tree_instance
    )
      return new ChildMigrationAcknowledgementMismatch(who(edge))
    // It has not started. It will, with the new release.
    if (!edge.seq) continue
    children.push({
      row: edge,
      started: edge.parent_seq,
      candidate: {
        ...who(edge),
        parent,
        mountId: edge.mount_id,
        ref: edge.generation,
        attempt: edge.attempt,
        status: "Running",
        seq: edge.seq,
        generation: { revision: ref.value[5], microstep: ref.value[6], ordinal: ref.value[7] },
        ...(key.value !== null && { key: key.value }),
      },
    })
  }
  return children
}
interface Unit<E, R> {
  readonly target: Target
  readonly head: Head
  readonly selection: Child<E, R>
  readonly upgraded: boolean
  readonly upgradedParent: Target | undefined
}
interface TreePlan<E, R> {
  readonly visited: readonly TreeRow[]
  readonly topDown: readonly Unit<E, R>[]
  readonly bottomUp: readonly Unit<E, R>[]
}
function preflight<E, R>(
  rows: readonly TreeRow[],
  root: Target,
  first: Child<E, R>,
  choose: (candidate: Candidate) => Option.Option<Child<E, R>>,
  receipts: readonly Receipt[],
  participant: Participant,
): Effect.Effect<TreePlan<E, R>, MigrationError> {
  return Effect.gen(function* () {
    const byParent = new Map<string, TreeRow[]>()
    const rootKey = targetKey(root)
    const acks = new Map(receipts.map((r) => [targetKey(r), r]))
    const initial = rows.find((r) => targetKey(who(r)) === rootKey)
    if (!initial) return yield* new MigrationSourceNotFound(root)
    if (
      rows.some((r) => r.tree_chart === initial.parent_chart && r.tree_instance === initial.parent_instance)
    )
      return yield* new MigrationCycleDetected(root)
    for (const row of rows) {
      if (row.parent_chart === null || row.parent_instance === null) continue
      const key = JSON.stringify([row.parent_chart, row.parent_instance])
      const children = byParent.get(key) ?? []
      children.push(row)
      byParent.set(key, children)
    }
    const visited: TreeRow[] = []
    const seen = new Set<string>()
    const upgradedTargets = new Map<string, Target>()
    const topDown: Unit<E, R>[] = []
    const bottomUp: Unit<E, R>[] = []
    // Migrate below selected machines only. Settled marks a machine created
    // after this attempt upgraded the one above it.
    type Visit =
      | { row: TreeRow; selection?: Child<E, R>; execute: boolean; settled: boolean }
      | { done: Unit<E, R> }
    const stack: Visit[] = [{ row: initial, selection: first, execute: true, settled: false }]
    while (stack.length) {
      const visit = stack.pop()!
      if ("done" in visit) {
        bottomUp.push(visit.done)
        continue
      }
      const { row, selection } = visit
      const target = who(row)
      const key = targetKey(target)
      if (seen.has(key)) return yield* new MigrationCycleDetected(target)
      seen.add(key)
      visited.push(row)
      // reserveTree refuses a parked machine. Nothing to upgrade needs no fence.
      if (!row.seq) return yield* new MigrationSourceNotFound(target)
      if (
        selection &&
        (!selected.has(selection) || !selection.valid || selection.name !== target.chartName)
      )
        return yield* new ChildDeclarationMismatch(target)
      const execute = visit.execute && !!selection
      let { settled } = visit
      const ack = acks.get(key)
      if (selection && (execute || ack)) {
        const { migrationId } = selection
        const { from, to } = selected.get(selection)!
        const verdict = TreeUpgrade.judge({
          migrationId,
          seq: row.seq,
          saved: participant.upgraded?.({ from, to, head: row }),
          execute,
          settled,
          receipt: ack,
          last: lastOf(row),
        })
        if (!verdict) return yield* new ChildMigrationAcknowledgementMismatch(target)
        if (execute) {
          if (row.fence_epoch !== null) return yield* new MigrationFenceActive(target)
          // Reserve an upgraded machine too. One below it may still be old.
          const { upgraded } = verdict
          const upgradedParent = upgradedTargets.get(
            JSON.stringify([row.parent_chart, row.parent_instance]),
          )
          const unit = { target, head: row, selection, upgraded, upgradedParent }
          if (upgraded) upgradedTargets.set(key, target)
          topDown.push(unit)
          stack.push({ done: unit })
          settled = verdict.settled
        }
      }
      const children = childrenOf(row, byParent.get(key) ?? [])
      if (!Array.isArray(children)) return yield* children
      const next = children.map(({ row, started, candidate }): Visit => {
        // Its parent has yet to hear of the end, or to start the next attempt.
        // Neither needs a machine that has ended to be upgraded.
        if (isEnded(row.status)) return { row, execute: false, settled }
        const chosen = choose(candidate)
        if (Option.isNone(chosen)) return { row, execute: false, settled }
        const { migrationId } = chosen.value
        const old = TreeUpgrade.leftOut(ack, { started, migrationId, last: lastOf(row) })
        return { row, execute, settled: settled && !old, selection: chosen.value }
      })
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]!)
    }
    if (initial.parent_chart !== null || root.instanceId.startsWith("child-"))
      return yield* new MissingAncestorFence(root)
    return { visited, topDown, bottomUp }
  })
}

interface Tree<E, R> {
  readonly prior: AlreadyMigrated | undefined
  readonly epoch: string
  readonly plan: TreePlan<E, R>
}
/** Machines go on with their work while a tree is read, so a busy tree would
 * never match what was read. Lock what was found, and plan from another read. */
function reserveTree<E, R, E2, R2>(
  store: Storage,
  root: Target,
  found: Tree<E, R>,
  read: Effect.Effect<Tree<E, R>, E2, R2>,
  openedAt: number,
) {
  const { db } = store
  const { sql } = db
  let epoch = found.epoch
  const body = db.transaction(
    Effect.gen(function* () {
      yield* sql`SELECT h.seq ${orderedHeads(db, found.plan.visited.map(who))}`
      // The first read had no limit on its time. A machine that has started very
      // many children needs more than the usual five seconds here as well.
      if (db.pg) yield* sql`SET LOCAL statement_timeout = '60s'`
      const tree = yield* read
      const { plan } = tree
      // The root can have changed since the first read.
      epoch = tree.epoch
      const [first, ...rest] = plan.topDown
      if (!first || first.head.start_id !== found.plan.topDown[0]?.head.start_id)
        return yield* new MigrationSourceChanged(root)
      const fence = {
        target: root,
        root,
        epoch,
        sourceSeq: first.head.seq,
        migrationId: first.selection.migrationId,
      }
      const opened = yield* open(store, fence, openedAt)
      const locked = new Set(found.plan.visited.map((head) => targetKey(who(head))))
      for (const head of plan.visited) {
        const target = who(head)
        const invalid = checkHead(target, head)
        if (invalid) return yield* invalid
        // A child that was born in between is not locked.
        if (!locked.has(targetKey(target))) return yield* new MigrationSourceChanged(target)
      }
      const others = rest.length
        ? yield* insertFences(
            db,
            rest.map(({ target, head, selection }) => ({
              target,
              root,
              sourceSeq: head.seq,
              migrationId: selection.migrationId,
              epoch,
            })),
            openedAt,
          )
        : []
      return { ...tree, opened: [...opened, ...others] }
    }),
  )
  return reserve(db, root, () => epoch, body)
}
export interface TreeResult {
  /** AlreadyMigrated has no receipt behind it, and its sourceSeq equals its
   * seq, if the root was born on the new release or has run since. */
  readonly root: Result
  readonly epoch: string
  readonly committed: readonly (Migrated & Target)[]
}
export interface TreeRequest<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  CE,
  CR,
  E,
  R,
> extends Callbacks<E, R> {
  readonly declaration: Migration.Declaration<F, T, S, Services>
  readonly rootId: string
  readonly child: (candidate: Candidate) => Option.Option<Child<CE, CR>>
}
type Selection = Option.Option<Child<unknown, unknown>>
type Rejections<C> = C extends Option.Some<Child<infer E, unknown>> ? E : never
type Requirements<C> = C extends Option.Some<Child<unknown, infer R>> ? R : never
/** Infer the union returned by the selector before projecting its channels.
 * Inferring one Child<E, R> directly can discard a sibling's rejection. */
export function migrateTree<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  C extends Selection,
  E = never,
  R = never,
>(
  request: Omit<TreeRequest<F, T, S, Services, never, never, E, R>, "child"> & {
    readonly child: (candidate: Candidate) => C
  },
): Effect.Effect<
  TreeResult,
  ParticipantError | S["Type"] | Rejections<C> | E,
  StatechartStorage | MigrationParticipant | Services | Requirements<C> | R
>
export function migrateTree<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  CE = never,
  CR = never,
  E = never,
  R = never,
>(
  request: TreeRequest<F, T, S, Services, CE, CR, E, R>,
): Effect.Effect<
  TreeResult,
  ParticipantError | S["Type"] | CE | E,
  StatechartStorage | MigrationParticipant | Services | CR | R
> {
  return Effect.gen(function* () {
    const { declaration, rootId } = request
    const { migrationId } = declaration
    const root = { chartName: declaration.from.name, instanceId: rootId }
    const selection = child(declaration)
    if (!selection.valid) return yield* new MigrationDeclarationMismatch(root)
    const store = yield* driverStorage
    const participant = yield* MigrationParticipant
    // Ask about each machine once, unless it has changed since.
    const choices = new Map<string, Option.Option<Child<CE, CR>>>()
    const choose = (candidate: Candidate) => {
      const key = JSON.stringify(candidate)
      const choice = choices.get(key) ?? request.child(candidate)
      choices.set(key, choice)
      return choice
    }
    const read = Effect.gen(function* () {
      const rows = yield* treeRows(store.db, root)
      const source = rows.find((r) => targetKey(who(r)) === targetKey(root))
      if (!source?.seq) return yield* new MigrationSourceNotFound(root)
      const prior = already(source, migrationId)
      const epoch = prior?.epoch ?? deriveEpoch({ root, sourceSeq: source.seq, migrationId })
      const receipts = yield* listReceiptsByEpoch({ epoch })
      const plan = yield* preflight<S["Type"] | CE, Services | CR>(
        rows,
        root,
        selection,
        choose,
        receipts,
        participant,
      )
      const upgraded = plan.topDown.filter((unit) => unit.upgraded).map((unit) => unit.target)
      if (upgraded.length)
        yield* expectResults(store.db, upgraded).pipe(
          Effect.catchTag("StorageError", (error) => Effect.fail(conflict(root, error))),
        )
      return { prior, epoch, plan }
    })
    const found = yield* stored(store.db, root, read, "Read")
    const keep = (
      { target, head: { seq }, selection: { migrationId } }: Unit<unknown, unknown>,
      epoch: string,
    ) => ({
      ...target,
      _tag: "AlreadyMigrated" as const,
      migrationId,
      sourceSeq: seq,
      seq,
      epoch,
    })
    const [top] = found.plan.topDown
    if (top && found.plan.topDown.every((unit) => unit.upgraded))
      return { root: found.prior ?? keep(top, found.epoch), epoch: found.epoch, committed: [] }
    const callbacks: Callbacks<E, R> = {
      ...(request.resolveTimer && { resolveTimer: request.resolveTimer }),
      ...(request.cancelChild && { cancelChild: request.cancelChild }),
    }
    // Each participant publishes its own atomic decision. The root fence
    // stays in force across these separate commits, even for declined branches.
    const openedAt = yield* Clock.currentTimeMillis
    return yield* Effect.acquireUseRelease(
      reserveTree(store, root, found, read, openedAt),
      ({ prior, epoch, plan, opened }) =>
        Effect.gen(function* () {
          const byTarget = new Map(
            opened.map((row) => [
              targetKey({ chartName: row.chart_name, instanceId: row.instance_id }),
              row,
            ]),
          )
          // A runner can take over a machine meanwhile, for its first event there
          // or during a rollout. The fence keeps its steps out, so only its owner
          // has changed. Do it once more for that owner, not the whole tree. Events
          // wait for the fence, so do not go on for as long as owners change.
          const forOwner = <A, E, R>(
            { target, head }: Unit<unknown, unknown>,
            run: (head: Head) => Effect.Effect<A, E, R>,
          ) =>
            run(head).pipe(
              Effect.catchCauseIf(
                ({ reasons }) =>
                  reasons.length === 1 &&
                  Cause.isFailReason(reasons[0]!) &&
                  reasons[0].error instanceof MigrationSourceChanged,
                (cause) =>
                  Effect.flatMap(stored(store.db, target, store.head(target), "Read"), (live) =>
                    live?.seq === head.seq && live.epoch !== head.epoch && live.start_id === head.start_id
                      ? run({ ...head, epoch: live.epoch })
                      : Effect.failCause(cause),
                  ),
              ),
            )
          // Publish for the owner that the check has found.
          const checked = yield* Effect.forEach(plan.bottomUp, (unit) =>
            unit.upgraded
              ? Effect.succeed(unit)
              : forOwner(unit, (head) =>
                  Effect.as(
                    unit.selection.check({ target: unit.target, head, store, participant, epoch }),
                    { ...unit, head },
                  ),
                ),
          )
          const results = yield* Effect.forEach(
            checked,
            (unit) =>
              Effect.gen(function* () {
                const { target, selection, upgradedParent } = unit
                if (unit.upgraded) {
                  yield* stored(
                    store.db,
                    target,
                    close(
                      store,
                      target,
                      ours(store.db, unit.head, { epoch, opened: [byTarget.get(targetKey(target))!] }),
                    ),
                  )
                  return keep(unit, epoch)
                }
                const result = yield* forOwner(unit, (head) =>
                  selection.publish({ target, head, store, participant, epoch, upgradedParent }, callbacks),
                )
                return { ...target, ...result }
              }),
            { concurrency: 1 },
          )
          const result = results.at(-1)
          if (!result || targetKey(result) !== targetKey(root))
            return yield* new MigrationSourceChanged(root)
          return { root: prior ?? result, epoch, committed: results.filter((r) => r._tag === "Migrated") }
        }),
      ({ epoch, plan, opened }, exit) =>
        exit._tag === "Failure"
          ? release(store.db, root, plan.topDown[0]!.head, { epoch, opened })
          : Effect.void,
    )
  })
}

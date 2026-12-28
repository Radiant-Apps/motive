import { Effect } from "effect"
import type { Fragment } from "effect/sql/Statement"
import { Engine, Identity, type Snapshot } from "@radiantops/motive/driver"
import * as MessageSize from "./MessageSize.js"
import { coordinateColumns, failure, type Database, type Failure, type Target } from "./Database.js"

const keyOf = (who: Target) => JSON.stringify([who.chartName, who.instanceId])
function parse<T>(text: string): T {
  return JSON.parse(text)
}
function reject(reason: string): never {
  throw new TypeError(reason)
}

export interface Birth {
  readonly parent_chart: string
  readonly parent_instance: string
  readonly child_chart: string
  readonly child_instance: string
  readonly mount_id: string
  readonly member_key: string
  readonly generation: string
  readonly attempt: number
  readonly delegations_json: string
  readonly input_json: string
  readonly ancestors_json: string
  readonly depth: number
  /** The step of the parent that started this attempt. */
  readonly parent_seq: number
}
/** Who started a child. Its input can be large and is only read when it starts. */
export type Origin = Omit<Birth, "input_json">
export const parent = (birth: Pick<Birth, "parent_chart" | "parent_instance">): Target => ({
  chartName: birth.parent_chart,
  instanceId: birth.parent_instance,
})
const fields = {
  parent_chart: "text",
  parent_instance: "text",
  child_chart: "text",
  child_instance: "text",
  mount_id: "text",
  member_key: "text",
  generation: "text",
  attempt: "integer",
  delegations_json: "text",
  input_json: "text",
  ancestors_json: "text",
  depth: "integer",
  parent_seq: "double precision",
} as const
const origin = Object.keys(fields)
  .filter((name) => name !== "input_json")
  .map((name) => "b." + name)
  .join(",")
/** @internal A child reads its input when it starts. */
export const checkInput = (
  db: Database,
  birth: Pick<Birth, "parent_chart" | "parent_instance" | "child_chart" | "input_json">,
) =>
  MessageSize.check(
    db,
    parent(birth),
    () => "input of " + JSON.stringify(birth.child_chart),
    birth.input_json,
  )
export function create(db: Database, births: readonly Birth[], closed: readonly Target[]) {
  const { sql } = db
  return Effect.gen(function* () {
    if (births.length) {
      for (const b of births) yield* checkInput(db, b)
      yield* sql`INSERT INTO ${db.table("births")}(${sql.literal(Object.keys(fields).join(","))})
        ${db.rows(births, fields)}`
      const active = births.map((b) => ({
        chart_name: b.child_chart,
        instance_id: b.child_instance,
        generation: b.generation,
        attempt: b.attempt,
      }))
      yield* sql`INSERT INTO ${db.table("ownership")}(chart_name,instance_id,generation,attempt,open) SELECT b.*,1 FROM (
        ${db.rows(active, { chart_name: "text", instance_id: "text", generation: "text", attempt: "integer" })}) AS b`
    }
    if (closed.length) yield* close(db, closed)
  })
}
/** Every step below a child shares the lock on its row, and PostgreSQL lets a new
 * one pass an update that waits. So busy machines below it could keep its parent
 * from ending it. Wait in line for those steps first. Rows that nobody uses need no
 * such lock, because a parent can end thousands of children at once.
 *
 * A child's own step can hold its row and wait for that lock, for example if it parks
 * because its checkpoint is too large. Then one of the two gives up after the lock
 * timeout and starts again. */
function close(db: Database, closed: readonly Target[]) {
  const { sql } = db
  const table = db.table("ownership")
  const rows = (targets: readonly Target[]) =>
    db.rows(
      targets.map((t) => ({ chart_name: t.chartName, instance_id: t.instanceId })),
      coordinateColumns,
    )
  const update = (which: Fragment) =>
    sql`UPDATE ${table} SET open=0 WHERE (chart_name,instance_id) IN (${which})`
  if (!db.pg) return update(rows(closed))
  return Effect.gen(function* () {
    const unused = sql`SELECT chart_name,instance_id FROM ${table}
      WHERE (chart_name,instance_id) IN (${rows(closed)}) FOR UPDATE SKIP LOCKED`
    const changed = yield* sql<{
      chart_name: string
      instance_id: string
    }>`${update(unused)} RETURNING chart_name,instance_id`
    const done = new Set(
      changed.map((row) => keyOf({ chartName: row.chart_name, instanceId: row.instance_id })),
    )
    const used = closed.filter((t) => !done.has(keyOf(t)))
    if (!used.length) return
    yield* lockBelow(db, ...used)
    yield* update(rows(used))
  })
}
function verifyAddress(birth: Origin) {
  const ref = parse<readonly unknown[]>(birth.generation)
  return (
    ref[0] === "Ref/v1" &&
    ref[1] === birth.parent_chart &&
    ref[2] === birth.parent_instance &&
    ref[3] === birth.mount_id &&
    JSON.stringify(ref[4]) === birth.member_key &&
    birth.attempt >= 1 &&
    Identity.child({ ref: birth.generation, attempt: birth.attempt }) === birth.child_instance
  )
}
export function lookup(
  db: Database,
  who: Target,
): Effect.Effect<Origin | undefined, Failure | Engine.InstanceNotStarted> {
  const { sql } = db
  return Effect.gen(function* () {
    if (!who.instanceId.startsWith("child-")) return
    const [birth] =
      yield* sql<Origin>`SELECT ${sql.literal(origin)} FROM ${db.table("births")} AS b WHERE child_chart=${who.chartName} AND child_instance=${who.instanceId}`
    if (!birth) return yield* new Engine.InstanceNotStarted(who)
    if (!verifyAddress(birth)) return yield* failure(who, "InvalidChildIdentity", birth.mount_id)
    return birth
  })
}
/** The encoded input that a child starts with. */
export function input(db: Database, who: Target) {
  const { sql } = db
  return Effect.map(
    sql<{ input_json: string }>`SELECT input_json FROM ${db.table("births")}
      WHERE child_chart=${who.chartName} AND child_instance=${who.instanceId}`,
    ([row]) => row!.input_json,
  )
}
/** This machine and, below open edges, the ones above it. */
function line(db: Database, who: Target) {
  const { sql } = db
  const self = sql`SELECT CAST(${who.chartName} AS TEXT) AS chart_name,CAST(${who.instanceId} AS TEXT) AS instance_id`
  return who.instanceId.startsWith("child-")
    ? sql`WITH RECURSIVE line(chart_name,instance_id) AS (${self} UNION
        SELECT b.parent_chart,b.parent_instance FROM line AS l
          JOIN ${db.table("births")} AS b ON (b.child_chart,b.child_instance)=(l.chart_name,l.instance_id)
          JOIN ${db.table("ownership")} AS o ON (o.chart_name,o.instance_id)=(l.chart_name,l.instance_id) AND o.open=1)`
    : sql`WITH line AS (${self})`
}
/** @internal The machine whose incident keeps new events from this one. As for
 * an event that somebody waits for, that is this machine itself, or else the
 * highest one above it. A redrive that runs is about to end its incident. Takes
 * no locks, so the answer can be out of date at once. */
export function parked(db: Database, who: Target) {
  const { sql } = db
  return Effect.map(
    sql<{ chart_name: string; instance_id: string; incident_id: string; ancestors_json: string | null }>`
      ${line(db, who)} SELECT h.chart_name,h.instance_id,h.incident_id,b.ancestors_json FROM line AS l
      JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(l.chart_name,l.instance_id)
      LEFT JOIN ${db.table("births")} AS b ON (b.child_chart,b.child_instance)=(l.chart_name,l.instance_id)
      WHERE h.incident_id IS NOT NULL AND h.resolving IS NULL`,
    (rows) => {
      const height = (row: (typeof rows)[number]) =>
        row.chart_name === who.chartName && row.instance_id === who.instanceId
          ? -1
          : parse<readonly Target[]>(row.ancestors_json ?? "[]").length
      const [first] = [...rows].sort((a, b) => height(a) - height(b))
      return (
        first &&
        new Engine.InstanceParked({
          chartName: first.chart_name,
          instanceId: first.instance_id,
          incidentId: first.incident_id,
        })
      )
    },
  )
}
/** @internal Whether a migration or an incident above this child refuses all its
 * steps. Takes no locks, so a step still has to check with `requireOpen`. */
export function blocked(db: Database, who: Target) {
  const { sql } = db
  if (!who.instanceId.startsWith("child-")) return Effect.succeed(false)
  return Effect.map(
    sql`${line(db, who)} SELECT 1 FROM line AS l
      JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(l.chart_name,l.instance_id)
      LEFT JOIN ${db.table("migration_fences")} AS f ON (f.chart_name,f.instance_id)=(l.chart_name,l.instance_id)
        AND f.status='open'
      WHERE l.instance_id<>${who.instanceId} AND (h.incident_id IS NOT NULL OR f.status IS NOT NULL) LIMIT 1`,
    (rows) => rows.length > 0,
  )
}
/** Servers of two releases can run side by side, and both have to take the same
 * lock. So this text and the hash below cannot change, like the saved format. */
const gate = (db: Database, who: Target) => "motive/" + db.prefix + "/" + keyOf(who)
/** @internal Until this transaction ends, no machine above can park, or start or
 * finish a migration. Its ordinary steps go on. PostgreSQL grants these locks in
 * turn, so busy children cannot keep such a change waiting. They could with row
 * locks, where a new shared one passes a writer that waits. Every step goes from
 * the root down, after it has locked its own head. */
export function lockAbove(db: Database, above: readonly Target[]) {
  return lockPath(db, above, "shared")
}
/** @internal A migration reserving the entire path needs the exclusive locks
 * root first, in exactly the same order as a step below it. */
export function lockPath(db: Database, above: readonly Target[], mode: "shared" | "exclusive") {
  const lock = db.sql.literal(mode === "shared" ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock")
  const gates = db.rows(
    above.map((who, position) => ({ gate: gate(db, who), position })),
    { gate: "text", position: "integer" },
  )
  return db.pg
    ? Effect.asVoid(db.sql`SELECT ${lock}(hashtextextended(gate,0))
        FROM (${gates}) AS g ORDER BY position`)
    : Effect.void
}
/** @internal Wait for the steps below that are under way. Later ones see what
 * this transaction changes. */
export function lockBelow(db: Database, ...machines: readonly Target[]) {
  const gates = db.rows(
    machines.map((who) => ({ gate: gate(db, who) })),
    { gate: "text" },
  )
  return db.pg
    ? Effect.asVoid(db.sql`SELECT pg_advisory_xact_lock(hashtextextended(gate,0))
        FROM (${gates}) AS g ORDER BY gate`)
    : Effect.void
}
/** Validate the whole chain under locks. A parent closes an exact incarnation
 * while committing Stop, and waits for the shared lock on that edge. Siblings do
 * not take each other's locks. Of several parked ancestors, name the highest one
 * that nobody is redriving. */
export function requireOpen(
  db: Database,
  who: Target,
  birth: Origin,
): Effect.Effect<void, Failure | Engine.InstanceParked> {
  const { sql } = db
  return Effect.gen(function* () {
    const ancestors = parse<readonly Snapshot.Identity[]>(birth.ancestors_json)
    if (
      !ancestors.length ||
      ancestors[0]!.instanceId.startsWith("child-") ||
      keyOf(ancestors.at(-1)!) !== keyOf(parent(birth))
    )
      return reject("InvalidAncestry")
    const path = [...ancestors, who]
    if (new Set(path.map(keyOf)).size !== path.length) return reject("CyclicAncestry")
    yield* lockAbove(db, ancestors)
    const keys = path.slice(1).map((t) => ({ chart_name: t.chartName, instance_id: t.instanceId }))
    const links = yield* sql<
      Origin & { open: number; status: string; incident_id: string | null; resolving: string | null }
    >`SELECT ${sql.literal(origin)},o.open,h.status,h.incident_id,h.resolving FROM ${db.table("births")} AS b
      JOIN ${db.table("ownership")} AS o ON o.chart_name=b.child_chart AND o.instance_id=b.child_instance
        AND o.generation=b.generation AND o.attempt=b.attempt
      JOIN ${db.table("heads")} AS h ON h.chart_name=b.parent_chart AND h.instance_id=b.parent_instance
      WHERE (o.chart_name,o.instance_id) IN (${db.rows(keys, coordinateColumns)})
      ORDER BY o.chart_name,o.instance_id${db.share}${sql.literal(db.pg ? " OF b,o" : "")}`
    if (links.length !== ancestors.length) return reject("MissingAncestry")
    for (const [i, t] of path.slice(1).entries()) {
      const link = links.find(
        (row) => row.child_chart === t.chartName && row.child_instance === t.instanceId,
      )
      if (
        !link ||
        !verifyAddress(link) ||
        keyOf(parent(link)) !== keyOf(ancestors[i]!) ||
        JSON.stringify(parse<readonly Target[]>(link.ancestors_json).map(keyOf)) !==
          JSON.stringify(ancestors.slice(0, i + 1).map(keyOf))
      )
        return reject("InvalidAncestry")
      if (!link.open) return yield* failure(who, "OwnershipFenceClosed", t.instanceId)
    }
    const depth = (link: Origin) => ancestors.findIndex((t) => keyOf(t) === keyOf(parent(link)))
    const [parked] = links
      .filter((link) => link.incident_id)
      .sort((a, b) => Number(!!a.resolving) - Number(!!b.resolving) || depth(a) - depth(b))
    if (parked?.incident_id)
      return yield* new Engine.InstanceParked({ ...parent(parked), incidentId: parked.incident_id })
    for (const { status } of links)
      if (status !== "running") return yield* failure(who, "OwnershipFenceClosed", status)
  })
}

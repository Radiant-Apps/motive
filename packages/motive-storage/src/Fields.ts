import { Cause, Effect, Schema } from "effect"
import type { SqlError } from "effect/sql"
import { Engine, evidence, FieldCodec } from "@radiantops/motive/driver"
import { incidentBytes } from "@radiantops/motive/internal"
import { coordinateColumns, failure, type Database, type Target } from "./Database.js"
import type { Head, Commit } from "./Heads.js"
import * as Manifests from "./Manifests.js"
import { columnsOf } from "./Migrations.js"

export const pack = (encoded: string) => FieldCodec.pack(encoded, Manifests.digest)
interface Field {
  readonly digest: string
  readonly value_json: string
}
export type Physical = Omit<Head, "lineage_json"> & {
  readonly manifest_digest: string | null
  readonly fields_json: string | null
}

// Cluster keeps one Target object for the lifetime of an activation. Its
// identity only finds a candidate. The locked SQL row authorizes reuse.
type Cached = Pick<
  Physical,
  "chart_name" | "instance_id" | "seq" | "epoch" | "head_json" | "fields_json"
> & {
  readonly encoded: string
}
// A request ID is any text, so its column holds the JSON spelling of it.
const RequestId = Schema.fromJsonString(Schema.NonEmptyString)
const residents = new WeakMap<Database, WeakMap<Target, Cached>>()

/** How a reader gets a document back: its body in one row, and each detached
 * value in a row of its own. */
interface Rows {
  /** For the log. It may name a place in the chart, never a key or a value. */
  readonly name: string
  readonly columns: number
  /** Bytes in the other columns of the row with the body. */
  readonly besideBody: number
  /** Bytes in the other columns of a row with a value, without its digest. */
  readonly besideValue: number
}
const statuses = ["running", "parked", ...Engine.InstanceEnded.fields.status.literals]
const longestStatus = Math.max(...statuses.map((status) => status.length))
/** The unlocked query below has 14 head columns plus digest and value. Epoch is
 * a binary int4. seq, through and updated_at are float8. A row with a value has
 * NULL in all the head columns. `metadataBytes` is the text in the columns that
 * keep their size.
 *
 * Failed work has to park a machine whatever its size, and an operator then has
 * to resolve the incident. Neither can wait for a smaller step. So every step
 * leaves room for the longest status, the ID of an incident and the ID of a
 * request. The body names the status too, and an interrupt makes it longer. */
export function headRows(metadataBytes: number, status: string): Rows {
  const statusBytes = Buffer.byteLength(status)
  return {
    name: "head",
    columns: 16,
    besideBody:
      4 +
      3 * 8 +
      metadataBytes +
      Math.max(longestStatus - statusBytes, 0) +
      // A driver can save a longer status of its own. An incident replaces it.
      Math.max(longestStatus + incidentBytes, statusBytes),
    besideValue: 0,
  }
}

// PgProtocol limits each DataRow, not the total result. The row begins with its
// length and its number of columns. Every column, even NULL, has a length too.
const room = (maxMessageSize: number, columns: number) => maxMessageSize - (4 + 2 + columns * 4)
/** A UTF-16 unit takes at most three bytes, so only long text has to be counted. */
const exceeds = (text: string, bytes: number) => text.length * 3 > bytes && Buffer.byteLength(text) > bytes
function oversized(
  maxMessageSize: number,
  { body, index, fields }: FieldCodec.Parts,
  rows: Rows,
  manifest: string,
) {
  const available = room(maxMessageSize, rows.columns)
  if (exceeds(body + (index ?? ""), available - rows.besideBody)) return rows.name
  // The description of the chart is read alone, as the only column of its row.
  if (exceeds(manifest, room(maxMessageSize, 1))) return "chart description"
  for (const [digest, text] of fields)
    if (exceeds(text, available - rows.besideValue - digest.length)) {
      const field = index && FieldCodec.readIndex(index).find(([, ...ids]) => ids.includes(digest))?.[0]
      return `field ${JSON.stringify(field)} of ${rows.name}`
    }
}
/** Refuse a document that this PostgreSQL client could save but not read back. */
export function checkSize(
  { maxMessageSize }: Database,
  target: Target,
  parts: FieldCodec.Parts,
  rows: Rows,
  manifest = "",
) {
  if (maxMessageSize === undefined) return Effect.void
  const part = oversized(maxMessageSize, parts, rows, manifest)
  if (part === undefined) return Effect.void
  const error = failure(target, "PostgresCheckpointExceedsMaxMessageSize", part)
  // A discarded command has no caller to receive the error. Report only
  // coordinates and the configured limit, never the encoded value.
  return Effect.andThen(
    Effect.logWarning(
      `${error.operation} for ${JSON.stringify([target.chartName, target.instanceId])}. Checkpoint ${part} exceeds maxMessageSize of ${maxMessageSize} bytes.`,
    ),
    Effect.fail(error),
  )
}

export function read(
  db: Database,
  target: Target,
  lock: "write" | "read" | "none",
  standalone = false,
): Effect.Effect<Head | undefined, SqlError.SqlError | Engine.CheckpointIncompatible> {
  const { sql } = db
  const suffix = lock === "write" ? db.lock : lock === "read" ? db.share : sql.literal("")
  // Without a row lock (including read-only roles), obtain header and values
  // from one statement snapshot. A waiter must fetch parts AFTER taking its lock.
  const heads = db.table("heads")
  const where = sql`h.chart_name=${target.chartName} AND h.instance_id=${target.instanceId}`
  const load = Effect.gen(function* () {
    let row: Physical | undefined
    let parts: readonly Field[] | string | undefined
    if (lock !== "none") {
      ;[row] =
        yield* sql<Physical>`SELECT ${columnsOf(db, "heads")} FROM ${heads} h WHERE ${where}${suffix}`
    } else if (db.pg) {
      // One header and one row per field. Repeating the header for every
      // field is quadratic. JSON aggregation escapes already encoded values.
      const statement = sql<
        (Physical & { digest: null; value_json: null }) | Field
      >`SELECT ${columnsOf(db, "heads", (name) => `CASE WHEN f.digest IS NULL THEN h.${name} END AS ${name}`)},f.digest,f.value_json
        FROM ${heads} h CROSS JOIN LATERAL (
          SELECT NULL::text AS digest, NULL::text AS value_json
          UNION ALL SELECT digest,value_json FROM ${db.table("head_fields")}
          WHERE h.fields_json IS NOT NULL AND (chart_name,instance_id)=(h.chart_name,h.instance_id)
        ) f WHERE ${where}`
      const rows = yield* standalone ? statement.unprepared : statement
      const header = rows.find((r) => r.digest === null)
      if (!header) return
      const { digest: _digest, value_json: _value, ...current } = header
      row = current
      if (row.fields_json !== null) parts = rows.filter((r) => r.digest !== null)
    } else {
      const [found] = yield* sql<
        Physical & { payload: string | null }
      >`SELECT ${columnsOf(db, "heads")}, CASE WHEN h.fields_json IS NOT NULL THEN
        (SELECT json_group_array(json_object('digest',digest,'value_json',value_json))
          FROM ${db.table("head_fields")} WHERE (chart_name,instance_id)=(h.chart_name,h.instance_id)) END AS payload
        FROM ${heads} h WHERE ${where}`
      if (!found) return
      const { payload, ...current } = found
      row = current
      if (payload !== null) parts = payload
    }
    if (!row) return
    return yield* restore(db, target, row, lock, standalone, lock === "none" ? (parts ?? []) : undefined)
  })
  return lock === "none" ? load : db.transaction(load)
}

/** The heads have already been locked in order. A separate statement now sees
 * the fields committed by any writer we waited for. Use the ordinal alone beside
 * a field so that even the largest readable field still fits in its row. */
export function locked(db: Database, rows: readonly Physical[]) {
  return Effect.gen(function* () {
    const manifests = yield* Manifests.batch(db, rows)
    const wanted = rows.flatMap(({ chart_name, instance_id, fields_json }, position) =>
      fields_json === null ? [] : [{ chart_name, instance_id, position }],
    )
    const parts = new Map<number, Field[]>()
    if (wanted.length) {
      const fields = yield* db.sql<Field & { position: number }>`SELECT i.position,f.digest,f.value_json
        FROM ${db.table("head_fields")} AS f JOIN (${db.rows(wanted, { ...coordinateColumns, position: "integer" })}) AS i
          ON (f.chart_name,f.instance_id)=(i.chart_name,i.instance_id)`
      for (const field of fields) {
        const list = parts.get(field.position)
        if (list) list.push(field)
        else parts.set(field.position, [field])
      }
    }
    return yield* Effect.forEach(rows, (row, i) =>
      restore(
        db,
        { chartName: row.chart_name, instanceId: row.instance_id },
        row,
        "write",
        false,
        parts.get(i) ?? [],
        manifests,
      ),
    )
  })
}

function restore(
  db: Database,
  target: Target,
  row: Physical,
  lock: "write" | "read" | "none",
  standalone: boolean,
  parts?: readonly Field[] | string,
  manifests?: ReadonlyMap<string, string>,
) {
  const { sql } = db
  return Effect.gen(function* () {
    const { fields_json, manifest_digest, ...rest } = row
    const phase = lock === "write" ? "BeforeCommit" : "Read"
    const lineage_json = yield* Manifests.read(
      db,
      target,
      { seq: row.seq, manifest_digest },
      phase,
      standalone,
      manifests,
    )
    const incompatible = (reason: string) =>
      new Engine.CheckpointIncompatible({
        chartName: target.chartName,
        instanceId: target.instanceId,
        seq: row.seq,
        artifact: "Head",
        phase,
        evidence: evidence(Cause.fail(reason)),
      })
    const resolving =
      row.resolving === null
        ? null
        : yield* Schema.decodeEffect(RequestId)(row.resolving).pipe(
            Effect.mapError(() => incompatible("InvalidRequestId")),
          )
    const head = { ...rest, lineage_json, resolving }
    if (fields_json === null) return head
    const prior = lock === "write" && residents.get(db)?.get(target)
    if (
      prior &&
      prior.chart_name === row.chart_name &&
      prior.instance_id === row.instance_id &&
      prior.epoch === row.epoch &&
      prior.seq === row.seq &&
      prior.head_json === row.head_json &&
      prior.fields_json === fields_json
    )
      return { ...head, head_json: prior.encoded }
    const fields =
      parts ??
      (yield* sql<Field>`SELECT digest,value_json FROM ${db.table("head_fields")}
      WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId}`)
    return yield* Effect.try({
      try: () => {
        const saved: readonly Field[] = typeof fields === "string" ? JSON.parse(fields) : fields
        return {
          ...head,
          head_json: FieldCodec.unpack(
            head.head_json,
            fields_json,
            saved.map((f) => [f.digest, f.value_json]),
            Manifests.digest,
          ),
        }
      },
      catch: () => incompatible("InvalidCheckpointFields"),
    })
  })
}

export function save(
  db: Database,
  target: Target,
  prior: string | null,
  parts: FieldCodec.Parts,
  change: Commit,
) {
  const { sql } = db
  const { chartName, instanceId } = target
  const { index, fields } = parts
  return Effect.gen(function* () {
    if (prior !== index) {
      const old = yield* Effect.try({
        try: () => FieldCodec.digests(prior),
        catch: () => failure(target, "InvalidCheckpointFields", prior),
      })
      const remove = [...old].filter((id) => !fields.has(id)).map((digest) => ({ digest }))
      const put = [...fields]
        .filter(([id]) => !old.has(id))
        .map(([digest, value_json]) => ({ digest, value_json }))
      if (remove.length)
        yield* sql`DELETE FROM ${db.table("head_fields")} WHERE chart_name=${chartName} AND instance_id=${instanceId}
          AND digest IN (${db.rows(remove, { digest: "text" })})`
      if (put.length)
        yield* sql`INSERT INTO ${db.table("head_fields")}(chart_name,instance_id,digest,value_json)
          SELECT ${chartName},${instanceId},batch.* FROM (${db.rows(put, { digest: "text", value_json: "text" })}) AS batch WHERE true
          ON CONFLICT(chart_name,instance_id,digest) DO NOTHING`
    }
    const {
      encoded,
      epoch,
      step: { seq },
    } = change
    const { body } = parts
    yield* sql.afterCommit(
      Effect.sync(() => {
        let cache = residents.get(db)
        if (index === null) {
          cache?.delete(target)
          return
        }
        if (!cache) residents.set(db, (cache = new WeakMap()))
        cache.set(target, {
          chart_name: chartName,
          instance_id: instanceId,
          epoch,
          seq,
          head_json: body,
          fields_json: index,
          encoded,
        })
      }),
    )
  })
}

import { Effect } from "effect"
import { FieldCodec } from "@radiantops/motive/driver"
import { failure, type Database, type Target } from "./Database.js"
import * as Fields from "./Fields.js"
import type { MemberRow, Removed } from "./Heads.js"
import * as Manifests from "./Manifests.js"

interface Saved extends Removed {
  /** The body of a member, or one of its values. */
  readonly text: string
  readonly fields_json: string | null
  readonly digest: string | null
}
const slot = { mount_id: "text", member_key: "text" } as const
const slotOf = (row: Removed) => JSON.stringify([row.mount_id, row.member_key])
const own = ({ sql }: Database, target: Target) =>
  sql`chart_name=${target.chartName} AND instance_id=${target.instanceId}`

/** The five columns of the query below. Every row repeats the mount and the key. */
function rowsOf({ mount_id, member_key }: Removed) {
  const key = Buffer.byteLength(mount_id) + Buffer.byteLength(member_key)
  return {
    name: "member of " + JSON.stringify(mount_id),
    columns: 5,
    besideBody: key,
    besideValue: key,
  }
}

/** Every member with all of its values, from one statement and so from one snapshot. */
export function read(db: Database, target: Target, standalone = false) {
  const { sql } = db
  const statement = sql<Saved>`SELECT mount_id,member_key,member_json AS text,fields_json,NULL AS digest
      FROM ${db.table("members")} WHERE ${own(db, target)}
    UNION ALL SELECT mount_id,member_key,value_json,NULL,digest
      FROM ${db.table("member_fields")} WHERE ${own(db, target)}
    ORDER BY mount_id,member_key`
  return Effect.flatMap(standalone ? statement.unprepared : statement, (rows) =>
    Effect.try({
      try: () => {
        const values = new Map<string, [string, string][]>()
        for (const row of rows)
          if (row.digest !== null) {
            const found = values.get(slotOf(row))
            if (found) found.push([row.digest, row.text])
            else values.set(slotOf(row), [[row.digest, row.text]])
          }
        return rows.flatMap(({ mount_id, member_key, text, fields_json, digest }): MemberRow[] => {
          if (digest !== null) return []
          const row = { mount_id, member_key, member_json: text }
          if (fields_json === null) return [row]
          const fields = values.get(slotOf(row)) ?? []
          return [
            {
              ...row,
              member_json: FieldCodec.unpack(text, fields_json, fields, Manifests.digest, "member"),
            },
          ]
        })
      },
      catch: (error) => failure(target, "InvalidCheckpointFields", error, "Read"),
    }),
  )
}

interface Packed {
  readonly bodies: readonly (MemberRow & { readonly fields_json: string | null })[]
  readonly values: readonly (Removed & { readonly digest: string; readonly value_json: string })[]
}
/** Split the members that a step changed into the rows of both tables. This can
 * refuse one that is too large. A caller can catch that inside its own
 * transaction and commit, so call this before the step writes anything. */
export function pack(db: Database, target: Target, put: readonly MemberRow[]) {
  return Effect.gen(function* () {
    const bodies: Packed["bodies"][number][] = []
    const values: Packed["values"][number][] = []
    for (const { member_json, ...key } of put) {
      const parts = FieldCodec.pack(member_json, Manifests.digest, "member")
      yield* Fields.checkSize(db, target, parts, rowsOf(key))
      const { body, index, fields } = parts
      bodies.push({ ...key, member_json: body, fields_json: index })
      for (const [digest, value_json] of fields) values.push({ ...key, digest, value_json })
    }
    return { bodies, values }
  })
}

/** Save the members that a step changed, without writing a value again that is already there. */
export function save(db: Database, target: Target, { bodies, values }: Packed, remove: readonly Removed[]) {
  const { sql } = db
  if (!bodies.length && !remove.length) return Effect.void
  return Effect.gen(function* () {
    const members = db.table("members")
    const table = db.table("member_fields")
    const reference = { ...slot, digest: "text" } as const
    const named = db.rows(
      values.map(({ value_json: _value, ...key }) => key),
      reference,
    )
    const saved = values.length
      ? yield* sql<Removed & { digest: string }>`SELECT mount_id,member_key,digest FROM ${table}
          WHERE ${own(db, target)} AND (mount_id,member_key,digest) IN (${named})`
      : []
    const present = new Set(saved.map((row) => slotOf(row) + row.digest))
    const missing = values.filter((row) => !present.has(slotOf(row) + row.digest))
    const touched = [...bodies, ...remove].map(({ mount_id, member_key }) => ({ mount_id, member_key }))
    const statements = [
      sql`DELETE FROM ${table} WHERE ${own(db, target)} AND (mount_id,member_key) IN (${db.rows(touched, slot)})
        AND (mount_id,member_key,digest) NOT IN (${named})`,
    ]
    if (remove.length)
      statements.push(sql`DELETE FROM ${members}
        WHERE ${own(db, target)} AND (mount_id,member_key) IN (${db.rows(remove, slot)})`)
    if (bodies.length)
      statements.push(sql`INSERT INTO ${members}(chart_name,instance_id,mount_id,member_key,member_json,fields_json)
        SELECT ${target.chartName},${target.instanceId},batch.*
          FROM (${db.rows(bodies, { ...slot, member_json: "text", fields_json: "text" })}) AS batch WHERE true
        ON CONFLICT(chart_name,instance_id,mount_id,member_key)
        DO UPDATE SET member_json=excluded.member_json,fields_json=excluded.fields_json`)
    if (missing.length)
      statements.push(sql`INSERT INTO ${table}(chart_name,instance_id,mount_id,member_key,digest,value_json)
        SELECT ${target.chartName},${target.instanceId},batch.*
          FROM (${db.rows(missing, { ...reference, value_json: "text" })}) AS batch`)
    yield* sql.batch(statements)
  })
}

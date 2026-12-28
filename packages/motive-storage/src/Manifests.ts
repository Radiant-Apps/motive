import { hash } from "node:crypto"
import { Cause, Effect } from "effect"
import type { SqlError } from "effect/sql"
import { Engine, evidence } from "@radiantops/motive/driver"
import type { Database, Target } from "./Database.js"

export const digest = (text: string) => hash("sha256", text)

// The description of a chart version has one row, which all its machines share.
// The key is the digest of the text, so a text that was read once stays right.
const known = new WeakMap<Database, Map<string, string>>()

export function read(
  db: Database,
  target: Target,
  head: { readonly seq: number; readonly manifest_digest: string | null },
  phase: Engine.CheckpointIncompatible["phase"],
  standalone = false,
  batch?: ReadonlyMap<string, string>,
): Effect.Effect<string, SqlError.SqlError | Engine.CheckpointIncompatible> {
  const { seq, manifest_digest: id } = head
  if (id === null) return Effect.succeed("{}")
  let texts = known.get(db)
  if (!texts) known.set(db, (texts = new Map()))
  const saved = texts.get(id)
  if (saved !== undefined) return Effect.succeed(saved)
  const query = db.sql<{
    manifest_json: string
  }>`SELECT manifest_json FROM ${db.table("manifests")} WHERE digest=${id}`
  const found = batch
    ? Effect.succeed(batch.get(id))
    : Effect.map(standalone ? query.unprepared : query, ([row]) =>
        row && digest(row.manifest_json) === id ? row.manifest_json : undefined,
      )
  return Effect.flatMap(found, (text) => {
    if (text !== undefined) {
      texts.set(id, text)
      return Effect.succeed(text)
    }
    const { chartName, instanceId } = target
    return Effect.fail(
      new Engine.CheckpointIncompatible({
        chartName,
        instanceId,
        seq,
        artifact: "Head",
        phase,
        evidence: evidence(Cause.fail("InvalidCheckpointManifest")),
      }),
    )
  })
}

/** A description can fill a PostgreSQL row. Read only its text, in request
 * order, keeping a slot for every missing row so we verify each digest against
 * the text stored under that key. */
export function batch(db: Database, heads: readonly { readonly manifest_digest: string | null }[]) {
  const cached = known.get(db)
  const ids = new Set<string>()
  for (const { manifest_digest: id } of heads) if (id !== null && !cached?.has(id)) ids.add(id)
  return Effect.gen(function* () {
    const result = new Map<string, string>()
    if (!ids.size) return result
    const wanted = [...ids].map((id, position) => ({ id, position }))
    const rows = yield* db.sql<{ manifest_json: string | null }>`SELECT m.manifest_json
      FROM (${db.rows(wanted, { id: "text", position: "integer" })}) AS i
      LEFT JOIN ${db.table("manifests")} AS m ON m.digest=i.id ORDER BY i.position`
    for (const [i, { manifest_json: text }] of rows.entries()) {
      const { id } = wanted[i]!
      if (text !== null && digest(text) === id) result.set(id, text)
    }
    return result
  })
}

/** The description as a column, for a query that names the heads table `h`. */
export const column = (db: Database) =>
  db.sql`COALESCE((SELECT manifest_json FROM ${db.table("manifests")} WHERE digest=h.manifest_digest),'{}')
    AS lineage_json`

/** Only a start and a migration save a description. Nothing deletes one. */
export const save = (db: Database, text: string) =>
  db.sql`INSERT INTO ${db.table("manifests")}(digest,manifest_json) VALUES(${digest(text)},${text})
    ON CONFLICT(digest) DO NOTHING`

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
  return Effect.flatMap(standalone ? query.unprepared : query, ([row]) => {
    if (row && digest(row.manifest_json) === id) {
      texts.set(id, row.manifest_json)
      return Effect.succeed(row.manifest_json)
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

/** The description as a column, for a query that names the heads table `h`. */
export const column = (db: Database) =>
  db.sql`COALESCE((SELECT manifest_json FROM ${db.table("manifests")} WHERE digest=h.manifest_digest),'{}')
    AS lineage_json`

/** Only a start and a migration save a description. Nothing deletes one. */
export const save = (db: Database, text: string) =>
  db.sql`INSERT INTO ${db.table("manifests")}(digest,manifest_json) VALUES(${digest(text)},${text})
    ON CONFLICT(digest) DO NOTHING`

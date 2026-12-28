import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PgClient } from "@effect/sql-pg"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Context, Effect, Layer } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { ProviderFence } from "@radiantops/motive-storage"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"

export { database, pgConfig, postgres }
export const backend = postgres ? "postgres18" : "sqlite"
export const directory =
  process.env.MOTIVE_PROOF_DIR ?? mkdtempSync(join(tmpdir(), "motive-cluster-proof-"))
export function record(name: string, data: object) {
  writeFileSync(
    join(process.env.ARTIFACTS ?? directory, name + "-" + backend + ".json"),
    JSON.stringify({ backend, ...data }, null, 2) + "\n",
  )
  console.log(name, JSON.stringify(data))
}

export const makeSink = (prefix: string) =>
  Effect.gen(function* () {
    const client: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> = postgres
      ? PgClient.layer(pgConfig())
      : SqliteClient.layer({ filename: join(directory, "provider.sqlite") })
    const scope = yield* Layer.build(Layer.fresh(client))
    const sql = Context.get(scope, SqlClient.SqlClient)
    const fence = new ProviderFence(sql, { prefix })
    yield* fence.initialize()
    return { sql, fence }
  })

/** The predicate observes a concrete commit, grant or lock. The enclosing
 * proof has a deadline, so a missing event fails the run. */
export function until<A, E, R>(read: Effect.Effect<A, E, R>, ready: (value: A) => boolean) {
  return Effect.gen(function* () {
    while (true) {
      const value = yield* read
      if (ready(value)) return value
      yield* Effect.yieldNow
    }
  })
}
export function required<A>(value: A | undefined): A {
  assert(value !== undefined)
  return value
}

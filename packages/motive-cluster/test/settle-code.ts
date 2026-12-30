import { type Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// A code and its latest receipt are two values, so each has its own `last`.
// A deleted code keeps its row and its `last`, and its text becomes NULL.
// codes    (provider TEXT, key TEXT, text TEXT, last BIGINT, PRIMARY KEY (provider, key))
// receipts (provider TEXT, key TEXT, receipt TEXT, last BIGINT, PRIMARY KEY (provider, key))
// staged   (grant_id TEXT, path TEXT, text TEXT, PRIMARY KEY (grant_id, path))
type Settlement = Resource.Settlement<Resource.Base>
type Call = Pick<Settlement, "_tag" | "provider" | "order" | "grant" | "path"> & {
  readonly key: string
  readonly evidence?: unknown
}
export const settle = ({ _tag, provider, key, order, grant, path, evidence }: Call) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const drafts =
          _tag === "Publish"
            ? yield* sql<{ text: string }>`DELETE FROM staged
                WHERE grant_id = ${grant.id} AND path = ${JSON.stringify(path)} RETURNING text`
            : []
        const text = drafts[0]?.text ?? null
        const [newer] = yield* sql`INSERT INTO codes (provider, key, text, last)
          VALUES (${provider}, ${key}, ${text}, ${order})
          ON CONFLICT (provider, key) DO UPDATE SET text = excluded.text, last = excluded.last
          WHERE codes.last < excluded.last RETURNING last`
        if (_tag === "Publish" && newer && text === null)
          return yield* Effect.die(new Error("Nothing was staged for " + key))
        if (_tag === "Acknowledge")
          yield* sql`INSERT INTO receipts (provider, key, receipt, last)
            VALUES (${provider}, ${key}, ${JSON.stringify(evidence) ?? null}, ${order})
            ON CONFLICT (provider, key) DO UPDATE
            SET receipt = excluded.receipt, last = excluded.last
            WHERE receipts.last < excluded.last`
      }),
    )
  }).pipe(Effect.orDie)

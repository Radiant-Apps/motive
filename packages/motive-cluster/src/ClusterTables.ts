/** Queries that depend on Effect Cluster's SQL schema. Ordinary message
 * delivery, reply decoding, resets and retention use MessageStorage. */
import { Effect } from "effect"
import type { SqlError } from "effect/sql"
import { MessageSize, type Database } from "@radiantops/motive-storage/internal"

type IdRows = Effect.Effect<readonly { id: string }[], SqlError.SqlError>

/** Whether the database has this reply. It is saved together with the step.
 * PostgreSQL can still be working on a COMMIT whose connection is gone. It holds
 * the lock on the request until then, so this fails and is tried again. */
export function saved(
  { sql, pg }: Database,
  prefix: string,
  reply: { readonly requestId: string; readonly id: string },
) {
  const id = sql.literal(BigInt(reply.requestId).toString())
  return Effect.map(
    sql<{ reply: string | null }>`SELECT CAST(last_reply_id AS TEXT) AS reply
      FROM ${sql(prefix + "_messages")} WHERE id=${id}${sql.literal(pg ? " FOR SHARE NOWAIT" : "")}`,
    ([row]) => row?.reply === reply.id,
  )
}

/** Cluster runs a request again when it cannot find the reply. Call this under
 * the lock on the machine's head. A command that changed the machine finished
 * under that lock, and only a finished request is ever removed. A failure is
 * saved later, without the lock, but a failed command changed nothing. */
export function isFinished(db: Database, requestId: string) {
  const { sql } = db
  if (!db.clusterPrefix) return Effect.succeed(false)
  const messages = sql(db.clusterPrefix + "_messages")
  return Effect.map(
    sql`SELECT 1 FROM ${messages} WHERE id=${sql.literal(BigInt(requestId).toString())} AND processed=false`,
    (rows) => rows.length === 0,
  )
}

/** No reply can mean either pending or deleted. unprocessedMessagesById
 * also excludes future deliveries and loads the payload. requestsForAddress
 * reads every request with that tag. We need only these IDs. */
export function present({ sql }: Database, name: string, ids: readonly bigint[]): IdRows {
  if (!ids.length) return Effect.succeed([])
  const list = sql.literal(ids.map((id) => BigInt(id).toString()).join(","))
  return sql<{ id: string }>`SELECT CAST(id AS TEXT) AS id FROM ${sql(name + "_messages")}
    WHERE id IN (${list})`
}

/** Reading even one oversized payload closes the PostgreSQL connection.
 * Match repliesFor's WithExit and unacknowledged Chunk rows by byte length
 * so isolating a bad reply never requires reading it again. */
export function oversizedReplies(db: Database, name: string, ids: readonly bigint[]): IdRows {
  if (!ids.length) return Effect.succeed([])
  const { sql } = db
  const list = sql.literal(ids.map((id) => BigInt(id).toString()).join(","))
  return sql<{ id: string }>`SELECT CAST(request_id AS TEXT) AS id
    FROM ${sql(name + "_replies")} WHERE request_id IN (${list})
      AND (kind=0 OR (kind IS NULL AND NOT acked)) AND octet_length(payload)>${MessageSize.room(db)!}`
}

/** Cluster's read includes the last acknowledged chunk. Reserve only
 * oversized rows without transferring the request or chunk to this runner. */
export function reserveOversized(db: Database, name: string, shards: readonly string[]) {
  const { sql } = db
  const table = sql(name + "_messages")
  const replies = sql(name + "_replies")
  return sql<MessageSize.Unread & { entity_type: string; entity_id: string; streams: boolean }>`
    WITH large AS (
      SELECT m.id AS found,r.id IS NOT NULL AS streams,
        octet_length(m.payload)+octet_length(m.headers)+COALESCE(octet_length(r.payload),0) AS size
      FROM ${table} AS m LEFT JOIN ${replies} AS r ON r.id=m.last_reply_id AND r.acked
      WHERE m.shard_id IN ${sql.in(shards)} AND m.processed=false
        AND octet_length(m.payload)+octet_length(m.headers)+COALESCE(octet_length(r.payload),0)
          >${MessageSize.room(db)!}
      ORDER BY m.rowid FOR UPDATE OF m)
    UPDATE ${table} SET last_read=now() FROM large WHERE id=found
    RETURNING CAST(id AS TEXT) AS id,entity_type,entity_id,size,streams,substr(payload,1,4000) AS start`
}

/** Cluster can poll for due messages but cannot tell us when to poll next. */
export function installSchedule({ sql }: Database, name: string) {
  return sql`CREATE INDEX IF NOT EXISTS ${sql(name + "_scheduled")} ON ${sql(name + "_messages")}(deliver_at,shard_id)
    WHERE processed=false AND deliver_at IS NOT NULL`
}
export function nextDeadline({ sql }: Database, name: string, before: number) {
  const messages = sql(name + "_messages")
  return sql<{
    deliver_at: number | string
  }>`SELECT deliver_at FROM ${messages}
    WHERE processed=false AND deliver_at IS NOT NULL AND deliver_at>${before}
    ORDER BY deliver_at,shard_id LIMIT 1`
}

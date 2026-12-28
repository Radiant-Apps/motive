import { Effect } from "effect"
import type { Database, Target } from "./Database.js"
import type { Step } from "./Heads.js"
import { room } from "./MessageSize.js"

/** A row that is too large for one read has null for its event and its undo. */
export type Row = Omit<Step, "event_json" | "undo_json"> &
  (Pick<Step, "event_json" | "undo_json"> | { readonly event_json: null; readonly undo_json: null })

/** @internal How a query of `steps` reads this column. PostgreSQL has the length of
 * a text beside it, so it need not read the text for this. A reader that only goes
 * back in time needs no more than the undo. */
export function column(db: Database, name: string, undoOnly = false) {
  const max = room(db)
  if (max === undefined || (name !== "event_json" && name !== "undo_json")) return name
  const texts = undoOnly ? ["undo"] : ["event", "undo", "trace", "provenance"]
  const bytes = texts.map((text) => `octet_length(${text}_json)`)
  return `CASE WHEN ${bytes.join("+")}<=${max} THEN ${name} END AS ${name}`
}

/** @internal This step with its event and its undo, or undefined if it is gone by
 * now. Every piece is a row of its own in one result, so they belong together.
 * PostgreSQL cuts a text by characters, and one can take four bytes. */
export function whole(db: Database, { chartName, instanceId }: Target, row: Row, standalone = false) {
  if (row.undo_json !== null) return Effect.succeed(row)
  const { sql } = db
  const size = sql.literal(String(Math.floor(room(db)! / 4)))
  const event = sql.literal(row.event_json === null ? "('event',event_json)," : "")
  // After a purge, another machine can have the same step at another time.
  const pieces = sql<{
    name: string
    piece: string
  }>`SELECT name,substr(text,(n-1)*${size}+1,${size}) AS piece
    FROM ${db.table("steps")} CROSS JOIN LATERAL (VALUES${event}('undo',undo_json)) AS t(name,text)
      CROSS JOIN LATERAL generate_series(1,octet_length(text)/${size}+1) AS n
    WHERE chart_name=${chartName} AND instance_id=${instanceId} AND seq=${row.seq}
      AND occurred_at=${row.occurred_at} ORDER BY name,n`
  return Effect.map(standalone ? pieces.unprepared : pieces, (rows): Step | undefined => {
    const text = (name: string) => rows.flatMap((r) => (r.name === name ? r.piece : [])).join("")
    return rows.length ? { ...row, event_json: text("event"), undo_json: text("undo") } : undefined
  })
}

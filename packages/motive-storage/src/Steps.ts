import { Effect } from "effect"
import type { SqlError } from "effect/sql"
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

/** @internal Fetch the pieces of every oversized step in one statement. Keep a
 * hole in the original position if a step was pruned, or replaced after a purge.
 * PostgreSQL cuts text by characters, each of which can take four bytes. */
export function page(
  db: Database,
  { chartName, instanceId }: Target,
  rows: readonly Row[],
  startId: string | null | undefined,
  standalone = false,
): Effect.Effect<readonly (Step | undefined)[], SqlError.SqlError> {
  if (rows.every((row) => row.undo_json !== null)) return Effect.succeed(rows)
  if (startId == null) return Effect.succeed(rows.map((row) => (row.undo_json === null ? undefined : row)))
  const large = rows.filter((row) => row.undo_json === null)
  const { sql } = db
  const size = sql.literal(String(Math.floor(room(db)! / 4)))
  // A rewind that projected only undo_json never needs an event.
  const event = sql.literal(large[0]!.event_json === null ? "('event',event_json)," : "")
  const wanted = db.rows(
    large.map(({ seq, occurred_at }) => ({ seq, occurred_at })),
    { seq: "double precision", occurred_at: "double precision" },
  )
  const pieces = sql<{
    seq: number
    name: "event" | "undo"
    piece: string
  }>`SELECT seq,name,substr(text,(n-1)*${size}+1,${size}) AS piece
    FROM ${db.table("steps")} CROSS JOIN LATERAL (VALUES${event}('undo',undo_json)) AS t(name,text)
      CROSS JOIN LATERAL generate_series(1,octet_length(text)/${size}+1) AS n
    WHERE chart_name=${chartName} AND instance_id=${instanceId} AND (seq,occurred_at) IN (${wanted})
      AND EXISTS (SELECT 1 FROM ${db.table("heads")}
        WHERE chart_name=${chartName} AND instance_id=${instanceId} AND start_id=${startId})
    ORDER BY seq,name,n`
  return Effect.map(standalone ? pieces.unprepared : pieces, (parts) => {
    const grouped = new Map<number, { event: string[]; undo: string[] }>()
    for (const { seq, name, piece } of parts) {
      let texts = grouped.get(seq)
      if (!texts) grouped.set(seq, (texts = { event: [], undo: [] }))
      texts[name].push(piece)
    }
    return rows.map((row): Step | undefined => {
      if (row.undo_json !== null) return row
      const texts = grouped.get(row.seq)
      return texts && { ...row, event_json: texts.event.join(""), undo_json: texts.undo.join("") }
    })
  })
}

import { Effect } from "effect"
import { Identity } from "@radiantops/motive/driver"
import { MessageSize, type Database, type Target } from "@radiantops/motive-storage/internal"
import { json, readRecord } from "./Runtime.js"

export interface Repair {
  readonly kind: "RepairExpiry"
  readonly provider: string
  readonly generation: string
}

export const id = (provider: string, generation: string) =>
  Identity.digest(json(["Expiry", provider, generation]))

interface Due {
  readonly next_deliver_at: number
  readonly provider_id: string
  readonly obligation_id: string
  readonly payload_json: string
  readonly chart_name: string
  readonly instance_id: string
}

export function page(
  db: Database,
  now: number,
  cursor?: Pick<Due, "next_deliver_at" | "provider_id" | "obligation_id">,
) {
  const { sql } = db
  const after = cursor
    ? sql`AND (o.next_deliver_at,o.provider_id,o.obligation_id)>
      (${cursor.next_deliver_at},${cursor.provider_id},${cursor.obligation_id})`
    : sql.literal("")
  // The scan reads the keys of all machines at once. One that this server cannot
  // read must not hide the others. Nobody can open its machine here either.
  const max = MessageSize.room(db)
  const readable = max === undefined ? sql.literal("") : sql`AND octet_length(o.payload_json)<=${max}`
  return sql<Due>`SELECT o.next_deliver_at,o.provider_id,o.obligation_id,o.payload_json,p.chart_name,p.instance_id
    FROM ${db.table("provider_obligations")} AS o JOIN ${db.table("provider_ledgers")} AS p
    ON o.provider_id=p.provider_id WHERE o.kind='Retention' AND o.next_deliver_at<=${now} ${readable} ${after}
    ORDER BY o.next_deliver_at,o.provider_id,o.obligation_id LIMIT 128`
}

export function matching(db: Database, batch: readonly { id: string }[]) {
  return db.sql<{ id: string }>`SELECT id FROM ${db.table("duties")}
    WHERE id IN (${db.rows(
      batch.map(({ id }) => ({ id })),
      { id: "text" },
    )})`
}

/** Repair overdue retention deadlines whose delivery is missing.
 * Page the deadline index once per pass and batch-probe the global duty keys.
 * Only the assigned provider sends the repair. Its mailbox checks the locked
 * ledger and missing job again, so duplicate scans are harmless. */
export function recover(
  db: Database,
  now: number,
  local: (target: Target) => boolean,
  send: (target: Target, cmd: Repair) => Effect.Effect<void>,
  unreadable: (target: Target, provider: string) => Effect.Effect<void>,
) {
  return Effect.gen(function* () {
    let cursor: Due | undefined
    while (true) {
      const rows: readonly Due[] = yield* page(db, now, cursor)
      const batch = []
      for (const row of rows) {
        const target = { chartName: row.chart_name, instanceId: row.instance_id }
        if (!local(target)) continue
        const generation = readRecord(row.payload_json)?.generation
        // One such row must not hide the rest of the runner's work.
        if (typeof generation !== "string") yield* unreadable(target, row.provider_id)
        else
          batch.push({ target, generation, provider: row.provider_id, id: id(row.provider_id, generation) })
      }
      if (batch.length) {
        const pending = yield* matching(db, batch)
        const known = new Set(pending.map((r) => r.id))
        for (const row of batch)
          if (!known.has(row.id))
            yield* send(row.target, {
              kind: "RepairExpiry",
              provider: row.provider,
              generation: row.generation,
            })
      }
      if (rows.length < 128) return
      cursor = rows.at(-1)
    }
  })
}

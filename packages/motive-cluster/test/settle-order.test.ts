import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import {
  changesProvider,
  keepsCounting,
  keepsUnnumbered,
  migration,
  noticesPublication,
  numbersWithoutExpiry,
  rack,
  settleOrder,
  type Charts,
  type Move,
  type Parts,
} from "../../motive/test/settle-order.js"
import { layerSingle } from "../src/index.js"

const host = (prefix: string, charts: Charts) =>
  Layer.provideMerge(charts, layerSingle({ clusterPrefix: prefix + "_c" }))
const storage = (prefix: string) => database({ prefix })
let count = 0
const fresh = (_: string, charts: Charts) => {
  const prefix = "settle_" + ++count
  return host(prefix, charts).pipe(Layer.provideMerge(storage(prefix)))
}
settleOrder(fresh)
numbersWithoutExpiry(fresh)
keepsCounting(storage, host, (to) => StatechartMigration.migrate(migration(to)))
const migrate = (move: Move) => StatechartMigration.migrate(move)
noticesPublication(fresh, migrate)
const migrateTree = ({ root, child }: Parts) =>
  StatechartMigration.migrateTree({
    declaration: root,
    rootId: "rack",
    child: () => Option.some(StatechartMigration.child(child)),
  })
changesProvider(storage, host, {
  migrate,
  migrateTree,
  count: () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      return (yield* db.sql`SELECT id FROM ${db.table("duties")}`).length
    }),
  postpone: (_, until) =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      yield* db.sql`UPDATE ${db.table("duties")}
        SET status='pending',claim_epoch=NULL,next_deliver_at=${until}`
    }),
  restores: true,
})
keepsUnnumbered(storage, host, (_, change) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const duties = db.table("duties")
    const rows = yield* db.sql<{ id: string; payload_json: string }>`SELECT id,payload_json
      FROM ${duties} WHERE kind='Acknowledge'`
    const [row, extra] = rows
    if (!row || extra) return yield* Effect.die(new Error("Expected one saved Acknowledge"))
    const { id, payload_json } = row
    yield* db.sql`UPDATE ${duties} SET payload_json=${change(payload_json)} WHERE id=${id}`
  }),
)

it.live("a provider keeps working past the largest 32-bit revision", () => {
  const prefix = "revision"
  const orders: number[] = []
  const { chart, charts } = rack("first")
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    const { sql } = db
    yield* engine.start(chart.name, "busy")
    yield* sql`UPDATE ${db.table("provider_ledgers")} SET revision=2147483646`
    for (let i = 0; i < 3; i++) yield* engine.send(chart.name, "busy", { _tag: "Erase" })
    const saved = (table: string) =>
      Effect.map(
        sql<{ revision: unknown }>`SELECT revision FROM ${db.table(table)} ORDER BY revision`,
        (rows) => rows.map((row) => Number(row.revision)),
      )
    expect(yield* saved("provider_ledgers")).toEqual([2147483649])
    // Older changes were pruned, and reading back undoes the newest.
    expect(yield* saved("provider_changes")).toEqual([2147483648, 2147483649])
    const { entries } = yield* engine.timeline(chart.name, "busy")
    expect(entries.map((entry) => entry.seq)).toEqual([3, 4])
    // JavaScript cannot count past this one, so the decision is refused.
    yield* sql`UPDATE ${db.table("provider_ledgers")} SET revision=9007199254740991`
    const refused = yield* Effect.exit(engine.send(chart.name, "busy", { _tag: "Erase" }))
    expect(refused._tag).toBe("Failure")
    expect((yield* engine.snapshot(chart.name, "busy")).seq).toBe(4)
  }).pipe(
    Effect.provide(
      host(prefix, charts(orders)).pipe(
        Layer.provideMerge(database({ prefix, redeliveryWindowMs: 0, stepRetention: 2 })),
      ),
    ),
  )
})

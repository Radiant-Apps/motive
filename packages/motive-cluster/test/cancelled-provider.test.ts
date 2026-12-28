import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { rack, replaces } from "../../motive/test/settle-order.js"
import { layerSingle } from "../src/index.js"
import { participant } from "../src/Migration.js"
import { Registry } from "../src/Runtime.js"

it.live("refuses a migration when the old release cancels an attempt during it", () => {
  const [first, second] = [rack("first"), rack("second")]
  const prefix = "cancelled"
  const host = first
    .charts([], "Abandon")
    .pipe(
      Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })),
      Layer.provideMerge(database({ prefix })),
    )
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const { db } = store
    const saved = (table: string) =>
      Effect.repeat(db.sql`SELECT * FROM ${db.table(table)}`, { until: (rows) => rows.length > 0 }).pipe(
        Effect.timeout("5 seconds"),
      )
    yield* engine.start("Rack", "rack")
    yield* engine.start("Printer", "printer")
    yield* saved("preparations")
    yield* engine.send("Rack", "rack", { _tag: "Close" })
    // This engine is the old release. The new one shares only its database.
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    registry.register(yield* second.registration)
    const release = {
      registry,
      sources: [],
      scope,
      store,
      notify: () => Effect.void,
      enqueue: () => Effect.void,
    }
    const next = participant(release as unknown as Parameters<typeof participant>[0])
    const migrate = (during: Effect.Effect<unknown>) =>
      StatechartMigration.migrate(replaces(first.chart, second)).pipe(
        Effect.provideService(StatechartMigration.MigrationParticipant, {
          ...next,
          decode: (read) =>
            Effect.map(next.decode(read), (decoded) => ({
              ...decoded,
              prepare: (plan) => Effect.tap(decoded.prepare(plan), () => during),
            })),
        }),
        Effect.flip,
      )
    const cancel = Effect.andThen(
      engine.interrupt("Printer", "printer"),
      saved("provider_obligations"),
    ).pipe(Effect.orDie)
    expect(yield* migrate(cancel)).toMatchObject({ operation: "MigrationProviderChanged" })
    expect(yield* migrate(Effect.void)).toMatchObject({
      artifact: expect.stringContaining(
        'The provider "Leaflet" still owes work that the new chart cannot finish.',
      ),
    })
  }).pipe(Effect.scoped, Effect.provide(host))
})

import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import * as subscription from "../../motive/test/component-subscription.js"
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { visit } from "../../motive/test/component-ownership.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

for (const either of [false, true]) {
  const prefix = either ? "dialog_compound" : "dialog_parallel"
  it.live(
    "the dialog keeps its history, retry, permit and child subscription across runners (" + prefix + ")",
    () =>
      Effect.gen(function* () {
        const test = yield* visit(either)
        const host = test.install.pipe(Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })))
        yield* test.start.pipe(Effect.provide(host, { local: true }))
        yield* test.finish(true).pipe(Effect.provide(host, { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    20000,
  )
}

it.live(
  "an old subscription can still run after refusal, then migrate both live clocks",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const source = yield* subscription.source
      const host = (next: boolean) => {
        const install = subscription.install(next)
        return install.pipe(
          Layer.provideMerge(layerSingle({ clusterPrefix: "watches_c", migrationSources: [source] })),
        )
      }
      const clocks = yield* subscription.start.pipe(Effect.provide(host(false), { local: true }))
      expect(clocks).toHaveLength(2)
      const saved = yield* store.head(subscription.target)
      const failure = yield* subscription.refusal.pipe(Effect.provide(host(true), { local: true }))
      expect(failure._tag).toBe("CheckpointIncompatible")
      expect(yield* store.head(subscription.target)).toEqual(saved)
      yield* subscription.resume(clocks, false).pipe(Effect.provide(host(false), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* StatechartMigration.migrate(subscription.change))._tag).toBe("Migrated")
        yield* subscription.resume(clocks, true)
      }).pipe(Effect.provide(host(true), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "watches" }))),
  20000,
)

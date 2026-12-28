import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import * as subscription from "../../motive/test/component-subscription.js"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schedule } from "effect"
import { visit } from "../../motive/test/component-ownership.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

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
      const saved = (yield* store.head(subscription.target))!
      yield* Effect.gen(function* () {
        // A recovery wake can race the read. Force the new runner to fence the old
        // one first, then check that refusing the snapshot commits no chart change.
        yield* (yield* Mailbox).wake(subscription.target)
        yield* store
          .head(subscription.target)
          .pipe(
            Effect.repeat({ until: (row) => row!.epoch > saved.epoch, schedule: Schedule.spaced(20) }),
            Effect.timeout("5 seconds"),
          )
        expect(yield* subscription.refusal).toMatchObject({
          _tag: "CheckpointIncompatible",
          phase: "Read",
          artifact: "ManifestMismatch",
        })
      }).pipe(Effect.provide(host(true), { local: true }))
      expect(yield* store.head(subscription.target)).toEqual({ ...saved, epoch: saved.epoch + 1 })
      yield* subscription.resume(clocks, false).pipe(Effect.provide(host(false), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* StatechartMigration.migrate(subscription.change))._tag).toBe("Migrated")
        yield* subscription.resume(clocks, true)
      }).pipe(Effect.provide(host(true), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "watches" }))),
  20000,
)

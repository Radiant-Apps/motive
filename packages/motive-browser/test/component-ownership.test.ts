import * as subscription from "../../motive/test/component-subscription.js"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { visit } from "../../motive/test/component-ownership.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

for (const either of [false, true])
  it.live(
    "the dialog keeps its history, retry, permit and child subscription across generations (" +
      (either ? "compound" : "parallel") +
      ")",
    () =>
      Effect.gen(function* () {
        const test = yield* visit(either)
        const host = BrowserStatechartEngine.layer(test.install, { beforeReady: Effect.void })
        yield* test.start.pipe(Effect.provide(host, { local: true }))
        yield* test.finish(true).pipe(Effect.provide(host, { local: true }))
      }).pipe(
        Effect.provide(
          IndexedDbStorage.layer({ database: "dialog", namespace: "page", indexedDB: new IDBFactory() }),
        ),
      ),
    15000,
  )

it.live(
  "an old subscription can still run after refusal, then migrate both live clocks",
  () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const source = yield* subscription.source
      const host = (next: boolean) => {
        const install = subscription.install(next)
        return BrowserStatechartEngine.layer(install, {
          beforeReady: Effect.void,
          migrationSources: [source],
        })
      }
      const clocks = yield* subscription.start.pipe(Effect.provide(host(false), { local: true }))
      expect(clocks).toHaveLength(2)
      const saved = yield* store.head(subscription.target)
      const failure = yield* subscription.refusal.pipe(Effect.provide(host(true), { local: true }))
      expect(failure._tag).toBe("CheckpointIncompatible")
      expect(yield* store.head(subscription.target)).toEqual(saved)
      yield* subscription.resume(clocks, false).pipe(Effect.provide(host(false), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* BrowserMigration.migrate(subscription.change))._tag).toBe("Migrated")
        yield* subscription.resume(clocks, true)
      }).pipe(Effect.provide(host(true), { local: true }))
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "watches", namespace: "page", indexedDB: new IDBFactory() }),
      ),
    ),
  20000,
)

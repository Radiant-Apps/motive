import { expect, it } from "@effect/vitest"
import { Effect, Schedule } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { fixture, moveProvider, provider, request } from "../../motive/test/migration-wake.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

for (const before of [true, false]) {
  it.live(
    "delivers foreign grants made " +
      (before ? "before" : "after") +
      " a migration that shifts waiting activities",
    () =>
      Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        const test = yield* fixture("client")
        const host = (next: boolean) =>
          BrowserStatechartEngine.layer(test.install(next), {
            beforeReady: Effect.void,
            migrationSources: [test.source],
          })
        // Hold claims across both commits, then deliver from a cold generation.
        const paused = { ...store, claimDuties: () => Effect.succeed([]) }
        const expected = yield* Effect.gen(function* () {
          const rows = yield* test.start
          if (before) yield* test.open
          return rows
        }).pipe(
          Effect.provide(host(false), { local: true }),
          Effect.provideService(IndexedDbStorageService, paused),
        )
        yield* Effect.gen(function* () {
          expect((yield* BrowserMigration.migrate(request))._tag).toBe("Migrated")
          const s = yield* test.snapshot
          expect(
            s.activities.map(({ ref, key, attempt, mount }) => ({ ref, key, attempt, mount })),
          ).toEqual(expected)
          if (!before) yield* test.open
          expect((yield* store.listDuties(provider)).map((d) => d.kind)).toEqual(["Wake", "Wake", "Wake"])
        }).pipe(
          Effect.provide(host(true), { local: true }),
          Effect.provideService(IndexedDbStorageService, paused),
        )
        yield* Effect.gen(function* () {
          expect(
            yield* store.listDuties(provider).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("20 millis"),
                times: 100,
                until: (rows) => !rows.length,
              }),
            ),
          ).toEqual([])
          yield* test.verify
          yield* store.validate
        }).pipe(Effect.provide(host(true), { local: true }))
      }).pipe(
        Effect.provide(
          IndexedDbStorage.layer({ database: "wake", namespace: "migration", indexedDB: new IDBFactory() }),
        ),
      ),
    15000,
  )
}

it.live(
  "uses the current provider policy when a foreign grant wakes a second claim",
  () =>
    Effect.gen(function* () {
      const test = yield* fixture("provider")
      const host = (relocate: boolean) =>
        BrowserStatechartEngine.layer(test.install(relocate), {
          beforeReady: Effect.void,
          migrationSources: [test.source],
        })
      yield* test.start.pipe(Effect.provide(host(false), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* BrowserMigration.migrate(moveProvider))._tag).toBe("Migrated")
        yield* test.verify
        expect(test.decisions.sort()).toEqual(["extra-one", "extra-three", "extra-two"])
      }).pipe(Effect.provide(host(true), { local: true }))
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "wake", namespace: "policy", indexedDB: new IDBFactory() }),
      ),
    ),
  15000,
)

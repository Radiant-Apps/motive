import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schedule } from "effect"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { fixture, moveProvider, provider, request } from "../../motive/test/migration-wake.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

for (const before of [true, false]) {
  const prefix = before ? "wake_before" : "wake_after"
  it.live(
    "delivers foreign grants made " +
      (before ? "before" : "after") +
      " a migration that shifts waiting activities",
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const test = yield* fixture("client")
        const host = (next: boolean) =>
          test
            .install(next)
            .pipe(
              Layer.provideMerge(
                layerSingle({ clusterPrefix: prefix + "_c", migrationSources: [test.source] }),
              ),
            )
        // Hold claims across both commits, then deliver from a cold runner.
        const claim = store.duties.claim.bind(store.duties)
        store.duties.claim = () => Effect.succeed([])
        const expected = yield* Effect.gen(function* () {
          const rows = yield* test.start
          if (before) yield* test.open
          return rows
        }).pipe(Effect.provide(host(false), { local: true }))
        yield* Effect.gen(function* () {
          expect((yield* StatechartMigration.migrate(request))._tag).toBe("Migrated")
          const s = yield* test.snapshot
          expect(
            s.activities.map(({ ref, key, attempt, mount }) => ({ ref, key, attempt, mount })),
          ).toEqual(expected)
          if (!before) yield* test.open
          expect((yield* store.duties.list(provider)).map((d) => d.kind)).toEqual(["Wake", "Wake", "Wake"])
        }).pipe(Effect.provide(host(true), { local: true }))
        store.duties.claim = claim
        yield* Effect.gen(function* () {
          expect(
            yield* store.duties.list(provider).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("20 millis"),
                times: 100,
                until: (rows) => !rows.length,
              }),
            ),
          ).toEqual([])
          yield* test.verify
        }).pipe(Effect.provide(host(true), { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    15000,
  )
}

it.live(
  "uses the current provider policy when a foreign grant wakes a second claim",
  () =>
    Effect.gen(function* () {
      const test = yield* fixture("provider")
      const host = (relocate: boolean) =>
        test
          .install(relocate)
          .pipe(
            Layer.provideMerge(
              layerSingle({ clusterPrefix: "wake_policy_c", migrationSources: [test.source] }),
            ),
          )
      yield* test.start.pipe(Effect.provide(host(false), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* StatechartMigration.migrate(moveProvider))._tag).toBe("Migrated")
        yield* test.verify
        expect(test.decisions.sort()).toEqual(["extra-one", "extra-three", "extra-two"])
      }).pipe(Effect.provide(host(true), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "wake_policy" }))),
  15000,
)

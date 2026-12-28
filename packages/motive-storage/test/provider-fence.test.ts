import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schedule } from "effect"
import {
  ProviderFence,
  Purge,
  make,
  type Reserved,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "./backend.js"

const target = { chartName: "Account", instanceId: "reused" }
const change = (grant: Reserved, status: "running" | "done") => ({
  ...grant,
  status,
  previous: 0,
  through: 0,
  encoded: "{}",
  step: {
    seq: 1,
    occurred_at: 1,
    event_json: "null",
    provenance_json: "{}",
    trace_json: "[]",
    undo_json: "[]",
  },
  put: [],
  remove: [],
})

for (const provider of ["local", "separate"] as const) {
  const prefix = "fence_reuse_" + provider
  it.live(`a late owner cannot reinstall at a ${provider} provider after purge and reuse`, () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      // Purging the chart cannot reach the provider's separate namespace.
      const fence =
        provider === "local" ? store.fence : new ProviderFence(sql, { prefix: prefix + "_objects" })
      yield* fence.initialize()
      const ledger = sql(prefix + "_writes")
      yield* sql`CREATE TABLE ${ledger}(writer TEXT NOT NULL)`
      const write = (grant: Reserved) =>
        fence.mutate(grant, sql`INSERT INTO ${ledger} VALUES (${grant.startId})`)

      const first = yield* store.reserve(target)
      yield* fence.install(first)
      // This runner pauses between reservation and installation.
      const paused = yield* store.reserve(target)
      const last = yield* store.reserve(target)
      yield* fence.install(last)
      yield* store.commit(target, change(last, "done"))
      expect(yield* Purge.purgeEndedTree(store.db, target)).toMatchObject({ purgedInstances: 1 })

      const reopened = yield* make({ prefix })
      const replacement = yield* reopened.reserve(target)
      expect(replacement.startId).not.toBe(paused.startId)
      expect(replacement.epoch).toBeGreaterThan(last.epoch)
      yield* fence.install(replacement)
      yield* reopened.commit(target, change(replacement, "running"))

      for (const stale of [paused, last, { ...paused, epoch: replacement.epoch }]) {
        expect(yield* Effect.flip(fence.install(stale))).toMatchObject({ operation: "StaleProviderEpoch" })
        expect(yield* Effect.flip(write(stale))).toMatchObject({ operation: "StaleProviderEpoch" })
      }
      yield* write(replacement)
      yield* fence.install(replacement)
      expect(yield* sql`SELECT writer FROM ${ledger}`).toEqual([{ writer: replacement.startId }])
    }).pipe(Effect.provide(database({ prefix }))),
  )
}

it.live("retrying a rolled back reservation after purge recovers the same grant", () =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    const first = yield* store.reserve(target)
    yield* store.commit(target, change(first, "done"))
    const paused = yield* store.reserve(target)
    yield* Purge.purgeEndedTree(store.db, target)
    const attempted = yield* Effect.flip(
      store.db.transaction(Effect.flatMap(store.reserve(target), Effect.fail)),
    )
    const next = yield* store.reserve(target)
    expect(next).toEqual(attempted)
    expect(next.epoch).toBeGreaterThan(paused.epoch)
    yield* store.fence.install(next)
    expect(yield* Effect.flip(store.fence.install(paused))).toMatchObject({
      operation: "StaleProviderEpoch",
    })
    // Purging the replacement must advance the existing mark as well.
    yield* store.commit(target, change(next, "done"))
    yield* Purge.purgeEndedTree(store.db, target)
    const third = yield* store.reserve(target)
    expect(third.epoch).toBeGreaterThan(next.epoch)
    expect(third.startId).not.toBe(next.startId)
    yield* store.fence.install(third)
    expect(yield* Effect.flip(store.fence.install(next))).toMatchObject({
      operation: "StaleProviderEpoch",
    })
  }).pipe(Effect.provide(database({ prefix: "fence_rollback" }))),
)

it.runIf(postgres)(
  "a reservation blocked by a concurrent purge sees its final epoch",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { db } = store
        const first = yield* store.reserve(target)
        yield* store.commit(target, change(first, "done"))
        const paused = yield* store.reserve(target)
        const deleted = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const purging = yield* Effect.forkChild(
          db.transaction(
            Effect.gen(function* () {
              yield* Purge.purgeEndedTree(db, target)
              yield* Deferred.succeed(deleted, undefined)
              yield* Deferred.await(release)
            }),
          ),
        )
        yield* Deferred.await(deleted)
        const acquiring = yield* Effect.forkChild(store.reserve(target))
        yield* db.sql`SELECT 1 FROM pg_locks WHERE relation='fence_race_heads'::regclass
        AND mode='RowExclusiveLock' AND cardinality(pg_blocking_pids(pid))>0`.pipe(
          Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("5 millis") }),
        )
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(purging)
        const replacement = yield* Fiber.join(acquiring)
        expect(replacement.epoch).toBeGreaterThan(paused.epoch)
        yield* store.fence.install(replacement)
        expect(yield* Effect.flip(store.fence.install(paused))).toMatchObject({
          operation: "StaleProviderEpoch",
        })
      }).pipe(Effect.timeout("10 seconds"), Effect.provide(database({ prefix: "fence_race" }))),
    ),
  15_000,
)

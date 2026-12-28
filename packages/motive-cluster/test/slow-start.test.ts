import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { PgClient } from "@effect/sql-pg"
import { Cause, Deferred, Effect, Fiber, Layer, Logger, Option, References, Schema } from "effect"
import { RunnerAddress } from "effect/cluster"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Press = Schema.TaggedStruct("Press", {})
const rules = Rules.of<typeof Lamp>()
class Lamp extends State.Atomic<Lamp>()("Lamp") {
  static rules = rules(this, ({ on }) => [on(Press)])
}
const lamp = Statechart.make(Lamp, { accepts: [Press] })

type Storage = Layer.Success<ReturnType<typeof database>>
/** A runner on a host of its own, and its warnings with their details. */
const runner = <E>(name: string, host: string, storage: Layer.Layer<Storage, E>, logs: string[] = []) =>
  layerSingle({
    clusterPrefix: name + "_c",
    runnerStorage: "sql",
    shardingConfig: {
      runnerAddress: Option.some(RunnerAddress.make(host, 34431)),
      shardLockExpiration: "12 seconds",
    },
  }).pipe(
    Layer.provideMerge(storage),
    Layer.provideMerge(
      Logger.layer([
        Logger.make(({ fiber, logLevel, message }) => {
          if (logLevel === "Warn")
            logs.push(message + " " + JSON.stringify(fiber.getRef(References.CurrentLogAnnotations)))
        }),
      ]),
    ),
  )
const start = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* lamp.register()
  return yield* engine.start(lamp.name, "one")
})

it("names the runner whose lease a start waits for", () => {
  const dir = mkdtempSync(join(tmpdir(), "motive-lease-"))
  const name = "slow_lease"
  const logs: string[] = []
  const storage = database({ prefix: name }, join(dir, "lease.sqlite"))
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* start.pipe(Effect.provide(runner(name, "first", storage)))
      // The next server finds what a crash leaves behind.
      yield* Effect.gen(function* () {
        const { sql, pg } = (yield* driverStorage).db
        const now = sql.literal(pg ? "now()" : "CURRENT_TIMESTAMP")
        yield* sql`DELETE FROM ${sql(name + "_c_locks")}`
        for (let i = 1; i <= 16; i++)
          yield* sql`INSERT INTO ${sql(name + "_c_locks")}(shard_id,address,acquired_at)
            VALUES(${"default:" + i},'crashed:34431',${now})`
      }).pipe(Effect.provide(storage))
      const { outcome } = yield* start.pipe(Effect.provide(runner(name, "second", storage, logs)))
      expect(outcome).toBe("AlreadyStarted")
      const told = logs.filter((line) => line.includes("this runner does not hold"))
      expect(told).toHaveLength(1)
      expect(told[0]).toMatch(/"runner":"crashed:34431","shards":1,"renewedSecondsAgo":\d/)
    }).pipe(Effect.ensuring(Effect.sync(() => rmSync(dir, { recursive: true, force: true })))),
  )
}, 40000)

it.runIf(postgres)(
  "says that it waits while another server prepares the tables",
  () => {
    const name = "slow_tables"
    const logs: string[] = []
    return Effect.runPromise(
      Effect.gen(function* () {
        const { sql } = (yield* driverStorage).db
        const locked = yield* Deferred.make<void>()
        const done = yield* Deferred.make<void>()
        const other = yield* Effect.forkChild(
          sql.withTransaction(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${"motive/cluster/" + name + "_c"},0))`.pipe(
              Effect.andThen(Deferred.succeed(locked, undefined)),
              Effect.andThen(Deferred.await(done)),
            ),
          ),
        )
        yield* Deferred.await(locked)
        const starting = yield* Effect.forkChild(
          start.pipe(Effect.provide(runner(name, "first", database({ prefix: name }), logs))),
        )
        yield* Effect.sleep("6 seconds")
        expect(logs).toEqual([expect.stringMatching(/^Still preparing the tables.*"slow_tables_c"/)])
        yield* Deferred.succeed(done, undefined)
        yield* Fiber.join(other)
        expect((yield* Fiber.join(starting)).outcome).toBe("Started")
      }).pipe(Effect.provide(database({ prefix: name }))),
    )
  },
  40000,
)

/** Start a machine on a runner with a pool of this size. */
const pooled = (maxConnections: number) => {
  const name = "slow_pool_" + maxConnections
  const storage = StatechartStorage.layerWith({ prefix: name }).pipe(
    Layer.provideMerge(PgClient.layer({ ...pgConfig(), maxConnections })),
  )
  return Effect.runPromise(
    start.pipe(
      Effect.provide(runner(name, "first", storage)),
      Effect.timeout("15 seconds"),
      Effect.sandbox,
      Effect.match({ onFailure: Cause.pretty, onSuccess: ({ outcome }) => outcome }),
    ),
  )
}
it.runIf(postgres)(
  "refuses a pool that has no connection left for work",
  async () => {
    expect(await pooled(2)).toContain("SqlRunnerStorageNeedsThreeConnections")
  },
  20000,
)
it.runIf(postgres)(
  "starts with a pool of three connections",
  async () => {
    expect(await pooled(3)).toBe("Started")
  },
  20000,
)

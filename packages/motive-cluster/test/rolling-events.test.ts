import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { RunnerAddress, ShardId, Sharding } from "effect/cluster"
import { Migration, Rules, State, Statechart } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  StatechartMigration as SM,
  StatechartStorage,
  type Target,
  driver as storageDriver,
} from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Visit = Schema.TaggedStruct("Visit", { n: Schema.Int })
const visits = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const names = Array.from({ length: 8 }, (_, i) => "truck-" + i)
class OldTruck extends State.Atomic<OldTruck>()("Truck", { visits }) {
  static rules = Rules.of<typeof OldTruck>()(this, ({ on }) => [
    on(Visit).update(OldTruck, ({ state, event }) => ({ visits: [...state.visits, event.n] })),
  ])
}
const oldTruck = Statechart.make(OldTruck, { accepts: [Visit] })
const OldTrucks = oldTruck.each("Trucks")
class OldFleet extends State.Atomic<OldFleet>()("Fleet", { visits }) {
  static rules = Rules.of<typeof OldFleet>()(this, ({ on, spawn }) => [
    spawn(OldTrucks, () => names),
    on(Visit).update(OldFleet, ({ state, event }) => ({ visits: [...state.visits, event.n] })),
  ])
}
const oldFleet = Statechart.make(OldFleet, { accepts: [Visit] })
const release = Schema.Literal("two").pipe(Schema.withConstructorDefault(Effect.succeed("two" as const)))
class NewTruck extends State.Atomic<NewTruck>()("Truck", { visits, release }) {
  static rules = Rules.of<typeof NewTruck>()(this, ({ on }) => [
    on(Visit).update(NewTruck, ({ state, event }) => ({ visits: [...state.visits, event.n] })),
  ])
}
const newTruck = Statechart.make(NewTruck, { accepts: [Visit] })
const NewTrucks = newTruck.each("Trucks")
class NewFleet extends State.Atomic<NewFleet>()("Fleet", { visits, release }) {
  static rules = Rules.of<typeof NewFleet>()(this, ({ on, spawn }) => [
    spawn(NewTrucks, () => names),
    on(Visit).update(NewFleet, ({ state, event }) => ({ visits: [...state.visits, event.n] })),
  ])
}
const newFleet = Statechart.make(NewFleet, { accepts: [Visit] })
const root = { chartName: oldFleet.name, instanceId: "one" }
const upgradeTruck = Migration.make({
  from: oldTruck,
  to: newTruck,
  migrationId: "truck-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newTruck.restore({
      _tag: "Running",
      configuration: [new NewTruck({ visits: Option.getOrThrow(s.snapshot.at(OldTruck)).visits })],
    }),
})
const upgradeFleet = (pause: Effect.Effect<void>) =>
  Migration.make({
    from: oldFleet,
    to: newFleet,
    migrationId: "fleet-two",
    rejection: Schema.Never,
    migrate: (s) =>
      Effect.andThen(
        pause,
        newFleet.restore({
          _tag: "Running",
          configuration: [new NewFleet({ visits: Option.getOrThrow(s.snapshot.at(OldFleet)).visits })],
          dispositions: names.map((name) =>
            Migration.retain(Option.getOrThrow(s.child(OldTrucks, name)), NewTrucks),
          ),
        }),
      ),
  })

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("30 seconds"),
  )

// Servers share a PostgreSQL database. SQLite is for one at a time.
it.runIf(postgres)(
  "loses, repeats and reorders no accepted event while a release is rolled out",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const logs: string[] = []
        const old: Registration[] = [
          yield* oldTruck.registration(undefined, version(one)),
          yield* oldFleet.registration(undefined, version(one)),
        ]
        const current: Registration[] = [
          yield* newTruck.registration(undefined, version(two, one)),
          yield* newFleet.registration(undefined, version(two, one)),
        ]
        /** One server of the application. Closing its scope stops it. */
        const server = (port: number, charts: readonly Registration[]) =>
          Effect.gen(function* () {
            const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
            const context = yield* layerSingle({
              clusterPrefix: "rolling_c",
              runnerStorage: "sql",
              migrationSources: old,
              recoveryIntervalMillis: 250,
              shardingConfig: {
                runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                refreshAssignmentsInterval: "100 millis",
                entityTerminationTimeout: Duration.millis(500),
              },
            }).pipe(
              Layer.provideMerge(database({ prefix: "rolling" })),
              Layer.provideMerge(
                Logger.layer([
                  Logger.make(({ cause, logLevel, message }) => {
                    if (logLevel === "Warn" || logLevel === "Error")
                      logs.push(message + " " + Cause.pretty(cause))
                  }),
                ]),
              ),
              Layer.buildWithScope(scope),
            )
            const engine = Context.get(context, Engine.StatechartEngine)
            for (const chart of charts) yield* engine.register(chart)
            const sharding = Context.get(context, Sharding.Sharding)
            return {
              context,
              engine,
              stop: Scope.close(scope, Exit.void),
              holds: sharding.hasShardId.bind(sharding),
            }
          })

        const before = yield* server(34441, old)
        const { db } = storageDriver(Context.get(before.context, StatechartStorage).db)
        yield* before.engine.start(root.chartName, root.instanceId)
        const trucks = yield* until(
          db.sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
              WHERE chart_name=${oldTruck.name} AND seq>0`,
          (rows) => rows.length === names.length,
        )
        const fleet: Target[] = [
          root,
          ...trucks.map((row) => ({ chartName: oldTruck.name, instanceId: row.instance_id })),
        ]

        // Give each machine an ordered stream of visits. A round ends as
        // soon as every visit is stored, without waiting for its step.
        const accepted = fleet.map((): number[] => [])
        const visit = (server: typeof before) =>
          Effect.forEach(
            fleet,
            (who, i) =>
              Effect.gen(function* () {
                const events = accepted[i]!
                const n = events.length + 1
                yield* server.engine.send(who.chartName, who.instanceId, Visit.make({ n }), {
                  discard: true,
                })
                events.push(n)
              }),
            { concurrency: "unbounded", discard: true },
          )
        const shards = Array.from({ length: 16 }, (_, i) => ShardId.make("default", i + 1))
        yield* until(
          Effect.sync(() => shards.every(before.holds)),
          Boolean,
        )
        yield* visit(before)

        const after = yield* server(34442, current)
        const store = storageDriver(Context.get(after.context, StatechartStorage).db)
        const { sql } = store.db
        const held = sql<{
          instance_id: string
        }>`SELECT instance_id FROM ${store.db.table("duties")} WHERE source='Held'`
        yield* until(
          Effect.sync(
            () =>
              shards.some(before.holds) &&
              shards.some(after.holds) &&
              shards.every((shard) => before.holds(shard) !== after.holds(shard)),
          ),
          Boolean,
        )
        yield* visit(after)
        yield* visit(before)

        // Pause in the callback, with the tree fenced. Make both releases
        // accept more work and see the fleet's visits actually held for replay.
        const preparing = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const migration = yield* SM.migrateTree({
          declaration: upgradeFleet(
            Effect.andThen(Deferred.succeed(preparing, undefined), Deferred.await(resume)),
          ),
          rootId: root.instanceId,
          child: () => Option.some(SM.child(upgradeTruck)),
        }).pipe(Effect.provide(after.context), Effect.forkChild)
        yield* Effect.gen(function* () {
          yield* Deferred.await(preparing).pipe(Effect.timeout("20 seconds"))
          const atRoot = Effect.map(
            held,
            (rows) => rows.filter((row) => row.instance_id === root.instanceId).length,
          )
          const waiting = yield* atRoot
          yield* visit(before)
          yield* visit(after)
          yield* until(atRoot, (count) => count >= waiting + 2)
        }).pipe(Effect.ensuring(Deferred.succeed(resume, undefined)))
        const result = yield* Fiber.join(migration)
        expect(result.committed).toHaveLength(fleet.length)
        yield* visit(before)
        yield* visit(after)
        yield* before.stop
        yield* until(
          Effect.sync(() => shards.every(after.holds)),
          Boolean,
        )
        yield* visit(after)
        yield* until(
          sql`SELECT 1 FROM ${sql("rolling_c_messages")} WHERE processed=false AND tag='Apply'`,
          (rows) => !rows.length,
        )
        yield* until(held, (rows) => !rows.length)
        const applied = yield* Effect.forEach(fleet, (who) =>
          Effect.map(after.engine.snapshot(who.chartName, who.instanceId), (frame) =>
            who === root
              ? Option.getOrThrow(frame.at(NewFleet)).visits
              : Option.getOrThrow(frame.at(NewTruck)).visits,
          ),
        )
        expect(applied).toEqual(accepted)
        expect(logs.filter((line) => line.includes("Dropped an accepted command"))).toEqual([])
      }).pipe(Effect.scoped),
    ),
  90000,
)

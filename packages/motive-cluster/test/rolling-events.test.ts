import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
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
import { RunnerAddress } from "effect/cluster"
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
const upgradeFleet = Migration.make({
  from: oldFleet,
  to: newFleet,
  migrationId: "fleet-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newFleet.restore({
      _tag: "Running",
      configuration: [new NewFleet({ visits: Option.getOrThrow(s.snapshot.at(OldFleet)).visits })],
      dispositions: names.map((name) =>
        Migration.retain(Option.getOrThrow(s.child(OldTrucks, name)), NewTrucks),
      ),
    }),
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
            const scope = yield* Scope.make()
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
            return { context, engine, stop: Scope.close(scope, Exit.void) }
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

        // One sender for each machine. It goes on once its event is stored, and
        // takes turns with the servers that are up.
        let servers = [before]
        let sending = true
        let pause = Duration.millis(40)
        const accepted = fleet.map((): number[] => [])
        const traffic = yield* Effect.forkChild(
          Effect.forEach(
            fleet,
            (who, i) =>
              Effect.gen(function* () {
                for (let n = 1; sending; n++) {
                  const { engine } = servers[n % servers.length]!
                  yield* engine.send(who.chartName, who.instanceId, Visit.make({ n }), { discard: true })
                  accepted[i]!.push(n)
                  yield* Effect.sleep(who === root ? "40 millis" : pause)
                }
              }),
            { concurrency: "unbounded", discard: true },
          ),
        )
        yield* Effect.sleep("500 millis")

        // The new server takes over some machines before anybody migrates them,
        // and the old one keeps some that have been migrated.
        const after = yield* server(34442, current)
        servers = [before, after]
        let most = 0
        const store = storageDriver(Context.get(after.context, StatechartStorage).db)
        const { sql } = store.db
        const held = sql`SELECT id FROM ${store.db.table("duties")} WHERE source='Held'`
        const watch = yield* Effect.forkChild(
          Effect.forever(
            Effect.gen(function* () {
              most = Math.max(most, (yield* held).length)
              yield* Effect.sleep("50 millis")
            }),
          ),
        )
        yield* Effect.sleep("1 second")
        yield* SM.migrateTree({
          declaration: upgradeFleet,
          rootId: root.instanceId,
          child: () => Option.some(SM.child(upgradeTruck)),
        }).pipe(Effect.provide(after.context))
        yield* Effect.sleep("500 millis")
        yield* Fiber.interrupt(watch)
        servers = [after]
        yield* Effect.sleep("300 millis")
        yield* before.stop
        // The machines catch up while their events keep arriving. The trucks get
        // fewer events from here on. On PostgreSQL, the steps of eight busy trucks
        // can keep their parent waiting for as long as they overlap.
        pause = Duration.millis(400)
        yield* until(held, (rows) => !rows.length)
        yield* Effect.sleep("500 millis")
        sending = false
        yield* Fiber.join(traffic)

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
        // Otherwise this test has not met a migration or another release.
        expect(most).toBeGreaterThan(0)
        yield* after.stop
      }),
    ),
  90000,
)

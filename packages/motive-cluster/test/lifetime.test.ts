import { expect, it } from "@effect/vitest"
import { Context, Deferred, Duration, Effect, Exit, Layer, Logger, Option, Schedule, Scope } from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Engine } from "@radiantops/motive/driver"
import {
  StatechartMigration,
  StatechartStorage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { chosen, expected, title } from "../../motive/test/chosen-registration.js"
import {
  accepted,
  book,
  desk,
  Flip,
  lifetimes,
  lives,
  logs,
  moveDesk,
  Put,
  queuedLog,
  setup,
  tells,
} from "../../motive/test/lifetime.js"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const engine = (prefix: string, recoveryIntervalMillis = 200) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis }).pipe(
    Layer.provideMerge(database({ prefix })),
  )

for (const [i, life] of [...lifetimes, ...accepted].entries())
  it.live(life.title, () => lives(life).pipe(Effect.provide(engine("lifetime_" + i))), 20000)

it.live("a machine that no registration could read goes on as soon as one can", () => {
  const warned: string[] = []
  const logger = Logger.make(({ message }) => void warned.push(String(message)))
  return Effect.gen(function* () {
    const kit = yield* setup
    yield* kit.register({}, one)
    // The timer must not ring before this registration has closed.
    const newer = yield* kit.register({ bell: Effect.succeed(3000) }, two)
    yield* kit.start
    yield* kit.until(kit.log, "w")
    yield* kit.send(Flip.make({}))
    yield* newer.close
    // The timer rings, but the older registration cannot read the machine. The
    // machine says so when it looks for work, so ask it to, instead of the
    // recovery scan. It must have looked before the next registration comes.
    yield* Effect.sleep("3200 millis")
    yield* (yield* Mailbox).wake({ chartName: desk.name, instanceId: "one" })
    const { db } = yield* driverStorage
    yield* db.sql`SELECT 1 FROM ${db.sql(db.clusterPrefix + "_messages")} WHERE processed=false`.pipe(
      Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("20 millis") }),
      Effect.timeout("15 seconds"),
    )
    expect(warned.join()).toContain("Machine cannot run some of its pending work")
    // The recovery scan would now leave the machine alone for a minute.
    yield* kit.register({}, two)
    yield* kit.until(kit.log, "wb")
  }).pipe(Effect.provide(Layer.merge(engine("lifetime_at_once", 60_000), Logger.layer([logger]))))
})

for (const [i, life] of [...logs, queuedLog].entries())
  it.live(life.title, () => tells(life, engine("lifetime_log_" + i)), 20000)

for (const ended of [true, false])
  it.live(
    `work of an older release that ${ended ? "has ended" : "still runs"} is not lost in a migration`,
    () =>
      Effect.gen(function* () {
        const calls: string[] = []
        const [entered, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const handlers = (name: string, work: Effect.Effect<void>) => ({
          activities: {
            Work: () =>
              Effect.andThen(
                Effect.sync(() => calls.push(name)),
                work,
              ),
          },
          retries: { Again: () => Effect.succeed({ times: 0 }) },
          timers: { Bell: () => Effect.succeed(1000) },
          emits: { Rang: () => Effect.void },
        })
        const wait = Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate))
        const original = yield* desk.registration(handlers("old", wait), version(one))
        const prefix = ended ? "lifetime_ended" : "lifetime_runs"
        const runner = layerSingle({
          clusterPrefix: prefix + "_c",
          recoveryIntervalMillis: 50,
          migrationSources: [original],
        }).pipe(Layer.provideMerge(database({ prefix })))
        yield* Effect.gen(function* () {
          const kit = yield* setup
          yield* kit.engine.register(original)
          yield* kit.start
          yield* Deferred.await(entered)
          yield* desk.register(handlers("new", Effect.void), version(two))
          if (ended) {
            yield* Deferred.succeed(gate, undefined)
            // The work goes back to its queue once it has ended.
            const { duties } = yield* driverStorage
            yield* duties.list({ chartName: desk.name, instanceId: "one" }).pipe(
              Effect.repeat({
                until: (owed) => owed.every(({ status }) => status === "pending"),
                schedule: Schedule.spaced("20 millis"),
              }),
              Effect.timeout("15 seconds"),
            )
          }
          yield* StatechartMigration.migrate({ declaration: moveDesk, instanceId: "one" }).pipe(
            Effect.retry({
              while: (error) => error._tag === "MigrationSourceChanged",
              schedule: Schedule.spaced("50 millis"),
              times: 20,
            }),
          )
          // The migration keeps an Activity that still runs, with its handlers.
          yield* Deferred.succeed(gate, undefined)
          yield* kit.until(kit.log, "w")
          expect(calls).toEqual(ended ? ["old", "new"] : ["old"])
          expect(yield* kit.parked).toBe(0)
        }).pipe(Effect.provide(runner))
      }),
    20000,
  )

it.runIf(postgres)(
  "sends from another server wait in order while the server that holds the machine closes",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const server = (port: number) =>
          Effect.gen(function* () {
            const [scope, registered] = [yield* Scope.make(), yield* Scope.make()]
            yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
            const context = yield* layerSingle({
              clusterPrefix: "lifetime_two_c",
              runnerStorage: "sql",
              recoveryIntervalMillis: 200,
              shardingConfig: {
                runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                refreshAssignmentsInterval: "100 millis",
                entityTerminationTimeout: Duration.millis(700),
              },
            }).pipe(Layer.provideMerge(database({ prefix: "lifetime_two" })), Layer.buildWithScope(scope))
            const engine = Context.get(context, Engine.StatechartEngine)
            yield* engine.register(yield* Scope.provide(book.registration(), registered))
            const sharding = Context.get(context, Sharding.Sharding)
            return {
              engine,
              store: storageDriver(Context.get(context, StatechartStorage).db),
              owns: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
              close: Scope.close(registered, Exit.void),
              stop: Scope.close(scope, Exit.void),
            }
          })
        const poll = { schedule: Schedule.spaced("100 millis"), times: 150 }
        const [a, b] = [yield* server(35481), yield* server(35482)]
        const ids = Array.from({ length: 25 }, (_, i) => "row-" + i)
        const id = yield* Effect.sync(() =>
          ids.some((id) => b.owns(id)) ? ids.find((id) => a.owns(id) && !b.owns(id)) : undefined,
        ).pipe(
          Effect.repeat({ ...poll, until: (id) => id !== undefined }),
          Effect.map((id) => id ?? "none"),
        )
        expect(id).not.toBe("none")
        yield* a.engine.start(book.name, id)
        yield* a.close
        const send = (text: string) => b.engine.send(book.name, id, Put.make({ text }), { discard: true })
        yield* Effect.forEach(["1", "2", "3"], send)
        expect(yield* Effect.exit(b.engine.send(book.name, id, Put.make({ text: "X" })))).toEqual(
          Exit.fail(expect.objectContaining({ _tag: "RuntimeStopped" })),
        )
        yield* a.stop
        yield* send("4")
        const log = yield* b.engine
          .snapshot(book.name, id)
          .pipe(Effect.repeat({ ...poll, until: ({ seq }) => seq >= 5 }))
        expect(log.states[0]).toMatchObject({ log: "1234" })
      }).pipe(Effect.scoped),
    ),
  40000,
)

it.live(
  title,
  () =>
    Effect.map(chosen, (seen) => expect(seen).toEqual(expected)).pipe(
      Effect.provide(engine("lifetime_chosen")),
    ),
  20000,
)

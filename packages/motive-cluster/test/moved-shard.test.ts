import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import {
  Context,
  Deferred,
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
import {
  EntityId,
  MessageStorage,
  RunnerAddress,
  RunnerHealth,
  Runners,
  RunnerStorage,
  ShardId,
  Sharding,
  ShardingConfig,
  SqlRunnerStorage,
} from "effect/cluster"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  StatechartStorage,
  type Storage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, layerWith, TimelySqlMessageStorage } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Add = Schema.TaggedStruct("Add", { n: Schema.Int })
const Greet = Activity.make("Greet", { success: Schema.Void })
class Tally extends State.Atomic<Tally>()("Tally", {
  seen: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = Rules.of<typeof Tally>()(this, ({ invoke, on }) => [
    invoke(Greet),
    on(Greet.Done),
    on(Add).update(Tally, ({ state, event }) => ({ seen: [...state.seen, event.n] })),
  ])
}
const tally = Statechart.make(Tally, { accepts: [Add] })

const Finish = Schema.TaggedStruct("Finish", {})
class Errand extends State.Compound<Errand>()("Errand") {
  static states = States.make(() => [Out, Back])
}
class Out extends State.Atomic<Out>()("Out") {
  static rules = Rules.of<typeof Errand>()(this, ({ on }) => [on(Finish, Back)])
}
class Back extends State.Done<Back>()("Back") {}
const errand = Statechart.make(Errand, { accepts: [Finish] })
class Boss extends State.Atomic<Boss>()("Boss", {
  events: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  results: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Boss>()(this, ({ on, spawn }) => [
    spawn(errand),
    on(errand.Done).update(Boss, ({ state }) => ({ results: state.results + 1 })),
    on(Add).update(Boss, ({ state }) => ({ events: state.events + 1 })),
  ])
}
const boss = Statechart.make(Boss, { accepts: [Add] })

const at = (port: number) => Option.some(RunnerAddress.make("localhost", port))
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("20 seconds"),
  )

/** A host of its own can wrap `Sharding`. The engine then cannot tell what kind of
 * Cluster it is, and has only its options. */
const wrapped = Layer.effect(
  Sharding.Sharding,
  Effect.map(Sharding.Sharding, (sharding) => Sharding.Sharding.of({ ...sharding })),
)
/** One server of an application. It stops with the test at the latest. */
const server = (prefix: string, port: number, file?: string, wraps = false) =>
  Effect.gen(function* () {
    /** The machines that this server has opened, and those whose Activity it has started. */
    const opened: string[] = []
    const greeted: string[] = []
    const errors: string[] = []
    const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
    const options = {
      clusterPrefix: prefix + "_c",
      runnerStorage: "sql",
      recoveryIntervalMillis: 250,
      shardingConfig: {
        runnerAddress: at(port),
        refreshAssignmentsInterval: "100 millis",
        entityTerminationTimeout: "500 millis",
      },
    } as const
    const cluster = TimelySqlMessageStorage.layerWith(options)
    const context = yield* layerWith(options).pipe(
      Layer.provideMerge(wraps ? Layer.provideMerge(wrapped, cluster) : cluster),
      Layer.provideMerge(database({ prefix }, file)),
      Layer.provideMerge(
        Logger.layer([
          Logger.make(({ logLevel, message }) => {
            if (logLevel === "Error") errors.push(String(message))
          }),
        ]),
      ),
      Layer.buildWithScope(scope),
    )
    const engine = Context.get(context, Engine.StatechartEngine)
    yield* engine.register(
      yield* tally.registration(
        Effect.gen(function* () {
          const { instanceId } = yield* Statechart.CurrentInstance
          opened.push(instanceId)
          return {
            activities: {
              Greet: () =>
                Effect.andThen(
                  Effect.sync(() => greeted.push(instanceId)),
                  Effect.never,
                ),
            },
          }
        }),
      ),
    )
    yield* engine.register(yield* errand.registration())
    yield* engine.register(yield* boss.registration())
    const store = storageDriver(Context.get(context, StatechartStorage).db)
    const sharding = Context.get(context, Sharding.Sharding)
    const shard = (id: string) => sharding.getShardId(EntityId.make(id), "default")
    return {
      engine,
      address: "localhost:" + port,
      store,
      messages: Context.get(context, MessageStorage.MessageStorage),
      mailbox: Context.get(context, Mailbox),
      sharding,
      shard,
      opened,
      greeted,
      errors,
      holds: (id: string) => sharding.hasShardId(shard(id)),
      start: (id: string) => engine.start(tally.name, id),
      /** Wait until the machine has handled it. */
      add: (id: string, n: number) => engine.send(tally.name, id, Add.make({ n })),
      leave: (id: string, n: number) => engine.send(tally.name, id, Add.make({ n }), { discard: true }),
      seen: (id: string) =>
        Effect.map(engine.snapshot(tally.name, id), (frame) => Option.getOrThrow(frame.at(Tally)).seen),
      head: (id: string) => store.head({ chartName: tally.name, instanceId: id }),
      stop: Scope.close(scope, Exit.void),
    }
  })
type Server = Effect.Success<ReturnType<typeof server>>

/** Its Activity has started on this server, once. */
const greets = (server: Server, id: string) =>
  Effect.gen(function* () {
    const calls = Effect.sync(() => server.greeted.filter((it) => it === id))
    yield* until(calls, ({ length }) => length > 0)
    expect(yield* calls).toHaveLength(1)
  })
/** Hold back the first opening of this machine. */
const pauseOpening = (store: Storage, id: string) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const reserve = store.reserve.bind(store)
    let first = true
    store.reserve = (who, ...rest) => {
      if (who.instanceId !== id || !first) return reserve(who, ...rest)
      first = false
      return Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(go)),
        Effect.andThen(reserve(who, ...rest)),
      )
    }
    return { reached: Deferred.await(reached), go: Deferred.succeed(go, undefined) }
  })
/** The shard of this machine is away exactly while it opens for the first time. */
const missOpening = ({ sharding, store, shard }: Server, id: string) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>()
    const has = sharding.hasShardId.bind(sharding)
    const reserve = store.reserve.bind(store)
    const lost = ShardId.toString(shard(id))
    let first = true
    let away = false
    Object.assign(sharding, {
      hasShardId: (shard: Parameters<typeof has>[0]) =>
        !(away && ShardId.toString(shard) === lost) && has(shard),
    })
    store.reserve = (who, ...rest) => {
      if (who.instanceId !== id || !first) return reserve(who, ...rest)
      first = false
      away = true
      return Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(reserve(who, ...rest)),
        Effect.ensuring(Effect.sync(() => (away = false))),
      )
    }
    return { reached: Deferred.await(reached), go: Effect.void }
  })
const ids = Array.from({ length: 48 }, (_, i) => "m-" + i)
/** Both servers must agree with the leases PostgreSQL actually granted. */
const settled = (one: Server, two: Server, moving?: string) => {
  const { sql, prefix } = one.store.db
  return until(
    sql<{ shard_id: string; address: string }>`SELECT shard_id,address FROM ${sql(prefix + "_c_locks")}`,
    (rows) => {
      const owners = new Map(rows.map(({ shard_id, address }) => [shard_id, address]))
      // Exercise five other machines on each server beside the one that moves.
      return (
        (!moving || two.holds(moving)) &&
        ids.filter(one.holds).length >= 5 &&
        ids.filter(two.holds).length >= 6 &&
        ids.every(
          (id) =>
            one.holds(id) !== two.holds(id) &&
            owners.get(ShardId.toString(one.shard(id))) === (one.holds(id) ? one.address : two.address),
        )
      )
    },
  )
}

it.live(
  "a server goes on when another one has taken the shard of a machine that it opens",
  () =>
    Effect.gen(function* () {
      const prefix = "moved_lock"
      const here = yield* server(prefix, 34471)
      const { sql } = here.store.db
      const locks = sql(prefix + "_c_locks")
      const [x, ...rest] = ids
      const shard = ShardId.toString(here.shard(x!))
      const others = rest.filter((id) => ShardId.toString(here.shard(id)) !== shard).slice(0, 5)
      const opening = yield* pauseOpening(here.store, x!)
      const started = yield* Effect.forkScoped(here.start(x!))
      yield* opening.reached
      yield* here.leave(x!, 1)
      // Its lease has run out. Only the database knows that yet.
      yield* sql`UPDATE ${locks} SET address='elsewhere:1' WHERE shard_id=${shard}`
      expect(here.holds(x!)).toBe(true)
      yield* opening.go
      for (const id of others) yield* here.start(id).pipe(Effect.timeout("5 seconds"))
      yield* until(
        Effect.sync(() => here.holds(x!)),
        (holds) => !holds,
      )
      yield* here.leave(x!, 2)
      // The machine belongs to the other server, so this one has left no trace of it.
      expect(yield* here.head(x!)).toBeUndefined()
      expect(here.opened.toSorted()).toEqual(others.toSorted())
      expect(here.errors).toEqual([])
      // The shard comes back.
      yield* sql`DELETE FROM ${locks} WHERE shard_id=${shard}`
      expect((yield* Fiber.join(started)).outcome).toBe("Started")
      yield* here.add(x!, 3)
      expect(yield* here.seen(x!)).toEqual([1, 2, 3])
      expect((yield* here.head(x!))!.epoch).toBe(1)
      yield* greets(here, x!)
      expect(here.errors).toEqual([])
    }).pipe(Effect.scoped),
  40000,
)

it.live(
  "a request to stop work waits while the shard of its machine is away",
  () =>
    Effect.gen(function* () {
      const prefix = "moved_pause"
      const here = yield* server(prefix, 34478)
      const { sql } = here.store.db
      const shard = ShardId.toString(here.shard("x"))
      yield* until(
        Effect.sync(() => here.holds("x")),
        (holds) => holds,
      )
      yield* sql`UPDATE ${sql(prefix + "_c_locks")} SET address='elsewhere:1' WHERE shard_id=${shard}`
      const target = { chartName: tally.name, instanceId: "x" }
      const asked = yield* Effect.forkScoped(Effect.flip(here.mailbox.quiesce(target, "epoch", 1, [])))
      yield* until(
        Effect.sync(() => here.holds("x")),
        (holds) => !holds,
      )
      const other = ids.find((id) => ShardId.toString(here.shard(id)) !== shard)!
      yield* here.start(other).pipe(Effect.timeout("5 seconds"))
      expect(here.opened).toEqual([other])
      expect(asked.pollUnsafe()).toBeUndefined()
      // The shard comes back, and the machine itself answers. No migration has this epoch.
      yield* sql`DELETE FROM ${sql(prefix + "_c_locks")} WHERE shard_id=${shard}`
      expect(yield* Fiber.join(asked).pipe(Effect.timeout("10 seconds"))).toMatchObject({
        operation: "StaleMigrationEpoch",
      })
      expect(here.errors).toEqual([])
    }).pipe(Effect.scoped),
  20000,
)

it.live(
  "a machine opens after all if its shard comes back at once",
  () =>
    Effect.gen(function* () {
      const here = yield* server("moved_back", 34472)
      const opening = yield* missOpening(here, "x")
      const started = yield* Effect.forkScoped(here.start("x"))
      yield* opening.reached
      yield* here.leave("x", 1)
      yield* here.leave("x", 2)
      expect((yield* Fiber.join(started)).outcome).toBe("Started")
      yield* here.add("x", 3)
      expect(yield* here.seen("x")).toEqual([1, 2, 3])
      expect(here.opened).toEqual(["x"])
      yield* greets(here, "x")
    }).pipe(Effect.scoped),
  20000,
)

for (const [message, prefix] of [
  ["a start", "mark"],
  ["a request to stop work", "mark_stop"],
] as const)
  it.live(
    message + " stays saved if the shard starts to leave while the empty machine ends it",
    () =>
      Effect.gen(function* () {
        const here = yield* server(prefix, 34710)
        const { sharding, store } = here
        const lost = ShardId.toString(here.shard("x"))
        const has = sharding.hasShardId.bind(sharding)
        const reserve = store.reserve.bind(store)
        yield* until(
          Effect.sync(() => here.holds("x")),
          (holds) => holds,
        )
        // Away while it opens, here when Effect looks after the opening, then on its way out.
        // The lock still names this server meanwhile.
        let step: "before" | "opening" | "opened" | "leaving" = "before"
        Object.assign(sharding, {
          hasShardId: (shard: Parameters<typeof has>[0]) => {
            if (ShardId.toString(shard) !== lost) return has(shard)
            if (step !== "opened") return step === "before" && has(shard)
            step = "leaving"
            return has(shard)
          },
        })
        store.reserve = (who, ...rest) =>
          who.instanceId !== "x" || step !== "before"
            ? reserve(who, ...rest)
            : Effect.suspend(() => {
                step = "opening"
                return Effect.ensuring(
                  reserve(who, ...rest),
                  Effect.sync(() => (step = "opened")),
                )
              })
        // Effect is done with the request once it takes its reply handler away.
        const done = yield* Deferred.make<void>()
        const unregister = here.messages.unregisterReplyHandler
        Object.assign(here.messages, {
          unregisterReplyHandler: (...args: Parameters<typeof unregister>) =>
            Effect.tap(unregister(...args), () => Deferred.succeed(done, undefined)),
        })
        const sent = yield* Effect.forkScoped(
          prefix === "mark"
            ? Effect.asVoid(here.start("x"))
            : Effect.asVoid(
                here.mailbox.quiesce({ chartName: tally.name, instanceId: "x" }, "epoch", 1, []),
              ),
        )
        yield* Effect.raceFirst(Deferred.await(done), Fiber.await(sent)).pipe(Effect.timeout("10 seconds"))
        expect(step).toBe("leaving")
        const { sql } = store.db
        const rows = yield* sql<{
          processed: unknown
        }>`SELECT processed FROM ${sql(prefix + "_c_messages")} WHERE entity_id='x'`
        expect(rows.map((row) => Boolean(Number(row.processed)))).toEqual([false])
        expect(sent.pollUnsafe()).toBeUndefined()
      }).pipe(Effect.scoped),
    20000,
  )

for (const [port, [missing, repeated]] of Object.entries({
  "its address": { clusterPrefix: "moved_host0_c" },
  "its table prefix": { shardingConfig: { runnerAddress: at(34482) } },
}).entries())
  it.live(
    "a host with its own Sharding does not have to repeat " + missing,
    () =>
      Effect.gen(function* () {
        const prefix = "moved_host" + port
        const warnings: string[] = []
        const context = yield* layerWith({ runnerStorage: "sql", ...repeated }).pipe(
          Layer.provideMerge(
            TimelySqlMessageStorage.layerWith({
              clusterPrefix: prefix + "_c",
              runnerStorage: "sql",
              shardingConfig: { runnerAddress: at(34481 + port) },
            }),
          ),
          Layer.provideMerge(database({ prefix })),
          Layer.provideMerge(
            Logger.layer([
              Logger.make(({ logLevel, message }) => {
                if (logLevel === "Warn") warnings.push(String(message))
              }),
            ]),
          ),
          Layer.build,
        )
        const engine = Context.get(context, Engine.StatechartEngine)
        yield* engine.register(yield* errand.registration())
        expect((yield* engine.start(errand.name, "x")).outcome).toBe("Started")
        // It looks for due timers in the same tables.
        expect(warnings.filter((text) => text.startsWith("Deadline rediscovery failed"))).toEqual([])
      }).pipe(Effect.scoped),
    20000,
  )

it.live(
  "a host with its own Sharding decides whether there are leases",
  () =>
    Effect.gen(function* () {
      const options = { clusterPrefix: "moved_host2_c" }
      const context = yield* layerWith({ ...options, runnerStorage: "sql" }).pipe(
        Layer.provideMerge(TimelySqlMessageStorage.layerWith(options)),
        Layer.provideMerge(database({ prefix: "moved_host2" })),
        Layer.build,
      )
      const engine = Context.get(context, Engine.StatechartEngine)
      yield* engine.register(yield* errand.registration())
      expect((yield* engine.start(errand.name, "x")).outcome).toBe("Started")
    }).pipe(Effect.scoped),
  20000,
)

/** The requests of machine "x" that have an answer, and its last step. */
const answers = ({ db }: Storage) =>
  Effect.gen(function* () {
    const rows = yield* db.sql`SELECT 1 FROM ${db.sql(db.prefix + "_c_messages")}
      WHERE entity_id='x' AND tag='Apply' AND processed=true`
    const head = yield* db.sql<{ seq: unknown }>`SELECT seq FROM ${db.table("heads")} WHERE instance_id='x'`
    return { answered: rows.length, seq: Number(head[0]?.seq) }
  })
/** A server with leases ran before, and has left an empty lock table. */
const beforeWithLeases = (clusterPrefix: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const context = yield* Layer.build(layerSingle({ clusterPrefix, runnerStorage: "sql" }))
      const engine = Context.get(context, Engine.StatechartEngine)
      yield* engine.register(yield* errand.registration())
      yield* engine.start(errand.name, "x")
    }),
  )

it.live(
  "an event is handled if the host has made a second storage after a server with leases",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const clusterPrefix = store.db.prefix + "_c"
      yield* beforeWithLeases(clusterPrefix)
      const cluster = TimelySqlMessageStorage.layerWith({ clusterPrefix }).pipe(
        Layer.provide(StatechartStorage.layerWith({ prefix: store.db.prefix })),
      )
      const context = yield* layerWith().pipe(Layer.provideMerge(cluster), Layer.build)
      const engine = Context.get(context, Engine.StatechartEngine)
      yield* engine.register(yield* errand.registration())
      yield* engine.send(errand.name, "x", Finish.make({}), { discard: true })
      yield* until(answers(store), ({ answered }) => answered === 2)
      expect(yield* answers(store)).toEqual({ answered: 2, seq: 2 })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "moved_split" }))),
  20000,
)

it.live(
  "an event waits if a host wraps Sharding and only the engine expects leases",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const clusterPrefix = store.db.prefix + "_c"
      yield* beforeWithLeases(clusterPrefix)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* layerWith({ clusterPrefix, runnerStorage: "sql" }).pipe(
            Layer.provideMerge(
              Layer.provideMerge(wrapped, TimelySqlMessageStorage.layerWith({ clusterPrefix })),
            ),
            Layer.build,
          )
          const engine = Context.get(context, Engine.StatechartEngine)
          let openings = 0
          const reserve = store.reserve.bind(store)
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              store.reserve = (who, ...rest) => {
                if (who.instanceId === "x") openings++
                return reserve(who, ...rest)
              }
            }),
            () => Effect.sync(() => (store.reserve = reserve)),
          )
          yield* engine.register(yield* errand.registration())
          yield* engine.send(errand.name, "x", Finish.make({}), { discard: true })
          yield* until(answers(store), ({ answered }) => answered === 2 || openings > 1)
          expect(yield* answers(store)).toEqual({ answered: 1, seq: 1 })
        }),
      )
      // A server whose options fit finds the event.
      const engine = Context.get(
        yield* Layer.build(layerSingle({ clusterPrefix })),
        Engine.StatechartEngine,
      )
      yield* engine.register(yield* errand.registration())
      yield* until(answers(store), ({ answered }) => answered === 2)
      expect(yield* answers(store)).toEqual({ answered: 2, seq: 2 })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "moved_wrap" }))),
  30000,
)

/** `Sharding` that a host builds itself, on a message service of Motive. */
const ownSharding = (
  clusterPrefix: string,
  port: number,
  runnerStorage: "memory" | "sql",
  motive: "memory" | "sql",
) =>
  Layer.fresh(
    Sharding.layer.pipe(
      Layer.provideMerge(Runners.layerNoop),
      Layer.provide([
        runnerStorage === "sql"
          ? // @effect-diagnostics-next-line unstableApiUsage:off
            SqlRunnerStorage.layerWith({ prefix: clusterPrefix })
          : RunnerStorage.layerMemory,
        RunnerHealth.layerNoop,
      ]),
    ),
  ).pipe(
    Layer.provide(
      ShardingConfig.layer({ shardsPerGroup: 16, runnerAddress: at(port), shardLockDisableAdvisory: true }),
    ),
    Layer.provideMerge(
      TimelySqlMessageStorage.layerWith({
        clusterPrefix,
        runnerStorage: motive,
        shardingConfig: { runnerAddress: Option.none() },
      }),
    ),
  )

it.live(
  "an event is handled if only the message service of a host with its own Sharding expects leases",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const clusterPrefix = store.db.prefix + "_c"
      yield* beforeWithLeases(clusterPrefix)
      const context = yield* layerWith({ clusterPrefix }).pipe(
        Layer.provideMerge(ownSharding(clusterPrefix, 34491, "memory", "sql")),
        Layer.build,
      )
      const engine = Context.get(context, Engine.StatechartEngine)
      yield* engine.register(yield* errand.registration())
      yield* engine.send(errand.name, "x", Finish.make({}), { discard: true })
      yield* until(answers(store), ({ answered }) => answered === 2)
      expect(yield* answers(store)).toEqual({ answered: 2, seq: 2 })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "moved_ownm" }))),
  20000,
)

it.live(
  "a host with its own Sharding and leases opens no machine that another server holds",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const clusterPrefix = store.db.prefix + "_c"
      yield* beforeWithLeases(clusterPrefix)
      const context = yield* layerWith({ clusterPrefix, runnerStorage: "sql" }).pipe(
        Layer.provideMerge(ownSharding(clusterPrefix, 34492, "sql", "memory")),
        Layer.build,
      )
      const engine = Context.get(context, Engine.StatechartEngine)
      const sharding = Context.get(context, Sharding.Sharding)
      const shard = sharding.getShardId(EntityId.make("x"), "default")
      const holds = Effect.sync(() => sharding.hasShardId(shard))
      yield* until(holds, (held) => held)
      yield* sql`UPDATE ${sql(clusterPrefix + "_locks")} SET address='elsewhere:1' WHERE shard_id=${ShardId.toString(shard)}`
      let tried = false
      const reserve = store.reserve.bind(store)
      store.reserve = (...args) =>
        Effect.ensuring(
          reserve(...args),
          Effect.sync(() => (tried = true)),
        )
      yield* engine.register(yield* errand.registration())
      yield* engine.send(errand.name, "x", Finish.make({}), { discard: true })
      yield* until(
        Effect.sync(() => tried),
        (done) => done,
      )
      const head = yield* store.head({ chartName: errand.name, instanceId: "x" })
      expect(head).toMatchObject({ epoch: 1, seq: 1 })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "moved_owns" }))),
  30000,
)

it.live("an engine refuses a Cluster on another database client", () =>
  Effect.gen(function* () {
    const settings = { prefix: "moved_client" }
    const options = { clusterPrefix: "moved_client_c" }
    const cluster = TimelySqlMessageStorage.layerWith(options).pipe(Layer.provide(database(settings)))
    const exit = yield* layerWith(options).pipe(
      Layer.provide(cluster),
      Layer.provide(database(settings)),
      Layer.build,
      Effect.exit,
    )
    expect(String(exit)).toContain("JointTransactionRequiresSharedSqlClient")
  }).pipe(Effect.scoped),
)

it.live("an engine refuses a Cluster if its storage already belongs to another one", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    yield* Layer.build(TimelySqlMessageStorage.layerWith({ clusterPrefix: db.prefix + "_c" }))
    const cluster = TimelySqlMessageStorage.layerWith({ clusterPrefix: "moved_other_c" }).pipe(
      Layer.provide(StatechartStorage.layerWith({ prefix: "moved_other" })),
    )
    const exit = yield* layerWith().pipe(Layer.provide(cluster), Layer.build, Effect.exit)
    expect(String(exit)).toContain("StorageAlreadyUsesAnotherClusterPrefix")
  }).pipe(Effect.scoped, Effect.provide(database({ prefix: "moved_bound" }))),
)

const messages = ["an accepted event", "an awaited event", "the result of a child"] as const
for (const [port, message] of messages.entries())
  for (const [back, wraps] of [
    ["later", false],
    ["at once", false],
    ["later", true],
  ] as const)
    it.live(
      `${message} waits while the shard of its machine is away, and is handled once if that comes back ${back}${wraps ? " to a host that wraps Sharding" : ""}`,
      () =>
        Effect.gen(function* () {
          const prefix = `moved_${port}_${wraps ? "wr" : back.slice(0, 2)}`
          const dir = yield* Effect.acquireRelease(
            Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-moved-"))),
            (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
          )
          const next = server(prefix, 34480 + port, join(dir, "moved.sqlite"), wraps)
          const before = yield* next
          for (let i = 0; i < 5; i++) yield* before.engine.start(boss.name, "boss-" + i)
          const { db } = before.store
          const births = yield* until(
            db.sql<{
              parent: string
              child: string
            }>`SELECT b.parent_instance AS parent,b.child_instance AS child
              FROM ${db.table("births")} AS b JOIN ${db.table("heads")} AS h
                ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance) WHERE h.seq>0`,
            (rows) => rows.length === 5,
          )
          yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
          yield* before.stop

          // Another server process, so no machine is open yet.
          const here = yield* next
          const name = (id: string) => ShardId.toString(here.shard(id))
          const { parent, child } = births.find((row) => name(row.parent) !== name(row.child))!
          yield* until(
            Effect.sync(() => here.holds(parent) && here.holds(child)),
            (holds) => holds,
          )
          const target = { chartName: boss.name, instanceId: parent }
          const state = Effect.gen(function* () {
            const frame = yield* here.engine.snapshot(boss.name, parent)
            const { events, results } = Option.getOrThrow(frame.at(Boss))
            return { seq: frame.seq, events, results }
          })
          const { seq } = yield* state
          const { sql } = here.store.db
          const locks = sql(prefix + "_c_locks")
          const opening = yield* back === "later"
            ? pauseOpening(here.store, parent)
            : missOpening(here, parent)
          const event = Add.make({ n: 1 })
          const sends: Record<(typeof messages)[number], Effect.Effect<unknown, Engine.Fault>> = {
            "an accepted event": here.engine.send(boss.name, parent, event, { discard: true }),
            "an awaited event": Effect.map(here.engine.send(boss.name, parent, event), (ack) =>
              expect(ack).toMatchObject({ outcome: "Handled", result: { meta: { seq: seq + 1 } } }),
            ),
            "the result of a child": here.engine.send(errand.name, child, Finish.make({})),
          }
          const sent = yield* Effect.forkScoped(sends[message])
          yield* opening.reached
          if (back === "later") {
            yield* sql`UPDATE ${locks} SET address='elsewhere:1' WHERE shard_id=${name(parent)}`
            yield* opening.go
            yield* until(
              Effect.sync(() => here.holds(parent)),
              (holds) => !holds,
            )
            // Nobody has handled it, and nobody says so.
            expect(yield* state).toEqual({ seq, events: 0, results: 0 })
            if (message === "an awaited event") expect(sent.pollUnsafe()).toBeUndefined()
            if (message === "the result of a child")
              expect(
                yield* here.store.duties.list({ chartName: errand.name, instanceId: child }),
              ).toMatchObject([{ kind: "ChildOutcome" }])
            yield* sql`DELETE FROM ${locks} WHERE shard_id=${name(parent)}`
          }
          yield* Fiber.join(sent)
          const result = message === "the result of a child"
          yield* until(state, (now) => now.seq > seq)
          yield* until(sql`SELECT 1 FROM ${here.store.db.table("duties")}`, (rows) => !rows.length)
          expect(yield* state).toEqual({ seq: seq + 1, events: result ? 0 : 1, results: result ? 1 : 0 })
          expect((yield* here.store.head(target))!.incident_id).toBeNull()
        }).pipe(Effect.scoped),
      40000,
    )

// Servers share a PostgreSQL database. SQLite is for one at a time.
it.runIf(postgres)(
  "a server goes on when a machine that it opens moves to a server that joins, and when that one leaves",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const one = yield* server("moved_join", 34473)
        // Which machines does a second server take? They are the same each time.
        const trial = yield* server("moved_join", 34474)
        yield* settled(one, trial)
        const [x] = ids.filter(trial.holds)
        yield* trial.stop
        yield* until(
          Effect.sync(() => ids.every(one.holds)),
          (all) => all,
        )

        const opening = yield* pauseOpening(one.store, x!)
        const started = yield* Effect.forkScoped(one.start(x!))
        yield* opening.reached
        yield* one.leave(x!, 1)
        const two = yield* server("moved_join", 34474)
        yield* settled(one, two, x!)
        const kept = ids.filter(one.holds)
        const moved = ids.filter((id) => id !== x && two.holds(id))
        yield* opening.go
        yield* one.leave(x!, 2)
        for (const id of kept.slice(0, 5)) yield* one.start(id).pipe(Effect.timeout("5 seconds"))
        for (const id of moved.slice(0, 5)) yield* two.start(id).pipe(Effect.timeout("5 seconds"))
        expect((yield* Fiber.join(started)).outcome).toBe("Started")
        yield* one.add(x!, 3)
        expect(yield* two.seen(x!)).toEqual([1, 2, 3])
        // Only its new server ever opened it, and once.
        expect((yield* two.head(x!))!.epoch).toBe(1)
        expect(one.opened).not.toContain(x)
        yield* greets(two, x!)
        expect([...one.errors, ...two.errors]).toEqual([])

        // The other server leaves. The machine that moved is here again.
        yield* two.stop
        yield* until(
          Effect.sync(() => one.holds(x!)),
          (held) => held,
        )
        expect(yield* one.add(x!, 4)).toMatchObject({ outcome: "Handled" })
        expect(yield* one.seen(x!)).toEqual([1, 2, 3, 4])
        for (const id of kept.slice(0, 5)) yield* one.add(id, 1).pipe(Effect.timeout("5 seconds"))
        expect(one.errors).toEqual([])
      }).pipe(Effect.scoped),
    ),
  60000,
)
it.runIf(postgres)(
  "a server joins while many machines start",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const one = yield* server("moved_many", 34475)
        const starts = yield* Effect.forEach(ids, one.start, { concurrency: "unbounded" }).pipe(
          Effect.timeout("20 seconds"),
          Effect.forkScoped,
        )
        const two = yield* server("moved_many", 34476)
        expect(new Set((yield* Fiber.join(starts)).map((start) => start.outcome))).toEqual(
          new Set(["Started"]),
        )
        yield* settled(one, two)
        for (const n of [1, 2])
          yield* Effect.forEach(ids, (id) => one.add(id, n), { concurrency: 8 }).pipe(
            Effect.timeout("20 seconds"),
          )
        for (const id of ids) expect(yield* two.seen(id)).toEqual([1, 2])
        expect([...one.errors, ...two.errors]).toEqual([])
      }).pipe(Effect.scoped),
    ),
  60000,
)

// Effect builds `Sharding.layer` once for each layer graph. An app with a Cluster of its
// own then shares one with Motive, and whichever is built first decides which one it is.
import { expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import {
  ClusterSchema,
  Entity,
  MessageStorage,
  RunnerAddress,
  RunnerHealth,
  Runners,
  RunnerStorage,
  Sharding,
  ShardingConfig,
  Snowflake,
  SqlMessageStorage,
} from "effect/cluster"
import { Digest } from "effect/crypto"
import { Rpc } from "effect/rpc"
import { SqlClient } from "effect/sql"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { hostOf, tellsHost } from "../src/Host.js"

const Add = Schema.TaggedStruct("Add", {})
class Tally extends State.Atomic<Tally>()("Tally", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Tally>()(this, ({ on }) => [
    on(Add).update(Tally, ({ state }) => ({ count: state.count + 1 })),
  ])
}
const tally = Statechart.make(Tally, { accepts: [Add] })
const Shop = Entity.make("Shop", [Rpc.make("Open").annotate(ClusterSchema.Persisted, true)])

/** The app's own Cluster, as Effect's documentation builds one. */
const ownCluster = (prefix: string) =>
  Sharding.layer.pipe(
    Layer.provide(Runners.layerNoop),
    // @effect-diagnostics-next-line unstableApiUsage:off
    Layer.provide(SqlMessageStorage.layerWith({ prefix })),
    Layer.provide([RunnerStorage.layerMemory, RunnerHealth.layerNoop]),
    Layer.provide([
      ShardingConfig.layer({ runnerAddress: Option.some(RunnerAddress.make("localhost", 34495)) }),
      Digest.layerWebCrypto,
    ]),
  )
const shopOn = (prefix: string) =>
  Shop.toLayer({ Open: () => Effect.void }).pipe(Layer.provideMerge(ownCluster(prefix)))
const openShop = Effect.flatMap(Shop.client, (shop) =>
  shop("one").Open().pipe(Effect.timeout("10 seconds")),
)
const countOne = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.register(yield* tally.registration())
  yield* engine.send(tally.name, "x", Add.make({})).pipe(Effect.timeout("10 seconds"))
  const { states } = yield* engine.snapshot(tally.name, "x")
  return (states[0] as Tally).count
})
/** Everything that is saved about messages and machines. */
const saved = (prefixes: readonly string[]) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { sql } = db
    const tables = [db.table("heads"), db.table("steps"), db.table("receipts")]
    for (const prefix of new Set(prefixes)) tables.push(sql(prefix + "_messages"), sql(prefix + "_replies"))
    return yield* Effect.forEach(tables, (table) => sql`SELECT * FROM ${table}`).pipe(
      // @effect-diagnostics-next-line unstableApiUsage:off
      Effect.provideService(SqlClient.SafeIntegers, true),
    )
  })

for (const other of [false, true]) {
  const tables = other ? "other tables" : "the same tables"
  const prefixes = (name: string) => {
    const machines = `${name}_${other}_c`
    return { machines, app: other ? `${name}_${other}_o` : machines }
  }

  it.live(
    `a Cluster of the app with ${tables} is refused if it is built first, and nothing changes`,
    () => {
      const { machines, app } = prefixes("own_first")
      const engines = layerSingle({ clusterPrefix: machines })
      return Effect.gen(function* () {
        // Both have run before, each on its own.
        expect(yield* countOne.pipe(Effect.provide(engines, { local: true }))).toBe(1)
        yield* openShop.pipe(Effect.provide(shopOn(app), { local: true }))
        const before = yield* saved([machines, app])
        const exit = yield* engines.pipe(
          Layer.provideMerge(shopOn(app)),
          Layer.build,
          Effect.scoped,
          Effect.exit,
        )
        expect(String(exit)).toContain("Another Effect Cluster runs in this layer graph")
        expect(yield* saved([machines, app])).toEqual(before)
      }).pipe(Effect.provide(database({ prefix: `own_first_${other}` })))
    },
  )

  it.live(`a Cluster of the app with ${tables} runs on Motive's if that is built first`, () => {
    const { machines, app } = prefixes("own_last")
    const both = shopOn(app).pipe(Layer.provideMerge(layerSingle({ clusterPrefix: machines })))
    return Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      const count = yield* Effect.gen(function* () {
        yield* openShop
        return yield* countOne
      }).pipe(Effect.provide(both, { local: true }))
      expect(count).toBe(1)
      const types = yield* sql<{
        type: string
      }>`SELECT DISTINCT entity_type AS type FROM ${sql(machines + "_messages")}
        WHERE processed=true AND entity_id IN ('one','x') ORDER BY entity_type`
      expect(types.map((row) => row.type)).toEqual(["Shop", "Statechart/" + tally.name])
    }).pipe(Effect.provide(database({ prefix: `own_last_${other}` })))
  })
}

it.live("a refused start leaves the choice of the Cluster tables open", () =>
  Effect.gen(function* () {
    const start = (clusterPrefix: string, own: ReturnType<typeof ownCluster>) =>
      layerSingle({ clusterPrefix }).pipe(
        Layer.provideMerge(own),
        // Every start has a storage of its own, as a new process has.
        Layer.provideMerge(StatechartStorage.layerWith({ prefix: "own_again" })),
        Layer.build,
        Effect.scoped,
        Effect.exit,
      )
    const refused = yield* start("own_again_o", ownCluster("own_again_o"))
    expect(String(refused)).toContain("Another Effect Cluster runs in this layer graph")
    const started = yield* start("own_again_c", Layer.fresh(ownCluster("own_again_o")))
    expect(started._tag).toBe("Success")
  }).pipe(Effect.provide(database({ prefix: "own_again" }))),
)

it.live("the app's entities run on the Cluster of the machines", () =>
  Effect.gen(function* () {
    const app = Shop.toLayer({ Open: () => Effect.void }).pipe(
      Layer.provideMerge(layerSingle({ clusterPrefix: "own_one_c" })),
    )
    expect(yield* Effect.andThen(openShop, countOne).pipe(Effect.provide(app, { local: true }))).toBe(1)
  }).pipe(Effect.provide(database({ prefix: "own_one" }))),
)

for (const first of ["Motive's Cluster", "the app's Cluster"])
  it.live(`a Cluster of the app in Layer.fresh runs beside Motive's if ${first} is built first`, () => {
    const prefix = first === "Motive's Cluster" ? "own_beside" : "own_ahead"
    const times = Array.from({ length: 20 })
    // The engine provides its own `Sharding`, so make the client on the Cluster of the app.
    class ShopClient extends Context.Service<ShopClient, Effect.Success<typeof Shop.client>>()(
      "ShopClient",
    ) {}
    const shop = Layer.effect(ShopClient, Shop.client).pipe(
      Layer.provide(Layer.fresh(shopOn(prefix + "_o"))),
    )
    const engines = layerSingle({ clusterPrefix: prefix + "_c" })
    const both =
      first === "Motive's Cluster"
        ? shop.pipe(Layer.provideMerge(engines))
        : engines.pipe(Layer.provideMerge(shop))
    return Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(yield* tally.registration())
        const add = engine.send(tally.name, "x", Add.make({})).pipe(Effect.timeout("10 seconds"))
        const client = yield* ShopClient
        const open = client("one").Open().pipe(Effect.timeout("10 seconds"))
        yield* Effect.forEach(times, () => Effect.all([add, open], { concurrency: 2 }), { concurrency: 4 })
        const { states } = yield* engine.snapshot(tally.name, "x")
        expect((states[0] as Tally).count).toBe(20)
      }).pipe(Effect.provide(both, { local: true }))
      const answered = (tables: string) =>
        Effect.map(
          sql<{ type: string; id: string }>`SELECT entity_type AS type,entity_id AS id
            FROM ${sql(tables + "_messages")} WHERE processed=true AND entity_id IN ('one','x')`,
          (rows) => [rows.filter((r) => r.type === "Shop").length, rows.filter((r) => r.id === "x").length],
        )
      // Each Cluster has the messages of its own entities, and no others.
      expect(yield* answered(prefix + "_o")).toEqual([20, 0])
      const [opened, added] = yield* answered(prefix + "_c")
      expect(opened).toBe(0)
      expect(added).toBeGreaterThanOrEqual(20)
    }).pipe(Effect.provide(database({ prefix })))
  })

it.live("two storages in one app work if Layer.fresh gives the second engine its own Cluster", () =>
  Effect.gen(function* () {
    class First extends Context.Service<First, Engine.Driver>()("First") {}
    class Second extends Context.Service<Second, Engine.Driver>()("Second") {}
    const engines = (prefix: string) =>
      layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
        Layer.provide(StatechartStorage.layerWith({ prefix })),
      )
    const context = yield* Layer.build(
      Layer.merge(
        Layer.effect(First, Engine.StatechartEngine).pipe(Layer.provide(engines("own_two_a"))),
        Layer.effect(Second, Engine.StatechartEngine).pipe(
          Layer.provide(Layer.fresh(engines("own_two_b"))),
        ),
      ),
    )
    for (const engine of [Context.get(context, First), Context.get(context, Second)]) {
      yield* engine.register(yield* tally.registration())
      yield* engine.send(tally.name, "x", Add.make({})).pipe(Effect.timeout("10 seconds"))
      const { states } = yield* engine.snapshot(tally.name, "x")
      expect((states[0] as Tally).count).toBe(1)
    }
  }).pipe(Effect.scoped, Effect.provide(database({ prefix: "own_two" }))),
)

it.live("engines with the same options run on one Cluster in a layer graph", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engines = () => layerSingle({ clusterPrefix: db.prefix + "_c" })
    class Http extends Context.Service<Http, Sharding.Sharding["Service"]>()("Http") {}
    const http = Layer.effect(Http, Sharding.Sharding).pipe(Layer.provide(engines()))
    const context = yield* Layer.build(Layer.merge(engines(), http))
    // A second Cluster on the same tables would end the messages of the first.
    expect(Context.get(context, Http)).toBe(Context.get(context, Sharding.Sharding))
    expect(yield* countOne.pipe(Effect.provideContext(context))).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(database({ prefix: "own_twice" }))),
)

it.live("a shared Sharding from another store is refused before the second store claims its prefix", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const first = layerSingle({ clusterPrefix: "own_first_store_c" }).pipe(
      Layer.provide(StatechartStorage.layerWith({ prefix: "own_first_store" })),
    )
    const second = layerSingle({ clusterPrefix: "own_second_store_c" })
    const exit = yield* second.pipe(Layer.provide(first), Layer.build, Effect.exit)
    expect(String(exit)).toContain("StorageAlreadyUsesAnotherClusterPrefix")
    expect(db.clusterPrefix).toBeUndefined()
    expect(yield* db.sql`SELECT prefix FROM ${db.table("cluster")}`).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(database({ prefix: "own_second_store" }))),
)

it.effect("Sharding forwards a guarded reset to its own store even when the options are copied", () =>
  Effect.gen(function* () {
    const host = {
      client: yield* SqlClient.SqlClient,
      tables: "shop",
      runnerStorage: "memory",
      clientOnly: false,
    } as const
    const calls: unknown[][] = []
    const clear = tellsHost(host, (id, options) =>
      Effect.sync(() => {
        calls.push([id, options])
      }),
    )
    const messages = Layer.succeed(MessageStorage.MessageStorage, {
      // @effect-diagnostics-next-line unstableApiUsage:off
      ...MessageStorage.noop,
      clearReplies: (id, options) => clear(id, { ...options }),
    })
    const context = yield* Sharding.layer.pipe(
      Layer.provide(Runners.layerNoop),
      Layer.provide([messages, RunnerStorage.layerMemory, RunnerHealth.layerNoop]),
      Layer.provide([ShardingConfig.layer(), Digest.layerWebCrypto]),
      Layer.build,
    )
    const sharding = Context.get(context, Sharding.Sharding)
    expect(yield* hostOf(sharding)).toBe(host)
    expect(calls).toEqual([])
    // Even a caller that happens to use the same IDs reaches the real store.
    // @effect-diagnostics-next-line unstableApiUsage:off
    const id = Snowflake.Snowflake(-1n)
    const options = { expectedReplyId: id }
    expect(yield* sharding.reset(id, options)).toBe(true)
    expect(calls).toEqual([[id, options]])
  }).pipe(Effect.scoped, Effect.provide(database({ prefix: "own_probe" }))),
)

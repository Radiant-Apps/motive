import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine, type ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { engineDesk, fairShare, weightedPool } from "../../motive/test/fair-share.js"
import { one, two, version } from "../../motive/test/message-release.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Tenant = Pool.slot("Tenant")
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const use = (source: string) => () => ({ permit: Pool.acquire(source) })
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(Borrow, use("child")),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const worker = Statechart.make(Worker)
const Pin = Schema.TaggedStruct("Pin", {})
const rules = Rules.of<typeof PoolOwner>()
const document = "document".repeat(512)
class PoolOwner extends State.Atomic<PoolOwner>()("PoolOwner", {
  document: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(document))),
}) {
  static rules = rules(this, ({ provide, spawn, invoke, on }) => [
    provide(Pool, { capacity: 1 }),
    on(Pin),
    spawn(worker),
    invoke(Borrow, use("local")),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const pool = Statechart.make(PoolOwner, { accepts: [Pin] })
const account = pool.resource(Pool)
const id = Statechart.id("pool")
const outsideRules = Rules.of<typeof Outside>()
class Outside extends State.Atomic<Outside>()("Outside") {
  static rules = outsideRules(this, ({ invoke, on }) => [
    invoke(Borrow, use("foreign")).using(Tenant),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const outside = Statechart.make(Outside)
const services = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_rpc" }).pipe(Layer.provideMerge(database({ prefix })))

fairShare((name) => services("fair_" + name))

it.live(
  "a weighted pool keeps exact finishes and weights across a restart and refuses damaged coordinates",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const running = <A, E, R>(body: Effect.Effect<A, E, R>) =>
        body.pipe(Effect.provide(layerSingle({ clusterPrefix: "fair_saved_rpc" }), { local: true }))
      const saved = (pool = weightedPool()) => running(Effect.flatMap(engineDesk(pool), (d) => d.ledger))
      const ledger = yield* running(
        Effect.gen(function* () {
          const { add, ledger } = yield* engineDesk()
          yield* add("first", "steady", 1)
          yield* add("second", "steady", 1)
          yield* add("third", "burst", 1)
          return yield* ledger
        }),
      )
      expect(ledger.entries.map((e) => e.finish)).toEqual([
        [1n, 1n],
        [2n, 1n],
        [2n, 1n],
      ])
      // A new release changes the weights without a migration.
      const changed = weightedPool({ steady: 5, burst: 1, other: 1 })
      expect(yield* saved(changed)).toEqual(ledger)

      const entries = db.table("provider_entries")
      const [row] = yield* sql<{
        entry_json: string
        grant_id: string
      }>`SELECT entry_json,grant_id FROM ${entries} WHERE grant_id=${ledger.entries[0]!.id}`
      const entry = JSON.parse(row!.entry_json)
      expect(entry.finish).toEqual(["1", "1"])
      for (const finish of [
        undefined,
        ["1", "0"],
        ["2", "6"],
        ["01", "3"],
        ["1", "3", "1"],
        [0, 1],
        ["-1", "1"],
      ]) {
        yield* sql`UPDATE ${entries} SET entry_json=${JSON.stringify({ ...entry, finish })} WHERE grant_id=${row!.grant_id}`
        expect(yield* Effect.flip(saved())).toMatchObject({ _tag: "CheckpointIncompatible" })
      }
      yield* sql`UPDATE ${entries} SET entry_json=${row!.entry_json} WHERE grant_id=${row!.grant_id}`
      expect(yield* saved()).toEqual(ledger)
    }).pipe(Effect.provide(database({ prefix: "fair_saved" }))),
  30000,
)

it.live(
  "saves only the fields of a request, and a restart keeps the granted and the waiting one",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const Desks = Borrow.each("Desks")
      const rules = Rules.of<typeof Library>()
      class Library extends State.Atomic<Library>()("Library") {
        static rules = rules(this, ({ provide, invoke, on }) => [
          provide(Pool, { capacity: 1 }),
          on(Pin),
          invoke(
            Desks,
            () => new Map(["first", "second"].map((key) => [key, { permit: Pool.acquire(key) }] as const)),
          ),
          on(Desks.MemberDone),
          on(Desks.MemberError),
        ])
      }
      const library = Statechart.make(Library, { accepts: [Pin] })
      const released: string[] = []
      const running = <A, E, R>(finish: Effect.Effect<void>, body: Effect.Effect<A, E, R>) =>
        library.register({ activities: { Borrow: () => finish } }).pipe(
          Effect.provide(
            Pool.toLayer(
              Pool.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: ({ key }) => Effect.sync(() => released.push(key)),
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
          Effect.andThen(body),
          Effect.provide(layerSingle({ clusterPrefix: "requests_rpc" }), { local: true }),
        )
      const status = (snapshot: { readonly facets: { readonly providers: Protocol.LedgerTable } }) =>
        Object.values(snapshot.facets.providers).map((p) => p.ledger.entries.map((e) => [e.key, e.status]))
      const both = [
        [
          ["first", "Granted"],
          ["second", "Waiting"],
        ],
      ]
      yield* running(
        Effect.never,
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(library.name, "main")
          expect(status(yield* engine.snapshot(library.name, "main"))).toEqual(both)
          yield* engine.send(library.name, "main", Pin.make({}))
        }),
      )
      const saved = yield* sql<{ entry_json: string }>`SELECT entry_json FROM
        ${store.db.table("provider_entries")} ORDER BY entry_json`
      for (const { entry_json } of saved)
        expect(Object.keys(JSON.parse(entry_json)).sort()).toEqual([
          "contention",
          "id",
          "key",
          "keyId",
          "order",
          "overtakes",
          "owner",
          "path",
          "permits",
          "requester",
          "status",
        ])
      expect(saved).toHaveLength(2)
      // The first host gives back what it holds when it stops.
      released.length = 0
      yield* running(
        Effect.void,
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.observeLedger(library.name, "main").pipe(
            Stream.filter((row) => row.providers[0]?.ledger.entries.length === 0),
            Stream.runHead,
          )
          // The steps before the restart still show the requests as they were.
          const seen = yield* engine.changes(library.name, "main", { after: { seq: 1 } }).pipe(
            Stream.map(({ snapshot }) => status(snapshot)),
            Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
            Stream.take(3),
            Stream.runCollect,
          )
          expect(seen).toEqual([both, [[["second", "Granted"]]], [[]]])
        }),
      )
      expect(released).toEqual(["first", "second"])
    }).pipe(Effect.provide(database({ prefix: "requests" }))),
  30000,
)

it.effect(
  "a shared pool wakes a foreign consumer on a different build",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      const { sql } = store.db
      const releaseLocal = yield* Deferred.make<void>()
      const releaseChild = yield* Deferred.make<void>()
      const foreign = yield* Deferred.make<void>()
      const child = yield* Deferred.make<void>()
      const order: string[] = []
      const binding = Pool.toLayer(
        Pool.of({
          acquire: ({ key }) =>
            Effect.gen(function* () {
              expect(Option.isNone(yield* Effect.serviceOption(sql.transactionService))).toBe(true)
              order.push(key)
              return key
            }),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
        }),
      )
      const borrow = Borrow.of(({ input }) =>
        input.permit === "local"
          ? Deferred.await(releaseLocal)
          : input.permit === "child"
            ? Effect.andThen(Deferred.succeed(child, undefined), Deferred.await(releaseChild))
            : Effect.andThen(Deferred.succeed(foreign, undefined), Effect.never),
      )
      yield* worker.register({ activities: { Borrow: borrow } }, version(one))
      yield* pool
        .register(
          { activities: { Borrow: borrow } },
          {
            access: [
              account.authorize({ input: ({ consumerRoot }) => consumerRoot.instanceId === "approved" }),
            ],
          },
        )
        .pipe(Effect.provide(binding))
      yield* outside.register(
        { activities: { Borrow: borrow } },
        {
          slots: { Tenant: account.instance(id) },
          ...version(two),
        },
      )
      yield* engine.start(pool.name, id)
      yield* engine.observeLedger(pool.name, id).pipe(
        Stream.filter((row) => row.providers[0]?.ledger.entries.length === 2),
        Stream.runHead,
      )
      expect(
        yield* sql`SELECT value_json FROM queue_head_fields WHERE chart_name='PoolOwner'`,
      ).toContainEqual({
        value_json: JSON.stringify(document),
      })
      const pin = engine.send(pool.name, id, Pin.make({}))
      const first = yield* pin
      if (first.outcome !== "Handled") throw new Error("owner refused pin")
      yield* engine.start(outside.name, "approved")
      yield* pin
      const prior = yield* engine
        .changes(pool.name, id, { after: { seq: first.position.seq - 1 } })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow))
      expect(prior.snapshot.seq).toBe(first.position.seq)
      expect(
        Object.values(prior.snapshot.facets.providers)[0]?.ledger.entries.map((entry) => entry.key),
      ).toEqual(["local", "child"])
      const ledger = yield* engine.resourceLedger(pool.name, id)
      expect(ledger.providers[0]!.ledger.entries.map((row) => [row.key, row.status])).toEqual([
        ["local", "Granted"],
        ["child", "Waiting"],
        ["foreign", "Waiting"],
      ])
      expect(yield* sql`SELECT grant_id FROM ${store.db.table("provider_entries")}`).toHaveLength(3)
      yield* Deferred.succeed(releaseLocal, undefined)
      yield* Deferred.await(child)
      expect(order).toEqual(["local", "child"])
      yield* Deferred.succeed(releaseChild, undefined)
      yield* Deferred.await(foreign)
      expect(order).toEqual(["local", "child", "foreign"])
      yield* engine.interrupt(outside.name, "approved")
      expect((yield* engine.resourceLedger(pool.name, id)).providers[0]!.ledger.entries).toEqual([])
    }).pipe(Effect.provide(services("queue"))),
  12000,
)

const Deadline = Timer.relative("Ttl", { input: Schema.String }).each("Expiry")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Deadline),
)
const Shelf = File.slot("Shelf")
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
const cacheRules = Rules.of<typeof Cache>()
class Cache extends State.Atomic<Cache>()("Cache") {
  static rules = cacheRules(this, ({ provide }) => [provide(File)])
}
const cache = Statechart.make(Cache)
const provider = cache.resource(File)
const authorRules = Rules.of<typeof Author>()
class Author extends State.Atomic<Author>()("Author") {
  static rules = authorRules(this, ({ invoke, on }) => [
    invoke(Save).using(Shelf),
    on(Save.Done),
    on(Save.Error),
  ])
}
const author = Statechart.make(Author)
const mount = { slots: { Shelf: provider.instance(id) } }
const ready = (engine: Engine.Driver, name: string) =>
  engine.changes(author.name, name).pipe(
    Stream.filter(({ snapshot }) => !snapshot.activities.length),
    Stream.runHead,
  )

it.effect(
  "keeps foreign settlements distinct at identical action positions and redelivers the exact publication",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const attempts: Resource.Commit[] = []
      const seen = new Set<string>()
      const services = File.toLayer(
        File.of({
          prepare: ({ material }) => Effect.succeed(material),
          abandon: () => Effect.void,
          settle: ({ commit }) =>
            Effect.suspend(() => {
              attempts.push(commit)
              if (seen.has(commit.id)) return Effect.void
              seen.add(commit.id)
              return commit.instanceId === "A" ? Effect.die("lost acknowledgement") : Effect.void
            }),
        }),
      )
      yield* cache
        .register({ timers: { Ttl: () => 1000 } }, { access: [provider.authorize({ output: () => true })] })
        .pipe(Effect.provide(services))
      yield* engine.start(cache.name, id)
      yield* author.register(
        { activities: { Save: ({ meta }) => Effect.succeed({ key: meta.instanceId }) } },
        { ...mount, redelivery: { maxAttempts: 1 } },
      )
      yield* engine.start(author.name, "A")
      const store = yield* driverStorage
      const jobs = yield* store.duties
        .list({ chartName: author.name, instanceId: "A" })
        .pipe(Effect.repeat({ until: (rows) => rows.some((j) => j.status === "exhausted") }))
      const job = jobs.find((j) => j.kind === "Publish")
      expect(yield* ops.listParked(author.name)).toEqual([])
      yield* engine.start(author.name, "B")
      yield* ready(engine, "B")
      yield* ops.redriveOutbox(author.name, "A", [job!.id])
      yield* ready(engine, "A")
      expect(attempts.map((c) => [c.instanceId, c.seq, c.actionIndex])).toEqual([
        ["A", 2, 1],
        ["B", 2, 1],
        ["A", 2, 1],
      ])
      expect(attempts[0]).toEqual(attempts[2])
      expect(seen.size).toBe(2)
    }).pipe(Effect.provide(services("settlement"))),
  12000,
)

it.effect(
  "a release 3 provider expires release 1 work after both roots end and a runner restarts without a diary",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const host = () => layerSingle({ clusterPrefix: "detach_rpc" })
      const accepted = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const expired = yield* Deferred.make<void>()
      const calls: string[] = []
      const binding = File.toLayer(
        File.of({
          prepare: ({ material }) => Effect.succeed(material),
          abandon: () => Effect.void,
          settle: ({ _tag, key }) =>
            Effect.gen(function* () {
              calls.push(_tag + "/" + key)
              if (_tag === "Expire") yield* Deferred.succeed(expired, undefined)
            }),
        }),
      )
      const install = (delay: number) =>
        Effect.gen(function* () {
          yield* cache
            .register(
              { timers: { Ttl: () => delay } },
              {
                access: [provider.authorize({ output: () => true })],
                ...version({ release: "3", build: "cache" }, two),
              },
            )
            .pipe(Effect.provide(binding))
          yield* author.register(
            {
              activities: {
                Save: () =>
                  Effect.gen(function* () {
                    yield* Deferred.succeed(accepted, undefined)
                    yield* Deferred.await(finish)
                    return { key: "one" }
                  }),
              },
            },
            { ...mount, ...version(one) },
          )
        })
      yield* TestClock.setTime(0)
      yield* Effect.gen(function* () {
        yield* install(1000)
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(cache.name, id)
        yield* engine.start(author.name, "held")
        yield* Deferred.await(accepted)
        yield* engine.interrupt(cache.name, id)
        yield* Deferred.succeed(finish, undefined)
        yield* engine
          .snapshot(author.name, "held")
          .pipe(Effect.repeat({ until: (s) => !s.activities.length }))
        yield* engine.interrupt(author.name, "held")
        const [row] = yield* sql<{
          next_deliver_at: number
          payload_json: string
        }>`SELECT next_deliver_at,payload_json FROM ${db.table("provider_obligations")} WHERE kind='Retention'`
        expect(row?.next_deliver_at).toBe(1000)
        expect(JSON.parse(row!.payload_json)).toMatchObject({ detached: true })
        expect(calls).toEqual(["Publish/one"])
        yield* TestClock.adjust(500)
      }).pipe(Effect.provide(host()))
      yield* Effect.gen(function* () {
        yield* install(60000)
        yield* TestClock.adjust(499)
        expect(calls).toEqual(["Publish/one"])
        yield* TestClock.adjust(1)
        yield* Deferred.await(expired)
        expect(calls).toEqual(["Publish/one", "Expire/one"])
        expect(
          yield* sql`SELECT * FROM ${db.table("provider_obligations")} WHERE kind='Retention'`,
        ).toEqual([])
        expect(yield* sql`SELECT * FROM ${db.table("steps")}`).toEqual([])
      }).pipe(Effect.provide(host()))
    }).pipe(Effect.provide(database({ prefix: "detach", redeliveryWindowMs: 0, stepRetention: 0 }))),
  12000,
)

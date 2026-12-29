import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, compile, type Registration } from "@radiantops/motive/driver"
import { StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"

const first = Migration.Lineage.make({ release: "1", build: "old" })
const second = Migration.Lineage.make({ release: "2", build: "new", readsMessagesFrom: [first] })
const id = Statechart.id("test")
const runner = (
  prefix: string,
  current: readonly Registration[],
  migrationSources: readonly Registration[] = [],
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      for (const reg of current) yield* engine.register(reg)
      yield* (yield* RecoveryReadiness).awaitReady
    }),
  ).pipe(
    Layer.provideMerge(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, migrationSources }),
    ),
  )

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Old = Pool.as("Old")
const New = Pool.as("New")
const Go = Schema.TaggedStruct("Go", {})
const Read = Activity.make("Read", {
  input: Schema.Struct({ value: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Idle, Using])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = workerRules(this, ({ on }) => [on(Go, Using)])
}
class Using extends State.Atomic<Using>()("Using") {
  static rules = workerRules(this, ({ on, invoke }) => [
    invoke(Read, () => ({ value: Pool.acquire("key") })).using(Pool.slot("Need")),
    on(Read.Done, Idle),
    on(Read.Error, Idle),
  ])
}
const child = Statechart.make(Worker, { accepts: [Go] })
const waiting = child.as("Waiting")
const idle = child.as("Idle")
class Parent extends State.Atomic<Parent>()("Parent") {
  static rules = Rules.of<typeof Parent>()(this, ({ provide, spawn }) => [
    provide(Old, { capacity: 1 }),
    spawn(child).bind(child.Need, Old),
    spawn(waiting).bind(child.Need, Old),
    spawn(idle).bind(child.Need, Old),
  ])
}
const from = Statechart.make(Parent)
class Parallel extends State.Parallel<Parallel>()("Parent") {
  static states = States.make(() => [Workers, Other])
}
class Workers extends State.Atomic<Workers>()("Workers") {
  static rules = Rules.of<typeof Parallel>()(this, ({ provide, spawn }) => [
    provide(New, { capacity: 1 }),
    spawn(child).bind(child.Need, New),
    spawn(waiting).bind(child.Need, New),
    spawn(idle).bind(child.Need, New),
  ])
}
class Other extends State.Atomic<Other>()("Other") {}
const to = Statechart.make(Parallel)
const root = Migration.make({
  from,
  to,
  migrationId: "move",
  rejection: Schema.Never,
  migrate: (s) =>
    to.restore({
      _tag: "Running",
      configuration: [new Parallel(), new Workers(), new Other()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.child(child)), child),
        Migration.retain(Option.getOrThrow(s.child(waiting)), waiting),
        Migration.retain(Option.getOrThrow(s.child(idle)), idle),
        Migration.retain(Option.getOrThrow(s.resourceProvider(Old)), New),
        ...s.resourceGrants.map(({ grant }) =>
          Migration.retain(Option.getOrThrow(s.resourceGrant(Old, grant)), New),
        ),
      ],
    }),
})
const upgrade = Migration.make({
  from: child,
  to: child,
  migrationId: "worker",
  rejection: Schema.Never,
  migrate: (s) =>
    child.restore({
      _tag: "Running",
      configuration: [new Worker(), child.at(Using).isPresent(s.snapshot) ? new Using() : new Idle()],
      dispositions: Option.toArray(s.activity(Read)).map((token) => Migration.retain(token, Read)),
    }),
})
const migrate = SM.migrateTree({
  rootId: id,
  declaration: root,
  child: () => Option.some(SM.child(upgrade)),
}).pipe(
  Effect.retry({
    while: (e) => e._tag === "MigrationSourceChanged",
    times: 20,
    schedule: Schedule.spaced(20),
  }),
)
const poll = { schedule: Schedule.spaced(10), times: 500 }

for (const versioned of [false, true]) {
  const prefix = "move_pool_" + versioned
  it.live(
    "moves one provider with a holder, a waiter and an idle child, contract version " + versioned,
    () =>
      Effect.gen(function* () {
        const acquired: string[] = []
        const released: string[] = []
        const began = yield* Deferred.make<void>()
        const services = Pool.toLayer(
          Pool.of({
            acquire: ({ grant, key }) =>
              Effect.sync(() => {
                acquired.push(grant.id)
                return key
              }),
            release: () => Effect.void,
            releaseGrant: ({ grant }) =>
              Effect.sync(() => {
                released.push(grant.id)
              }),
          }),
        )
        const version = (chart: typeof from | typeof to, lineage: Migration.Lineage) => {
          const m = compile(chart).manifest.mounts.find((m) => m.kind === "Provider")!
          return { lineage: { ...lineage, providers: versioned ? { [m.id]: "pool-v1" } : {} } }
        }
        const before = yield* from
          .registration(undefined, version(from, first))
          .pipe(Effect.provide(services))
        const after = yield* to.registration(undefined, version(to, second)).pipe(Effect.provide(services))
        const blocked = {
          activities: { Read: () => Effect.andThen(Deferred.succeed(began, undefined), Effect.never) },
        }
        const oldWorker = yield* child.registration(blocked, { lineage: first })
        const nextWorker = yield* child.registration(blocked, { lineage: second })
        const finish = yield* child.registration(
          { activities: { Read: () => Effect.void } },
          { lineage: second },
        )
        const { db } = yield* driverStorage
        const births = db.sql`SELECT child_instance,delegations_json FROM ${db.table("births")} ORDER BY child_instance`
        const prior = yield* Effect.gen(function* () {
          const parent = (yield* from.client)(id)
          yield* parent.start()
          yield* (yield* parent.child(child)).send.Go()
          yield* Deferred.await(began)
          yield* (yield* parent.child(waiting)).send.Go()
          yield* (yield* parent.child(idle)).awaitPresent(child.at(Idle))
          const ledger = Option.getOrThrow(yield* parent.read(from.resource(Old).ledger))
          expect(ledger.requests.map((r) => r.status)).toEqual(["Granted", "Waiting"])
          return { ledger, births: yield* births }
        }).pipe(Effect.provide(runner(prefix, [oldWorker, before]), { local: true }))
        const ledger = Effect.gen(function* () {
          const parent = (yield* to.client)(id)
          return Option.getOrThrow(yield* parent.read(to.resource(New).ledger))
        })
        yield* Effect.gen(function* () {
          const result = yield* migrate
          expect(result.committed.map((r) => r.chartName)).toEqual(["Worker", "Worker", "Worker", "Parent"])
          expect((yield* migrate).committed).toEqual([])
          expect(yield* births).toEqual(prior.births)
          expect(yield* ledger).toEqual({
            ...prior.ledger,
            provider: { ...prior.ledger.provider, occurrence: "New", statePath: "Workers" },
          })
        }).pipe(Effect.provide(runner(prefix, [nextWorker, after], [oldWorker, before]), { local: true }))
        // The last runner has neither the old chart nor a table of moves in memory.
        acquired.length = 0
        yield* Effect.gen(function* () {
          const parent = (yield* to.client)(id)
          yield* (yield* parent.child(waiting)).awaitPresent(child.at(Idle))
          const fresh = yield* parent.child(idle)
          yield* fresh.send.Go()
          yield* fresh.awaitPresent(child.at(Idle))
          yield* Effect.sync(() => released.length).pipe(Effect.repeat({ ...poll, until: (n) => n === 3 }))
          expect(acquired.slice(0, 2)).toEqual(prior.ledger.requests.map((r) => r.grant.id))
          expect(new Set(acquired).size).toBe(3)
          expect(released).toEqual(acquired)
          expect((yield* ledger).requests).toEqual([])
          expect(yield* db.sql`SELECT provider_id FROM ${db.table("provider_ledgers")}`).toEqual([
            { provider_id: prior.ledger.provider.id },
          ])
        }).pipe(Effect.provide(runner(prefix, [finish, after]), { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    30000,
  )
}

const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
const Hide = Schema.TaggedStruct("Hide", {})
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Save).using(File.slot("Sink")),
    on(Save.Done),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
function archive(name: string) {
  const site = File.as(name)
  const rules = Rules.of<typeof Archive>()
  class Archive extends State.Compound<Archive>()("Archive") {
    static states = States.make(() => [Open, Closed])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ provide, spawn, on }) => [
      provide(site),
      spawn(writer).bind(writer.Sink, site),
      on(Hide, Closed),
    ])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {}
  return { chart: Statechart.make(Archive, { accepts: [Hide] }), site, Archive, Open, Closed }
}
const moveFile = (from: ReturnType<typeof archive>, to: ReturnType<typeof archive>) =>
  Migration.make({
    from: from.chart,
    to: to.chart,
    migrationId: "move-" + to.site.name,
    rejection: Schema.Never,
    migrate: (s) =>
      to.chart.restore({
        _tag: "Running",
        configuration: [
          new to.Archive(),
          from.chart.at(from.Open).isPresent(s.snapshot) ? new to.Open() : new to.Closed(),
        ],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.resourceProvider(from.site)), to.site),
          ...Option.toArray(s.child(writer)).map((c) => Migration.retain(c, writer)),
        ],
      }),
  })
const moveWriter = Migration.make({
  from: writer,
  to: writer,
  migrationId: "writer",
  rejection: Schema.Never,
  migrate: (s) =>
    writer.restore({
      _tag: "Running",
      configuration: [new Writer()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.activity(Save)), Save),
        ...s.publications.map(Migration.publish),
      ],
    }),
})
for (const destination of ["Last", "Old"]) {
  const prefix = "move_archive_" + destination.toLowerCase()
  it.effect(
    "keeps a child's pending publication and the detached deadline through a second move to " + destination,
    () =>
      Effect.gen(function* () {
        const { db, duties } = yield* driverStorage
        const claim = duties.claim.bind(duties)
        const calls: string[] = []
        const expired = yield* Deferred.make<void>()
        const services = File.toLayer(
          File.of({
            prepare: ({ material }) =>
              Effect.sync(() => {
                calls.push("prepare")
                // Leave Publish committed but unclaimed until both machines have migrated.
                duties.claim = () => Effect.succeed([])
                return material
              }),
            abandon: () =>
              Effect.sync(() => {
                calls.push("abandon")
              }),
            settle: ({ _tag, key }) =>
              Effect.gen(function* () {
                calls.push(_tag + "/" + key)
                if (_tag === "Expire") yield* Deferred.succeed(expired, undefined)
              }),
          }),
        )
        const old = archive("Old")
        const next = archive("New")
        const last = archive(destination)
        const third = Migration.Lineage.make({
          release: "3",
          build: "last",
          readsMessagesFrom: [first, second],
        })
        const install = (a: typeof old, lineage: Migration.Lineage) =>
          a.chart
            .registration({ timers: { Ttl: () => (lineage === first ? 1000 : 60000) } }, { lineage })
            .pipe(Effect.provide(services))
        const before = yield* install(old, first)
        const after = yield* install(next, second)
        const final = yield* install(last, third)
        const handlers = { activities: { Save: () => Effect.succeed({ key: "text" }) } }
        const original = yield* writer.registration(handlers, { lineage: first })
        const upgraded = yield* writer.registration(handlers, { lineage: second })
        const pending = db.sql`SELECT * FROM ${db.table("publication_obligations")}`
        const jobs = db.sql<{
          id: string
          next_deliver_at: number
        }>`SELECT id,next_deliver_at FROM ${db.table("duties")} WHERE kind='Expiry'`
        const drained = db.sql`SELECT id FROM ${db.table("duties")} WHERE kind<>'Expiry'`.pipe(
          Effect.repeat({ until: (rows) => rows.length === 0 }),
        )
        yield* TestClock.setTime(0)
        const prior = yield* Effect.gen(function* () {
          const parent = (yield* old.chart.client)(id)
          yield* parent.start()
          const saved = yield* pending.pipe(Effect.repeat({ until: (rows) => rows.length > 0 }))
          expect((yield* (yield* parent.child(writer)).snapshot).activities[0]?.status).toBe("Publishing")
          expect(yield* jobs).toMatchObject([{ next_deliver_at: 1000 }])
          return { saved, jobs: yield* jobs }
        }).pipe(Effect.provide(runner(prefix, [original, before]), { local: true }))
        yield* TestClock.adjust(100)
        yield* Effect.gen(function* () {
          const result = yield* SM.migrateTree({
            rootId: id,
            declaration: moveFile(old, next),
            child: () => Option.some(SM.child(moveWriter)),
          })
          expect(result.committed.map((r) => r.chartName)).toEqual(["Writer", "Archive"])
          expect(yield* pending).toEqual(prior.saved)
          expect(yield* jobs).toEqual(prior.jobs)
        }).pipe(Effect.provide(runner(prefix, [upgraded, after], [original, before]), { local: true }))
        duties.claim = claim
        yield* TestClock.adjust(100)
        yield* Effect.gen(function* () {
          const parent = (yield* next.chart.client)(id)
          yield* drained
          expect(yield* pending).toEqual([])
          expect((yield* (yield* parent.child(writer)).snapshot).activities).toEqual([])
          expect(calls).toEqual(["prepare", "Publish/text"])
          yield* parent.send.Hide()
          yield* drained
          const [held] = yield* db.sql<{
            payload_json: string
          }>`SELECT payload_json FROM ${db.table("provider_obligations")} WHERE kind='Retention'`
          expect(JSON.parse(held!.payload_json)).toMatchObject({ detached: true })
        }).pipe(Effect.provide(runner(prefix, [upgraded, after]), { local: true }))
        yield* TestClock.adjust(100)
        yield* Effect.gen(function* () {
          yield* SM.migrate({ instanceId: id, declaration: moveFile(next, last) })
          expect(yield* jobs).toEqual(prior.jobs)
        }).pipe(Effect.provide(runner(prefix, [upgraded, final], [after]), { local: true }))
        yield* TestClock.adjust(699)
        yield* Effect.gen(function* () {
          expect(calls).toEqual(["prepare", "Publish/text"])
          yield* TestClock.adjust(1)
          yield* (yield* RecoveryReadiness).awaitReady
          yield* Deferred.await(expired)
          yield* drained
          expect(yield* jobs).toEqual([])
          expect(calls).toEqual(["prepare", "Publish/text", "Expire/text"])
        }).pipe(Effect.provide(runner(prefix, [upgraded, final]), { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    30000,
  )
}

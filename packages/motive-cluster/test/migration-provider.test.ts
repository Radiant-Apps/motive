import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, compile, type Registration } from "@radiantops/motive/driver"
import { StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import { File, writer, archive, moveFile, moveWriter, first, second } from "./provider-archive.js"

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

const grants = (taken: string[], released: string[]) =>
  Pool.toLayer(
    Pool.of({
      acquire: ({ grant, key }) =>
        Effect.sync(() => {
          taken.push(grant.id)
          return key
        }),
      release: () => Effect.void,
      releaseGrant: ({ grant }) =>
        Effect.sync(() => {
          released.push(grant.id)
        }),
    }),
  )

it.live(
  "authorizes both pinned and new independent roots at the moved provider",
  () =>
    Effect.gen(function* () {
      const prefix = "moved_foreign"
      const policy: { id: string; occurrence: string; consumer: string }[] = []
      const taken: string[] = []
      const released: string[] = []
      const pool = grants(taken, released)
      class Bank extends State.Atomic<Bank>()("Bank") {
        static rules = Rules.of<typeof Bank>()(this, ({ provide }) => [provide(Old)])
      }
      class Branch extends State.Atomic<Branch>()("Bank") {
        static rules = Rules.of<typeof Branch>()(this, ({ provide }) => [provide(New)])
      }
      const bank = Statechart.make(Bank)
      const branch = Statechart.make(Branch)
      const before = bank.resource(Old)
      const after = branch.resource(New)
      const v1 = yield* bank
        .registration(undefined, {
          lineage: first,
          access: [before.authorize({ input: () => true })],
        })
        .pipe(Effect.provide(pool))
      const v2 = yield* branch
        .registration(undefined, {
          lineage: second,
          access: [
            after.authorize({
              input: ({ provider, consumerRoot }) => {
                policy.push({
                  id: provider.id,
                  occurrence: provider.occurrence,
                  consumer: consumerRoot.instanceId,
                })
                return consumerRoot.instanceId !== "denied"
              },
            }),
          ],
        })
        .pipe(Effect.provide(pool))
      const bindings = { activities: { Read: () => Effect.void } }
      const oldWorker = yield* child.registration(bindings, { slots: { Need: before.instance(id) } })
      const newWorker = yield* child.registration(bindings, { slots: { Need: after.instance(id) } })
      const old = Statechart.id("existing")
      const physical = yield* Effect.gen(function* () {
        const provider = (yield* bank.client)(id)
        yield* provider.start()
        yield* (yield* child.client)(old).start()
        return Option.getOrThrow(yield* provider.read(before.ledger)).provider.id
      }).pipe(Effect.provide(runner(prefix, [v1, oldWorker]), { local: true }))
      const declaration = Migration.make({
        from: bank,
        to: branch,
        migrationId: "bank",
        rejection: Schema.Never,
        migrate: (s) =>
          branch.restore({
            _tag: "Running",
            configuration: [new Branch()],
            dispositions: [Migration.retain(Option.getOrThrow(s.resourceProvider(Old)), New)],
          }),
      })
      yield* SM.migrate({ declaration, instanceId: id }).pipe(
        Effect.provide(runner(prefix, [v2, newWorker], [v1]), { local: true }),
      )
      yield* Effect.gen(function* () {
        for (const consumer of [old, Statechart.id("new"), Statechart.id("denied")]) {
          const client = (yield* child.client)(consumer)
          if (consumer !== old) yield* client.start()
          yield* client.send.Go()
          yield* client.awaitPresent(child.at(Idle))
          expect(Object.values((yield* client.snapshot).facets.delegations)).toMatchObject([
            { provider: physical },
          ])
        }
        expect(policy).toEqual(
          ["existing", "new", "denied"].map((consumer) => ({
            id: physical,
            occurrence: "New",
            consumer,
          })),
        )
        expect(taken).toHaveLength(2)
        yield* Effect.sync(() => released.length).pipe(Effect.repeat({ ...poll, until: (n) => n === 2 }))
        expect(released.toSorted()).toEqual(taken.toSorted())
      }).pipe(Effect.provide(runner(prefix, [v2, newWorker]), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "moved_foreign" }))),
  30000,
)

it.live(
  "a cold runner cancels bound children and replaces a holder while moving their provider",
  () =>
    Effect.gen(function* () {
      const prefix = "moved_cancel"
      const taken: string[] = []
      const released: string[] = []
      const pool = grants(taken, released)
      class Updated extends State.Atomic<Updated>()("Parent") {
        static rules = Rules.of<typeof Updated>()(this, ({ provide, spawn }) => [
          provide(New, { capacity: 1 }),
          spawn(child).bind(child.Need, New),
        ])
      }
      const updated = Statechart.make(Updated)
      const before = yield* from.registration(undefined, { lineage: first }).pipe(Effect.provide(pool))
      const after = yield* updated.registration(undefined, { lineage: second }).pipe(Effect.provide(pool))
      const oldWorker = yield* child.registration(
        { activities: { Read: () => Effect.never } },
        { lineage: first },
      )
      const nextWorker = yield* child.registration(
        { activities: { Read: () => Effect.void } },
        { lineage: second },
      )
      const prior = yield* Effect.gen(function* () {
        const parent = (yield* from.client)(id)
        yield* parent.start()
        const holder = yield* parent.child(child)
        yield* holder.send.Go()
        yield* Effect.sync(() => taken.length).pipe(Effect.repeat({ ...poll, until: (n) => n === 1 }))
        yield* (yield* parent.child(waiting)).awaitPresent(child.at(Idle))
        yield* (yield* parent.child(idle)).awaitPresent(child.at(Idle))
        return holder.id
      }).pipe(Effect.provide(runner(prefix, [oldWorker, before]), { local: true }))
      const declaration = Migration.make({
        from,
        to: updated,
        migrationId: "replace",
        rejection: Schema.Never,
        migrate: (s) =>
          updated.restore({
            _tag: "Running",
            configuration: [new Updated()],
            dispositions: [
              Migration.retain(Option.getOrThrow(s.resourceProvider(Old)), New),
              Migration.replace(Option.getOrThrow(s.child(child)), child),
              Migration.cancel(Option.getOrThrow(s.child(waiting))),
              Migration.cancel(Option.getOrThrow(s.child(idle))),
              ...s.resourceGrants.map(({ grant }) =>
                Migration.release(Option.getOrThrow(s.resourceGrant(Old, grant))),
              ),
            ],
          }),
      })
      yield* Effect.gen(function* () {
        const result = yield* SM.migrateTree({ rootId: id, declaration, child: SM.noChildren }).pipe(
          Effect.retry({
            while: (e) =>
              e._tag === "MigrationSourceChanged" ||
              (e._tag === "StorageError" && e.operation === "MigrationProviderChanged"),
            times: 20,
            schedule: Schedule.spaced(20),
          }),
        )
        expect(result.committed.map((r) => r.chartName)).toEqual(["Parent"])
        const { db } = yield* driverStorage
        expect(
          yield* db.sql`SELECT instance_id FROM ${db.table("heads")} WHERE status='cancelled'`,
        ).toHaveLength(3)
        const replacement = yield* (yield* updated.client)(id).child(child)
        expect(replacement.id).not.toBe(prior)
        yield* replacement.send.Go()
        yield* replacement.awaitPresent(child.at(Idle))
        yield* Effect.sync(() => released.length).pipe(Effect.repeat({ ...poll, until: (n) => n === 2 }))
        expect(taken).toHaveLength(2)
        expect(released.toSorted()).toEqual(taken.toSorted())
      }).pipe(Effect.provide(runner(prefix, [nextWorker, after], [oldWorker, before]), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "moved_cancel" }))),
  30000,
)

const Folder = Resource.make("Folder", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  narrows: ({ parent, child }) => child.startsWith(parent),
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
})
const Fetch = Activity.make("Fetch", { input: Folder.Input, success: Schema.Void })
const Open = Schema.TaggedStruct("Open", { path: Schema.String })
const leafRules = Rules.of<typeof Leaf>()
class Leaf extends State.Compound<Leaf>()("Leaf") {
  static states = States.make(() => [Ready, Fetching, Denied])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = leafRules(this, ({ on }) => [on(Open, Fetching, ({ event }) => ({ path: event.path }))])
}
class Fetching extends State.Atomic<Fetching>()("Fetching", { path: Schema.String }) {
  static rules = leafRules(this, ({ on, invoke }) => [
    invoke(Fetch, ({ state }) => Folder.acquire(state.path)),
    on(Fetch.Done, Ready),
    on(Fetch.Error, Denied),
  ])
}
class Denied extends State.Atomic<Denied>()("Denied") {}
const leaf = Statechart.make(Leaf, { accepts: [Open] })
class Middle extends State.Atomic<Middle>()("Middle") {
  static rules = Rules.of<typeof Middle>()(this, ({ spawn }) => [
    spawn(leaf).attenuate(Folder, "team/project/"),
  ])
}
const middle = Statechart.make(Middle)
function directory(name: string) {
  const site = Folder.as(name)
  class Directory extends State.Atomic<Directory>()("Directory") {
    static rules = Rules.of<typeof Directory>()(this, ({ spawn, provide }) => [
      provide(site),
      spawn(middle).attenuate(Folder, "team/"),
    ])
  }
  return { Directory, chart: Statechart.make(Directory), site }
}
it.live(
  "reads each leaf migration and keeps its narrower authority after two provider moves",
  () =>
    Effect.gen(function* () {
      const prefix = "moved_scope"
      const keys: string[] = []
      const service = Folder.toLayer(
        Folder.of({
          acquire: ({ key }) =>
            Effect.sync(() => {
              keys.push(key)
              return key
            }),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
        }),
      )
      const release = (name: string, lineage: Migration.Lineage) =>
        Effect.gen(function* () {
          const d = directory(name)
          const registrations = [
            yield* leaf.registration({ activities: { Fetch: () => Effect.void } }, { lineage }),
            yield* middle.registration(undefined, { lineage }),
            yield* d.chart.registration(undefined, { lineage }).pipe(Effect.provide(service)),
          ]
          return { ...d, registrations }
        })
      const a = yield* release("A", first)
      const b = yield* release("B", second)
      const c = yield* release(
        "C",
        Migration.Lineage.make({ release: "3", build: "3", readsMessagesFrom: [first, second] }),
      )
      const clients = (version: typeof a) =>
        Effect.gen(function* () {
          const root = (yield* version.chart.client)(id)
          const parent = yield* root.child(middle)
          return yield* parent.child(leaf)
        })
      const original = yield* Effect.gen(function* () {
        const owner = (yield* a.chart.client)(id)
        yield* owner.start()
        const client = yield* clients(a)
        yield* client.awaitPresent(leaf.at(Ready))
        return {
          instance: client.id,
          provider: Option.getOrThrow(yield* owner.read(a.chart.resource(a.site).ledger)).provider.id,
        }
      }).pipe(Effect.provide(runner(prefix, a.registrations), { local: true }))
      const { db } = yield* driverStorage
      const saved = db.sql`SELECT child_chart,delegations_json FROM ${db.table("births")} ORDER BY child_chart`
      const births = yield* saved
      const steps: number[] = []
      for (const [from, to] of [
        [a, b],
        [b, c],
      ] as const) {
        const migrationId = "move-" + to.site.name
        const base = { migrationId, rejection: Schema.Never }
        const declaration = Migration.make({
          ...base,
          from: from.chart,
          to: to.chart,
          migrate: (s) =>
            to.chart.restore({
              _tag: "Running",
              configuration: [new to.Directory()],
              dispositions: [
                Migration.retain(Option.getOrThrow(s.child(middle)), middle),
                Migration.retain(Option.getOrThrow(s.resourceProvider(from.site)), to.site),
              ],
            }),
        })
        const up = Migration.make({
          ...base,
          from: middle,
          to: middle,
          migrate: (s) =>
            middle.restore({
              _tag: "Running",
              configuration: [new Middle()],
              dispositions: [Migration.retain(Option.getOrThrow(s.child(leaf)), leaf)],
            }),
        })
        const move = Migration.make({
          ...base,
          from: leaf,
          to: leaf,
          migrate: () => leaf.restore({ _tag: "Running", configuration: [new Leaf(), new Ready()] }),
        })
        const result = yield* SM.migrateTree({
          rootId: id,
          declaration,
          child: (candidate) =>
            Option.some(candidate.chartName === middle.name ? SM.child(up) : SM.child(move)),
        }).pipe(Effect.provide(runner(prefix, to.registrations, from.registrations), { local: true }))
        expect(result.committed.map((r) => r.chartName)).toEqual(["Leaf", "Middle", "Directory"])
        steps.push(result.committed[0]!.seq)
        yield* Effect.gen(function* () {
          expect(yield* saved).toEqual(births)
          const client = yield* clients(to)
          expect(client.id).toBe(original.instance)
          const engine = yield* Engine.StatechartEngine
          const page = yield* engine.timeline(leaf.name, client.id, { fromSeq: steps[0]! })
          expect(page.entries.map((row) => row.seq)).toEqual(steps)
          expect(Object.values((yield* client.snapshot).facets.delegations)).toEqual([
            { provider: original.provider, scope: "team/project/" },
          ])
        }).pipe(Effect.provide(runner(prefix, to.registrations), { local: true }))
      }
      yield* Effect.gen(function* () {
        const client = yield* clients(c)
        yield* client.send.Open({ path: "team/project/inside" })
        yield* client.awaitPresent(leaf.at(Ready))
        yield* client.send.Open({ path: "team/outside" })
        yield* client.awaitPresent(leaf.at(Denied))
        expect(keys).toEqual(["team/project/inside"])
      }).pipe(Effect.provide(runner(prefix, c.registrations), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "moved_scope" }))),
  30000,
)

it.live(
  "recovers a lost runner between the publishing leaf and its provider's migration",
  () =>
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-provider-"))),
        (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
      )
      const prefix = "move_crash"
      const storage = () => database({ prefix }, join(directory, "archive.sqlite"))
      const old = archive("Old")
      const next = archive("New")
      const calls: string[] = []
      const timers = { timers: { Ttl: () => 600000 } }
      const handlers = { activities: { Save: () => Effect.succeed({ key: "text" }) } }
      const setup = (block: () => void) =>
        File.toLayer(
          File.of({
            prepare: ({ material }) =>
              Effect.sync(() => {
                calls.push("prepare")
                block()
                return material
              }),
            abandon: () =>
              Effect.sync(() => {
                calls.push("abandon")
              }),
            settle: ({ _tag, key }) =>
              Effect.sync(() => {
                calls.push(_tag + "/" + key)
              }),
          }),
        )
      const original = yield* writer.registration(handlers, { lineage: first })
      const upgraded = yield* writer.registration(handlers, { lineage: second })
      const pending = Effect.flatMap(
        driverStorage,
        ({ db }) => db.sql`SELECT * FROM ${db.table("publication_obligations")}`,
      )
      const prior = yield* Effect.gen(function* () {
        const { duties } = yield* driverStorage
        const file = setup(() => {
          duties.claim = () => Effect.succeed([])
        })
        const before = yield* old.chart.registration(timers, { lineage: first }).pipe(Effect.provide(file))
        const after = yield* next.chart.registration(timers, { lineage: second }).pipe(Effect.provide(file))
        const rows = yield* Effect.gen(function* () {
          yield* (yield* old.chart.client)(id).start()
          return yield* pending.pipe(Effect.repeat({ ...poll, until: (rows) => rows.length > 0 }))
        }).pipe(Effect.provide(runner(prefix, [original, before]), { local: true }))
        return { rows, before, after }
      }).pipe(Effect.provide(storage(), { local: true }))
      expect(prior.rows).toHaveLength(1)
      const crash = spawnSync(
        process.execPath,
        [join(import.meta.dirname, "crash-provider.ts"), prefix, directory],
        {
          encoding: "utf8",
          timeout: 20000,
        },
      )
      expect(crash.error).toBeUndefined()
      if (crash.signal !== "SIGKILL") throw new Error(crash.stdout + crash.stderr)
      yield* Effect.gen(function* () {
        const store = yield* driverStorage
        const { duties } = store
        const claim = duties.claim.bind(duties)
        duties.claim = () => Effect.succeed([])
        const [epoch] = yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })
        if (!epoch) throw new Error("No orphaned migration")
        const receipts = yield* SM.listReceiptsByEpoch({ epoch })
        expect(receipts.map((r) => r.chartName)).toEqual([writer.name])
        expect(yield* pending).toEqual(prior.rows)
        const retry = SM.migrateTree({
          rootId: id,
          declaration: moveFile(old, next),
          child: () => Option.some(SM.child(moveWriter)),
        })
        const result = yield* retry.pipe(
          Effect.provide(runner(prefix, [upgraded, prior.after], [original, prior.before]), {
            local: true,
          }),
        )
        expect(result.epoch).toBe(epoch)
        expect(result.committed.map((r) => r.chartName)).toEqual([next.chart.name])
        expect(yield* pending).toEqual(prior.rows)
        duties.claim = claim
        yield* Effect.gen(function* () {
          const parent = (yield* next.chart.client)(id)
          const child = yield* parent.child(writer)
          const done = yield* child.snapshot.pipe(
            Effect.repeat({ ...poll, until: (s) => s.activities.length === 0 }),
          )
          expect(done.activities).toEqual([])
          expect(yield* pending).toEqual([])
          expect(calls).toEqual(["prepare", "Publish/text"])
        }).pipe(Effect.provide(runner(prefix, [upgraded, prior.after]), { local: true }))
      }).pipe(Effect.provide(storage(), { local: true }))
    }),
  30000,
)

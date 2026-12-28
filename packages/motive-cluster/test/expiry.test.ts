import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Layer, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.eraseOnAcknowledged(Schema.String),
  Resource.consumeOnSuccess,
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
const Drop = Schema.TaggedStruct("Drop", {})
const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Archive>()
const retainedText = "keep".repeat(1024)
class Archive extends State.Compound<Archive>()("Archive", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(retainedText))),
}) {
  static states = States.make(() => [Used, Finished])
  static rules = rules(this, ({ provide, on }) => [
    provide(File),
    on(Drop).acknowledge(File, () => ({ key: "same", evidence: "ok" })),
  ])
}
class Used extends State.Atomic<Used>()("Used") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
    on(Finish, Finished),
  ])
}
class Finished extends State.Done<Finished>()("Finished") {}
const archive = Statechart.make(Archive, { accepts: [Drop, Finish] })
const parentRules = Rules.of<typeof Parent>()
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [Open, Complete])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = parentRules(this, ({ spawn, on }) => [
    spawn(archive),
    on(archive.Done, Complete),
    on(Finish).send(archive.events.Finish),
  ])
}
class Complete extends State.Done<Complete>()("Complete") {}
const parent = Statechart.make(Parent, { accepts: [Finish] })

const setup = Effect.gen(function* () {
  const store = yield* driverStorage
  const { db } = store
  const { sql } = db
  const expired = yield* Deferred.make<void>()
  const calls: string[] = []
  const binding = File.toLayer(
    File.of({
      acquire: () => Effect.succeed("text"),
      release: () => Effect.void,
      releaseGrant: () => Effect.void,
      prepare: () => Effect.succeed("same"),
      abandon: () => Effect.void,
      settle: ({ _tag }) =>
        Effect.gen(function* () {
          const inside = Option.isSome(yield* Effect.serviceOption(sql.transactionService))
          calls.push(inside ? "transaction/" + _tag : _tag)
          if (_tag === "Expire") yield* Deferred.succeed(expired, undefined)
        }),
    }),
  )
  const jobs = sql<{
    id: string
    chart_name: string
    payload_json: string
    next_deliver_at: number
  }>`SELECT id,chart_name,payload_json,next_deliver_at
    FROM ${db.table("duties")} WHERE kind='Expiry'`
  const retained = sql`SELECT obligation_id FROM ${db.table("provider_obligations")} WHERE kind='Retention'`
  const drained = sql`SELECT id FROM ${db.table("duties")} WHERE kind<>'Expiry'`.pipe(
    Effect.repeat({ until: (rows) => rows.length === 0 }),
  )
  return { store, db, sql, calls, expired, binding, jobs, retained, drained }
})
const save = { Save: () => Effect.succeed({ key: "text" }) }
function repairFrom(payload: string) {
  const { provider, generation }: { provider: string; generation: string } = JSON.parse(payload)
  return { kind: "RepairExpiry", provider, generation } as const
}

for (const state of ["cancelled", "orphaned", "done"]) {
  const prefix = "expire_" + state
  it.effect(
    "expires only the retained child generation after restart with a " + state + " head or job",
    () =>
      Effect.gen(function* () {
        const { db, store, sql, calls, expired, binding, jobs, retained, drained } = yield* setup
        const host = () => layerSingle({ clusterPrefix: prefix + "_c" })
        const install = (delay: number) =>
          Effect.gen(function* () {
            yield* archive
              .register({ activities: save, timers: { Ttl: () => delay } })
              .pipe(Effect.provide(binding))
            yield* parent.register()
            return yield* Engine.StatechartEngine
          })
        yield* TestClock.setTime(0)
        const { child, repair, seq } = yield* Effect.gen(function* () {
          const engine = yield* install(1000)
          yield* engine.start(parent.name, "owner")
          const [job] = yield* jobs.pipe(Effect.repeat({ until: (rows) => !!rows.length }))
          yield* drained
          const [row] = yield* sql<{
            child_instance: string
          }>`SELECT child_instance FROM ${db.table("births")}`
          const child = { chartName: archive.name, instanceId: row!.child_instance }
          if (state === "done") {
            yield* engine.send(parent.name, "owner", Finish.make({}))
            yield* engine.awaitTerminal(parent.name, "owner")
          } else yield* engine.interrupt(parent.name, "owner")
          yield* drained
          const head = yield* store.head(child)
          expect(
            yield* sql`SELECT value_json FROM ${db.table("head_fields")} WHERE chart_name=${archive.name}`,
          ).toContainEqual({ value_json: JSON.stringify(retainedText) })
          expect(head?.status).toBe(state === "done" ? "done" : "cancelled")
          expect(job?.next_deliver_at).toBe(1000)
          expect(calls).toEqual(["Publish"])
          expect(yield* retained).toHaveLength(1)
          if (state === "orphaned") yield* sql`DELETE FROM ${db.table("duties")} WHERE id=${job!.id}`
          return { child, repair: repairFrom(job!.payload_json), seq: head!.seq }
        }).pipe(Effect.provide(host()))
        yield* TestClock.adjust(999)
        yield* Effect.gen(function* () {
          const engine = yield* install(60000)
          const ready = yield* RecoveryReadiness
          yield* ready.awaitReady
          expect(calls).toEqual(["Publish"])
          expect(
            yield* Effect.flip(engine.send(child.chartName, child.instanceId, Drop.make({}))),
          ).toMatchObject({ _tag: "InstanceEnded" })
          yield* TestClock.adjust(1)
          yield* ready.awaitReady
          yield* Deferred.await(expired)
          yield* drained
          const mailbox = yield* Mailbox
          for (let n = 0; n < 2; n++)
            expect((yield* mailbox.request(child, repair)).answer.type).toBe("Stale")
          expect(yield* retained).toHaveLength(0)
          expect(yield* jobs).toHaveLength(0)
          expect(yield* store.head(child)).toMatchObject({
            seq: seq + 1,
            status: state === "done" ? "done" : "cancelled",
          })
        }).pipe(Effect.provide(host()))
        yield* Effect.gen(function* () {
          yield* install(60000)
          yield* (yield* RecoveryReadiness).awaitReady
          expect(calls).toEqual(["Publish", "Expire"])
          expect(yield* retained).toHaveLength(0)
        }).pipe(Effect.provide(host()))
      }).pipe(Effect.provide(database({ prefix, redeliveryWindowMs: 0, stepRetention: 0 }))),
    12000,
  )
}

for (const job of ["scheduled", "missing"]) {
  const prefix = "expire_old_" + job
  it.effect(
    "expires what a child of an earlier release kept after it was cancelled, with its job " + job,
    () =>
      Effect.gen(function* () {
        const { db, store, sql, calls, expired, binding, jobs, retained, drained } = yield* setup
        const handlers = { activities: save, timers: { Ttl: () => 1000 } }
        const register = (release: typeof one) =>
          archive.registration(handlers, version(release)).pipe(Effect.provide(binding))
        const old = yield* register(one)
        const next = yield* register(two)
        const install = (registration: typeof old) =>
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* engine.register(registration)
            yield* parent.register()
            return engine
          })
        const host = () => layerSingle({ clusterPrefix: prefix + "_c", migrationSources: [old] })
        yield* TestClock.setTime(0)
        const child = yield* Effect.gen(function* () {
          yield* (yield* install(old)).start(parent.name, "owner")
          yield* jobs.pipe(Effect.repeat({ until: (rows) => !!rows.length }))
          yield* drained
          const [row] = yield* sql<{
            child_instance: string
          }>`SELECT child_instance FROM ${db.table("births")}`
          return { chartName: archive.name, instanceId: row!.child_instance }
        }).pipe(Effect.provide(host()))
        yield* TestClock.adjust(500)
        yield* Effect.gen(function* () {
          yield* (yield* install(next)).interrupt(parent.name, "owner")
          yield* drained
          const ended = yield* store.head(child)
          expect(ended).toMatchObject({ status: "cancelled" })
          expect(yield* retained).toHaveLength(1)
          if (job === "missing") yield* sql`DELETE FROM ${db.table("duties")} WHERE kind='Expiry'`
          yield* TestClock.adjust(500)
          yield* (yield* RecoveryReadiness).awaitReady
          yield* Deferred.await(expired)
          yield* drained
          expect(calls).toEqual(["Publish", "Expire"])
          expect(yield* retained).toEqual([])
          expect(yield* jobs).toEqual([])
          expect(yield* store.head(child)).toMatchObject({ seq: ended!.seq + 1, status: "cancelled" })
        }).pipe(Effect.provide(host()))
      }).pipe(Effect.provide(database({ prefix, redeliveryWindowMs: 0, stepRetention: 0 }))),
    12000,
  )
}

const Shelf = File.slot("Shelf")
const Read = Activity.make("Read", { input: Schema.Struct({ file: File.Input }), success: Schema.Void })
const vaultRules = Rules.of<typeof Vault>()
class Vault extends State.Atomic<Vault>()("Vault") {
  static rules = vaultRules(this, ({ provide, on }) => [
    provide(File),
    on(Drop).acknowledge(File, () => ({ key: "same", evidence: "ok" })),
  ])
}
const vault = Statechart.make(Vault, { accepts: [Drop] })
const mount = vault.resource(File)
const vaultId = Statechart.id("vault")
const config = { slots: { Shelf: mount.instance(vaultId) } }
const writerRules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writerRules(this, ({ invoke, on }) => [
    invoke(Save).using(Shelf),
    on(Save.Done),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
const readerRules = Rules.of<typeof Reader>()
class Reader extends State.Atomic<Reader>()("Reader") {
  static rules = readerRules(this, ({ invoke, on }) => [
    invoke(Read, () => ({ file: File.acquire("same") })).using(Shelf),
    on(Read.Done),
    on(Read.Error),
  ])
}
const reader = Statechart.make(Reader)

for (const action of ["local", "foreign", "consume"]) {
  const prefix = "retire_" + action
  it.effect(
    "retires expiry on " + action + " settlement and protects the replacement from late alarms",
    () =>
      Effect.gen(function* () {
        const { store, calls, binding, jobs, retained, drained, expired } = yield* setup
        const host = () => layerSingle({ clusterPrefix: prefix + "_c" })
        const local = action === "local"
        const target = { chartName: local ? archive.name : vault.name, instanceId: vaultId }
        const install = Effect.gen(function* () {
          const timers = { Ttl: () => 1000 }
          if (local) yield* archive.register({ activities: save, timers }).pipe(Effect.provide(binding))
          else {
            yield* vault
              .register(
                { timers },
                { access: [mount.authorize({ input: () => true, output: () => true })] },
              )
              .pipe(Effect.provide(binding))
            yield* reader.register({ activities: { Read: () => Effect.void } }, config)
            yield* writer.register({ activities: save }, config)
          }
          return yield* Engine.StatechartEngine
        })
        yield* TestClock.setTime(0)
        const previous = yield* Effect.gen(function* () {
          const engine = yield* install
          yield* engine.start(target.chartName, vaultId)
          if (!local) yield* engine.start(writer.name, "one")
          const [old] = yield* jobs.pipe(Effect.repeat({ until: (rows) => !!rows.length }))
          yield* drained
          expect(old?.chart_name).toBe(local ? archive.name : writer.name)
          if (action === "consume") yield* engine.start(reader.name, "consumer")
          else yield* engine.send(target.chartName, vaultId, Drop.make({}))
          yield* drained
          expect(yield* jobs).toEqual([])
          expect(yield* retained).toEqual([])
          expect(calls).toEqual(["Publish", action === "consume" ? "Consume" : "Acknowledge"])
          yield* TestClock.adjust(500)
          if (!local) {
            yield* engine.start(writer.name, "two")
            yield* drained
            const [newer] = yield* jobs
            expect(newer?.id).not.toBe(old?.id)
            expect(newer?.next_deliver_at).toBe(1500)
          }
          return repairFrom(old!.payload_json)
        }).pipe(Effect.provide(host()))
        yield* Effect.gen(function* () {
          yield* install
          const original = yield* store.head(target)
          yield* TestClock.adjust(500)
          expect((yield* (yield* Mailbox).request(target, previous)).answer.type).toBe("Stale")
          expect((yield* store.head(target))?.seq).toBe(original?.seq)
          expect(yield* jobs).toHaveLength(local ? 0 : 1)
          expect(yield* retained).toHaveLength(local ? 0 : 1)
          expect(calls.filter((tag) => tag === "Expire")).toEqual([])
          if (!local) {
            yield* TestClock.adjust(500)
            yield* Deferred.await(expired)
            yield* drained
            expect(yield* jobs).toHaveLength(0)
            expect(yield* retained).toHaveLength(0)
            expect(calls.filter((tag) => tag === "Expire")).toHaveLength(1)
          }
        }).pipe(Effect.provide(host()))
      }).pipe(Effect.provide(database({ prefix, redeliveryWindowMs: 0, stepRetention: 0 }))),
    12000,
  )
}

class Emptied extends State.Atomic<Emptied>()("Archive") {
  static rules = Rules.of<typeof Emptied>()(this, ({ provide }) => [provide(File)])
}
const emptied = Statechart.make(Emptied)
class Borrowing extends State.Atomic<Borrowing>()("Archive") {
  static rules = Rules.of<typeof Borrowing>()(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Read, () => ({ file: File.acquire("same") })).using(Shelf),
    on(Read.Done),
    on(Read.Error),
  ])
}
const borrowing = Statechart.make(Borrowing)
const clear = Migration.make({
  from: archive,
  to: emptied,
  migrationId: "clear",
  rejection: Schema.Never,
  migrate: (source) =>
    emptied.restore({
      _tag: "Interrupted",
      configuration: [],
      dispositions: [Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File)],
    }),
})
const borrow = Migration.make({
  from: emptied,
  to: borrowing,
  migrationId: "borrow",
  rejection: Schema.Never,
  migrate: (source) =>
    borrowing.restore({
      _tag: "Interrupted",
      configuration: [],
      dispositions: [Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File)],
    }),
})
it.effect(
  "expires a key of an ended machine after a migration that adds a borrowed Resource is refused",
  () =>
    Effect.gen(function* () {
      const { store, calls, binding, jobs, retained, drained, expired } = yield* setup
      const target = { chartName: archive.name, instanceId: "one" }
      const timers = { Ttl: () => 1000 }
      const activities = { Read: () => Effect.void }
      const old = yield* archive.registration({ activities: save, timers }).pipe(Effect.provide(binding))
      const middle = yield* emptied.registration({ timers }).pipe(Effect.provide(binding))
      const latest = yield* borrowing
        .registration({ activities, timers }, config)
        .pipe(Effect.provide(binding))
      const host = (migrationSources: (typeof old)[]) =>
        layerSingle({ clusterPrefix: "emptied_c", migrationSources })
      // A runner that has just started can take the machine over during its migration.
      const taken = {
        while: (error: { readonly _tag: string }) => error._tag === "MigrationSourceChanged",
        times: 20,
      }
      yield* TestClock.setTime(0)
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(old)
        yield* engine.start(target.chartName, "one")
        yield* jobs.pipe(Effect.repeat({ until: (rows) => !!rows.length }))
        yield* drained
        yield* engine.send(target.chartName, "one", Finish.make({}))
        yield* drained
      }).pipe(Effect.provide(host([])))
      // The next runner can reuse this one's Snowflake machine id, so cross a clock tick.
      yield* TestClock.adjust(100)
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).register(middle)
        yield* StatechartMigration.migrate({ declaration: clear, instanceId: "one" }).pipe(
          Effect.retry(taken),
        )
      }).pipe(Effect.provide(host([old])))
      yield* TestClock.adjust(100)
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).register(latest)
        const refused = yield* StatechartMigration.migrate({ declaration: borrow, instanceId: "one" }).pipe(
          Effect.retry(taken),
          Effect.exit,
        )
        expect(Exit.isFailure(refused) && Cause.squash(refused.cause)).toMatchObject({
          _tag: "ResourceRequirementsNotClosed",
        })
        expect(yield* retained).toHaveLength(1)
        yield* TestClock.adjust(800)
        yield* (yield* RecoveryReadiness).awaitReady
        yield* Deferred.await(expired)
        yield* drained
        expect(calls).toEqual(["Publish", "Expire"])
        expect(yield* retained).toEqual([])
        expect(yield* store.head(target)).toMatchObject({ status: "interrupted", incident_id: null })
      }).pipe(Effect.provide(host([middle])))
    }).pipe(Effect.provide(database({ prefix: "emptied" }))),
  12000,
)

it.effect(
  "keeps a mismatched duty recoverable until the provider retires that generation",
  () =>
    Effect.gen(function* () {
      const { db, sql, calls, binding, jobs, retained, drained } = yield* setup
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* vault
        .register({ timers: { Ttl: () => 1000 } }, { access: [mount.authorize({ output: () => true })] })
        .pipe(Effect.provide(binding))
      yield* writer.register({ activities: save }, config)
      yield* TestClock.setTime(0)
      yield* engine.start(vault.name, vaultId)
      yield* engine.start(writer.name, "damaged")
      yield* drained
      const [job] = yield* jobs
      const task: object = JSON.parse(job!.payload_json)
      const damaged = JSON.stringify({ ...task, key: "other" })
      yield* sql`UPDATE ${db.table("duties")} SET payload_json=${damaged} WHERE id=${job!.id}`
      yield* TestClock.adjust(1000)
      const [incident] = yield* ops
        .listParked(writer.name)
        .pipe(Effect.repeat({ until: (r) => !!r.length }))
      expect(incident?.duties).toMatchObject([{ kind: "Expiry", state: "Failed", id: job!.id }])
      expect(yield* retained).toHaveLength(1)
      yield* engine.send(vault.name, vaultId, Drop.make({}))
      yield* drained
      expect(yield* jobs).toHaveLength(0)
      expect(yield* retained).toHaveLength(0)
      expect(yield* ops.listParked(writer.name)).toEqual([])
      expect(calls).toEqual(["Publish", "Acknowledge"])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "badexpiry_c" }).pipe(
          Layer.provideMerge(database({ prefix: "badexpiry" })),
        ),
      ),
    ),
  12000,
)

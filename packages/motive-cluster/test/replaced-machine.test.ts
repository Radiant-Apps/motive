import { expect, it } from "@effect/vitest"
import {
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration as SM,
  openFences,
  type Target,
  type Reserved,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { Mailbox } from "../src/internal.js"
import { layerSingle } from "../src/index.js"

const Add = Schema.TaggedStruct("Add", {})
const Finish = Schema.TaggedStruct("Finish", {})
const Close = Schema.TaggedStruct("Close", {})

const jobRules = Rules.of<typeof Job>()
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Busy, Finished])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = jobRules(this, ({ on }) => [on(Finish, Finished)])
}
class Finished extends State.Done<Finished>()("Finished") {}
const job = Statechart.make(Job, { accepts: [Finish] })

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Compound<Shop>()("Shop") {
  static states = States.make(() => [Open, Quiet, Shut])
}
class Open extends State.Atomic<Open>()("Open", { sales: zero, jobs: zero }) {
  static rules = shopRules(this, ({ on, spawn }) => [
    spawn(job),
    on(job.Done).update(Open, ({ target }) => ({ jobs: target.jobs + 1 })),
    on(Add).update(Open, ({ target }) => ({ sales: target.sales + 1 })),
    on(Finish).send(job.events.Finish, () => ({})),
    on(Close, Shut),
  ])
}
class Quiet extends State.Atomic<Quiet>()("Quiet", { sales: zero }) {}
class Shut extends State.Done<Shut>()("Shut") {}
const shop = Statechart.make(Shop, { accepts: [Add, Finish, Close] })
const who = { chartName: shop.name, instanceId: "one" }

const phase =
  (name: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.timeoutOrElse(effect, {
      duration: "8 seconds",
      orElse: () => Effect.die(new Error("Timed out waiting for " + name)),
    })

const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  Effect.repeat(read, { until, schedule: Schedule.spaced("10 millis") })

/** A shop whose job is running, and the two migrations that a test can hold in their callback. */
const setup = (mode: "migrate" | "migrateTree", target = who) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const { db } = store
    yield* job.register()
    yield* shop.register()
    const children = db.sql<{
      child_chart: string
      child_instance: string
    }>`SELECT child_chart,child_instance FROM ${db.table("births")}`
    /** Both starts of the shop have made the same number of steps. */
    const open = Effect.gen(function* () {
      yield* engine.start(target.chartName, target.instanceId)
      yield* engine.send(target.chartName, target.instanceId, Add.make({}))
      const [birth] = yield* children
      const child: Target = { chartName: birth!.child_chart, instanceId: birth!.child_instance }
      yield* eventually(store.head(child), (head) => head?.status === "running").pipe(
        phase("the child to start"),
      )
      yield* eventually(store.duties.list(target), (duties) => duties.length === 0).pipe(
        phase("the birth acknowledgement"),
      )
      return { child, head: (yield* store.head(target))! }
    })
    const upgrade = (choice: "keep" | "cancel", meanwhile: Effect.Effect<unknown>) => {
      const declaration = Migration.make({
        from: shop,
        to: shop,
        migrationId: "tidy",
        rejection: Schema.Never,
        migrate: (source) =>
          Effect.gen(function* () {
            yield* meanwhile
            const { sales, jobs } = Option.getOrThrow(source.snapshot.at(Open))
            const work = Option.getOrThrow(source.child(job))
            return yield* choice === "keep"
              ? shop.restore({
                  _tag: "Running",
                  configuration: [new Shop(), new Open({ sales, jobs })],
                  dispositions: [Migration.retain(work, job)],
                })
              : shop.restore({
                  _tag: "Running",
                  configuration: [new Shop(), new Quiet({ sales })],
                  dispositions: [Migration.cancel(work)],
                })
          }),
      })
      return mode === "migrate"
        ? Effect.asVoid(SM.migrate({ declaration, instanceId: target.instanceId }))
        : Effect.asVoid(SM.migrateTree({ declaration, rootId: target.instanceId, child: SM.noChildren }))
    }
    /** Start a migration and stop inside its callback. */
    const hold = (choice: "keep" | "cancel") =>
      Effect.gen(function* () {
        const [entered, resume] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        let calls = 0
        const pause = Effect.suspend(() => {
          calls++
          return Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(resume))
        })
        const fiber = yield* Effect.forkChild(Effect.result(upgrade(choice, pause)))
        yield* Deferred.await(entered).pipe(phase("migration preparation"))
        return {
          calls: () => calls,
          finish: Effect.andThen(Deferred.succeed(resume, undefined), Fiber.join(fiber)).pipe(
            phase("migration publication"),
          ),
        }
      })
    /** Somebody takes the migration for lost, ends the shop and opens a new one at its address. */
    const replace = Effect.gen(function* () {
      expect(yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })).toHaveLength(1)
      yield* engine.send(target.chartName, target.instanceId, Close.make({}))
      yield* Purge.purgeEndedTree(db, target).pipe(
        Effect.retry({ times: 500, schedule: Schedule.spaced("10 millis") }),
      )
      return yield* open
    })
    return { engine, store, open, upgrade, hold, replace }
  })
const run = <E>(prefix: string, body: Effect.Effect<void, E, Layer.Success<ReturnType<typeof host>>>) =>
  body.pipe(Effect.provide(host(prefix)), Effect.timeout("15 seconds"))
const host = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix })))

for (const mode of ["migrate", "migrateTree"] as const) {
  for (const choice of ["keep", "cancel"] as const)
    it.live(
      `${mode} that was given up does not change a new machine at the same address, even if it would ${choice} its child`,
      () =>
        run(
          `given_up_${choice}_${mode}`,
          Effect.gen(function* () {
            const { engine, store, open, hold, replace } = yield* setup(mode)
            const first = yield* open
            const old = yield* hold(choice)
            const next = yield* replace
            expect(next.child).not.toEqual(first.child)
            expect(next.head.seq).toBe(first.head.seq)
            const current = yield* hold("keep")
            const given = yield* old.finish
            const fences = yield* openFences(store.db, [who])
            const child = yield* store.head(next.child)
            const kept = yield* current.finish
            expect({
              given: given._tag === "Failure" ? given.failure : given._tag,
              fences: fences.length,
              child: child?.status,
              kept: kept._tag === "Failure" ? kept.failure : kept._tag,
            }).toMatchObject({
              given:
                choice === "keep"
                  ? { _tag: "MigrationSourceChanged" }
                  : { _tag: "StorageError", operation: "ChildMigrationAcknowledgementMismatch" },
              fences: 1,
              child: "running",
              kept: "Success",
            })
            yield* engine.send(who.chartName, who.instanceId, Finish.make({}))
            const last = yield* eventually(engine.snapshot(who.chartName, who.instanceId), (snapshot) =>
              Option.exists(snapshot.at(Open), ({ jobs }) => jobs > 0),
            )
            expect(last.at(Open)).toMatchObject({ value: { sales: 1, jobs: 1 } })
          }),
        ),
      20000,
    )
}

type ShopFixture = Effect.Success<ReturnType<typeof setup>>

function verify(
  fixture: ShopFixture,
  target: Target,
  before: Effect.Success<ShopFixture["open"]>,
  choice: "keep" | "cancel",
) {
  return Effect.gen(function* () {
    const { store, engine } = fixture
    const { head, child } = before
    const { db } = store
    const seq = head.seq + 1
    const after = yield* store.head(target)
    expect(after).toMatchObject({ start_id: head.start_id, seq })
    expect(after?.epoch).toBeGreaterThan(head.epoch)
    expect(
      yield* db.sql`SELECT chart_name,instance_id,migration_id,source_seq,target_seq
      FROM ${db.table("migration_receipts")}`,
    ).toEqual([
      {
        chart_name: target.chartName,
        instance_id: target.instanceId,
        migration_id: "tidy",
        source_seq: head.seq,
        target_seq: seq,
      },
    ])
    expect(yield* openFences(db, [target, child])).toEqual([])
    const frame = yield* engine.snapshot(target.chartName, target.instanceId)
    expect(frame.children.map(Identity.child)).toEqual(choice === "keep" ? [child.instanceId] : [])
    expect((yield* store.head(child))?.status).toBe(choice === "keep" ? "running" : "cancelled")
  })
}

for (const choice of ["keep", "cancel"] as const) {
  const prefix = "taken_" + choice
  it.live(
    `migrateTree prepares again after the epoch changes while planning to ${choice} a child`,
    () =>
      Effect.gen(function* () {
        // A bare reservation changes the epoch without installing a grant. Shut
        // down the owner first so a live Perform cannot race it and restart.
        const before = yield* Effect.gen(function* () {
          const fixture = yield* setup("migrateTree")
          const started = yield* fixture.open
          const { sql } = fixture.store.db
          yield* eventually(
            sql`SELECT 1 FROM ${sql(prefix + "_c_messages")} WHERE processed=false`,
            (rows) => !rows.length,
          ).pipe(phase("the original mailbox to drain"))
          return started
        }).pipe(
          Effect.scoped,
          Effect.provide(layerSingle({ clusterPrefix: prefix + "_c" }), { local: true }),
        )
        const installed: Reserved[] = []
        yield* Effect.gen(function* () {
          const fixture = yield* setup("migrateTree")
          const pending = yield* fixture.hold(choice)
          expect(installed).toEqual([])
          const changed = yield* fixture.store.reserve(who)
          expect(changed.epoch).toBe(before.head.epoch + 1)
          expect(yield* pending.finish).toMatchObject({ _tag: "Success" })
          expect(pending.calls()).toBe(2)
          yield* verify(fixture, who, before, choice)
        }).pipe(
          Effect.scoped,
          Effect.provide(
            layerSingle({
              clusterPrefix: prefix + "_c",
              onGrant: (grant) =>
                Effect.sync(() => {
                  if (grant.chartName === shop.name) installed.push(grant)
                }),
            }),
            { local: true },
          ),
        )
      }).pipe(Effect.provide(database({ prefix }))),
    30000,
  )

  it.runIf(postgres)(
    `migrateTree goes on after another runner takes over the machine whose child it will ${choice}`,
    () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const prefix = "handoff_" + choice
            const server = (port: number) =>
              Effect.gen(function* () {
                const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
                const grants: Reserved[] = []
                const context = yield* layerSingle({
                  clusterPrefix: prefix + "_c",
                  runnerStorage: "sql",
                  shardingConfig: {
                    runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                    refreshAssignmentsInterval: "100 millis",
                  },
                  onGrant: (grant) =>
                    Effect.sync(() => {
                      grants.push(grant)
                    }),
                }).pipe(Layer.provideMerge(database({ prefix })), Layer.buildWithScope(scope))
                const sharding = Context.get(context, Sharding.Sharding)
                return {
                  context,
                  grants,
                  stop: Scope.close(scope, Exit.void),
                  holds: (id: string) =>
                    sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
                }
              })
            const next = yield* server(34511)
            const owner = yield* server(34512)
            const ids = Array.from({ length: 40 }, (_, n) => "shop-" + n)
            const id = yield* eventually(
              Effect.sync(() => ids.find((id) => owner.holds(id) && !next.holds(id))),
              (id) => !!id,
            ).pipe(phase("the first owner to acquire a shard"))
            const target = { chartName: shop.name, instanceId: id! }
            const first = yield* setup("migrateTree", target).pipe(Effect.provideContext(owner.context))
            const second = yield* setup("migrateTree", target).pipe(Effect.provideContext(next.context))
            const before = yield* first.open.pipe(phase("the shop and child to open"))
            const original = { ...target, epoch: before.head.epoch, startId: before.head.start_id }
            expect(owner.grants).toContainEqual(original)
            const pending = yield* second.hold(choice).pipe(Effect.provideContext(next.context))
            yield* owner.stop.pipe(phase("the first owner to shut down"))
            yield* eventually(
              Effect.sync(() => next.holds(id!)),
              Boolean,
            ).pipe(phase("the shard handoff"))
            yield* Context.get(next.context, Mailbox).wake(target)
            const successor = yield* eventually(
              Effect.sync(() =>
                next.grants.find(
                  (grant) => grant.chartName === target.chartName && grant.instanceId === target.instanceId,
                ),
              ),
              Boolean,
            ).pipe(phase("the successor to install its grant"))
            expect(successor).toEqual({ ...original, epoch: original.epoch + 1 })
            expect(yield* second.store.head(target)).toMatchObject({
              epoch: successor!.epoch,
              seq: before.head.seq,
            })
            expect(yield* pending.finish).toMatchObject({ _tag: "Success" })
            expect(pending.calls()).toBe(2)
            yield* verify(second, target, before, choice)
          }),
        ),
      ),
    45000,
  )
}

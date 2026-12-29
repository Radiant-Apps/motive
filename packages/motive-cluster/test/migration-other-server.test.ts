import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope } from "effect"
import { EntityId, MessageStorage, RunnerAddress, Sharding } from "effect/cluster"
import { Activity, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  openFences,
  StatechartMigration,
  StatechartStorage,
  driver as storageDriver,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"

const Work = Activity.make("Work", { success: Schema.Void })
class Hand extends State.Compound<Hand>()("Hand") {
  static states = States.make(() => [HandBusy, HandIdle])
}
class HandBusy extends State.Atomic<HandBusy>()("Busy") {
  static rules = Rules.of<typeof Hand>()(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done),
    on(Work.Error),
  ])
}
class HandIdle extends State.Atomic<HandIdle>()("Idle") {}
const hand = Statechart.make(Hand)
class Crew extends State.Compound<Crew>()("Crew") {
  static states = States.make(() => [CrewBusy, CrewIdle])
}
class CrewBusy extends State.Atomic<CrewBusy>()("Busy") {
  static rules = Rules.of<typeof Crew>()(this, ({ invoke, on, spawn }) => [
    invoke(Work),
    on(Work.Done),
    on(Work.Error),
    spawn(hand),
  ])
}
class CrewIdle extends State.Atomic<CrewIdle>()("Idle") {}
const crew = Statechart.make(Crew)

/** Stop an Activity. */
const stopHand = Migration.make({
  from: hand,
  to: hand,
  migrationId: "rest",
  rejection: Schema.Never,
  migrate: (source) =>
    hand.restore({
      _tag: "Running",
      configuration: [new Hand(), new HandIdle()],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Work)))],
    }),
})
/** The same migration, now keeping the Activity. `gate` runs while the machine is reserved. */
const keepHand = (gate: Effect.Effect<void>) =>
  Migration.make({
    from: hand,
    to: hand,
    migrationId: "rest",
    rejection: Schema.Never,
    migrate: (source) =>
      Effect.andThen(
        gate,
        hand.restore({
          _tag: "Running",
          configuration: [new Hand(), new HandBusy()],
          dispositions: [Migration.retain(Option.getOrThrow(source.activity(Work)), Work)],
        }),
      ),
  })
/** Stop an Activity and a child. `gate` runs while the machine is reserved. */
const stopCrew = (gate: Effect.Effect<unknown> = Effect.void) =>
  Migration.make({
    from: crew,
    to: crew,
    migrationId: "rest",
    rejection: Schema.Never,
    migrate: (source) =>
      Effect.andThen(
        gate,
        crew.restore({
          _tag: "Running",
          configuration: [new Crew(), new CrewIdle()],
          dispositions: [
            Migration.cancel(Option.getOrThrow(source.activity(Work))),
            Migration.cancel(Option.getOrThrow(source.child(hand))),
          ],
        }),
      ),
  })

/** The handlers of all servers in one test. */
const handlers = () => {
  const work = { running: 0, started: 0, cleanUp: Effect.void as Effect.Effect<void> }
  const activities = {
    Work: Work.of(() =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          work.running++
          work.started++
        }),
        () => Effect.never,
        () =>
          Effect.andThen(
            Effect.suspend(() => work.cleanUp),
            Effect.sync(() => {
              work.running--
            }),
          ),
      ),
    ),
  }
  return { work, activities }
}
const eventually = <E>(ready: Effect.Effect<boolean, E>) =>
  ready.pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("25 millis") }),
    Effect.timeout("15 seconds"),
  )
const until = (ready: () => boolean) => eventually(Effect.sync(ready))
/** Two servers with the same charts on one database. `before` runs on server B while it
 * is alone, and `setup` makes the handlers of server A. */
const servers = (
  prefix: string,
  port: number,
  before: (engine: Engine.Driver) => Effect.Effect<unknown, Engine.Fault> = () => Effect.void,
  setup: Effect.Effect<void> = Effect.void,
) =>
  Effect.gen(function* () {
    const { work, activities } = handlers()
    const server = (port: number, setup: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
        const options: Options = {
          clusterPrefix: prefix + "_c",
          runnerStorage: "sql",
          recoveryIntervalMillis: 250,
          shardingConfig: {
            runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
            refreshAssignmentsInterval: "100 millis",
          },
        }
        const context = yield* layerSingle(options).pipe(
          Layer.provideMerge(database({ prefix })),
          Layer.buildWithScope(scope),
        )
        yield* Effect.provideContext(crew.register(Effect.as(setup, { activities })), context)
        yield* Effect.provideContext(hand.register(Effect.as(setup, { activities })), context)
        const sharding = Context.get(context, Sharding.Sharding)
        return {
          context,
          shutdown: sharding.isShutdown,
          engine: Context.get(context, Engine.StatechartEngine),
          messages: Context.get(context, MessageStorage.MessageStorage),
          holds: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
          stop: Scope.close(scope, Exit.void),
        }
      })
    // Server A comes second, so what it has it keeps.
    const b = yield* server(port + 1, Effect.void)
    yield* before(b.engine)
    const a = yield* server(port, setup)
    const ids = Array.from({ length: 40 }, (_, i) => "m" + i)
    yield* until(() => ids.filter(a.holds).length >= 6 && ids.some(b.holds))
    const { db } = storageDriver(Context.get(b.context, StatechartStorage).db)
    return {
      a,
      b,
      db,
      work,
      /** Machines that server A has. */
      onA: ids.filter(a.holds),
      /** Start a machine and wait for its handler. */
      start: (id: string) =>
        Effect.andThen(
          a.engine.start(hand.name, id),
          until(() => work.running === 1),
        ),
      /** The stored requests to stop work that nobody has answered. */
      open: db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")} WHERE tag='Quiesce' AND processed=false`,
    }
  })

// Servers share a PostgreSQL database. SQLite is for one at a time.
if (postgres) {
  it.live(
    "a migration stops work on the server that has the machine",
    () =>
      Effect.gen(function* () {
        const { a, b, db, onA, start, work } = yield* servers("stop_elsewhere", 34461)
        const [one, two] = onA as [string, string]
        yield* start(one)
        expect(
          yield* StatechartMigration.migrate({ instanceId: one, declaration: stopHand }).pipe(
            Effect.provideContext(b.context),
            Effect.timeout("10 seconds"),
          ),
        ).toMatchObject({ _tag: "Migrated" })
        expect(work.running).toBe(0)
        yield* a.engine.start(crew.name, two)
        yield* until(() => work.running === 2)
        // Let the server migrate that does not have the child.
        const [child] = yield* db.sql<{ id: string }>`SELECT instance_id AS id
          FROM ${db.table("heads")} WHERE chart_name=${hand.name} AND instance_id<>${one}`
        const other = a.holds(child!.id) ? b : a
        expect(
          yield* StatechartMigration.migrate({ instanceId: two, declaration: stopCrew() }).pipe(
            Effect.provideContext(other.context),
            Effect.timeout("10 seconds"),
          ),
        ).toMatchObject({ _tag: "Migrated" })
        expect(work.running).toBe(0)
      }),
    60_000,
  )

  it.live(
    "a migration does not wait for the setup of the machine on another server",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 40 }, (_, i) => "m" + i)
        const { b, db, onA, work } = yield* servers(
          "stop_setup",
          34469,
          (engine) => Effect.forEach(ids, (id) => engine.start(hand.name, id), { concurrency: 8 }),
          Effect.never,
        )
        // Server A has these machines now, and cannot run their work.
        yield* until(() => work.running === ids.length - onA.length)
        const [id] = onA as [string]
        const migrate = StatechartMigration.migrate({ instanceId: id, declaration: stopHand }).pipe(
          Effect.retry({
            while: (error) => error._tag === "MigrationSourceChanged",
            schedule: Schedule.spaced("50 millis"),
          }),
          Effect.provideContext(b.context),
          Effect.timeout("10 seconds"),
        )
        expect(yield* migrate).toMatchObject({ _tag: "Migrated" })
        expect(yield* db.sql`SELECT 1 FROM ${db.table("duties")} WHERE instance_id=${id}`).toEqual([])
        expect([work.running, work.started]).toEqual([ids.length - onA.length, ids.length])
      }),
    60_000,
  )

  it.live(
    "a migration goes on when the server that cleans up stops and another one takes over",
    () =>
      Effect.gen(function* () {
        const { a, b, db, onA, start, work, open } = yield* servers("stop_moved", 34463)
        const [id] = onA as [string]
        yield* start(id)
        const clean = yield* Deferred.make<void>()
        const cleaning = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(clean, undefined))
        work.cleanUp = Effect.andThen(Deferred.succeed(cleaning, undefined), Deferred.await(clean))
        const migration = yield* StatechartMigration.migrate({
          instanceId: id,
          declaration: stopHand,
        }).pipe(Effect.provideContext(b.context), Effect.forkChild)
        // Server A cleans up, and has not answered yet.
        yield* Deferred.await(cleaning).pipe(Effect.timeout("10 seconds"))
        const stopped = yield* Effect.forkChild(a.stop)
        yield* Effect.gen(function* () {
          yield* eventually(a.shutdown)
          expect(yield* open).toHaveLength(1)
          expect(work.running).toBe(1)
        }).pipe(Effect.ensuring(Deferred.succeed(clean, undefined)))
        yield* Fiber.join(stopped)
        yield* until(() => b.holds(id))
        expect(yield* Fiber.join(migration).pipe(Effect.timeout("10 seconds"))).toMatchObject({
          _tag: "Migrated",
        })
        expect([work.running, work.started]).toEqual([0, 1])
        expect(yield* db.sql`SELECT 1 FROM ${db.table("duties")}`).toEqual([])
      }),
    60_000,
  )

  for (const [ending, tries] of [
    ["is over", 0],
    ["has begun again and keeps its work", 1],
  ] as const)
    it.live(
      "a request to stop work arrives after its migration " + ending,
      () =>
        Effect.gen(function* () {
          const { a, b, db, onA, open, start, work } = yield* servers(
            "stop_late_" + tries,
            34465 + 2 * tries,
          )
          const [id] = onA as [string]
          const read = a.messages.unprocessedMessages
          const save = b.messages.saveEnvelope
          const hold = (now: boolean) =>
            Object.assign(a.messages, { unprocessedMessages: now ? () => Effect.succeed([]) : read })
          yield* start(id)
          // Server A reads nothing for now. Server B asks it to stop the work, and dies.
          hold(true)
          Object.assign(b.messages, { saveEnvelope: () => Effect.void })
          const migration = yield* StatechartMigration.migrate({
            instanceId: id,
            declaration: stopHand,
          }).pipe(Effect.provideContext(b.context), Effect.forkChild)
          yield* eventually(Effect.map(open, (rows) => rows.length > 0))
          yield* Fiber.interrupt(migration)
          Object.assign(b.messages, { saveEnvelope: save })
          expect(yield* open).toHaveLength(1)
          expect(yield* openFences(db, [{ chartName: hand.name, instanceId: id }])).toEqual([])
          const deliver = Effect.suspend(() => {
            hold(false)
            return eventually(Effect.map(open, (rows) => !rows.length))
          })
          if (tries) {
            // It is the same step and the same migration, so the request still fits.
            expect(
              yield* StatechartMigration.migrate({
                instanceId: id,
                declaration: keepHand(Effect.orDie(deliver)),
              }).pipe(Effect.provideContext(b.context)),
            ).toMatchObject({ _tag: "Migrated" })
            yield* until(() => work.running === 1)
          } else yield* deliver
          expect([work.running, work.started]).toEqual([1, 1 + tries])
        }),
      60_000,
    )
}

/** One server that has a machine with a running handler. */
const single = (prefix: string) =>
  Effect.provide(
    layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
  )
it.live("a migration that is aborted before it cancels a child fails as an aborted one", () =>
  Effect.gen(function* () {
    const { work, activities } = handlers()
    yield* hand.register({ activities })
    yield* crew.register({ activities })
    const store = yield* driverStorage
    yield* (yield* Engine.StatechartEngine).start(crew.name, "one")
    yield* until(() => work.running === 2)
    const root = { chartName: crew.name, instanceId: "one" }
    const { seq } = (yield* store.head(root))!
    const epoch = StatechartMigration.deriveEpoch({ root, sourceSeq: seq, migrationId: "rest" })
    const abort = StatechartMigration.abort({ epoch }).pipe(
      Effect.provideService(StatechartStorage, storageService(store)),
      Effect.orDie,
    )
    const migrate = StatechartMigration.migrate({ instanceId: "one", declaration: stopCrew(abort) })
    expect(yield* Effect.flip(migrate)).toEqual(new StatechartMigration.StaleMigrationEpoch(root))
    expect([work.running, work.started]).toEqual([2, 2])
  }).pipe(single("stop_aborted")),
)

it.live("a migration reports the database if that refuses the request to stop work", () =>
  Effect.gen(function* () {
    const { work, activities } = handlers()
    yield* hand.register({ activities })
    const { db } = yield* driverStorage
    const { sql } = db
    yield* (yield* Engine.StatechartEngine).start(hand.name, "one")
    yield* until(() => work.running === 1)
    const on = sql`BEFORE INSERT ON ${sql("stop_unsaved_c_messages")}`
    if (db.pg) {
      yield* sql`CREATE FUNCTION stop_unsaved() RETURNS trigger AS ${sql.literal(
        "$$ BEGIN RAISE EXCEPTION 'refused'; END $$",
      )} LANGUAGE plpgsql`
      yield* sql`CREATE TRIGGER stop_unsaved ${on} FOR EACH ROW WHEN (NEW.tag='Quiesce') EXECUTE FUNCTION stop_unsaved()`
    } else
      yield* sql`CREATE TRIGGER stop_unsaved ${on} WHEN NEW.tag='Quiesce' BEGIN SELECT RAISE(ABORT,'refused'); END`
    const migrate = StatechartMigration.migrate({ instanceId: "one", declaration: stopHand })
    expect(yield* Effect.flip(migrate)).toMatchObject({ _tag: "StorageError" })
    expect([work.running, work.started]).toEqual([1, 1])
  }).pipe(single("stop_unsaved")),
)

it.live("a migration in an open transaction asks nobody to stop work", () =>
  Effect.gen(function* () {
    const { work, activities } = handlers()
    yield* hand.register({ activities })
    const { db } = yield* driverStorage
    const migrate = StatechartMigration.migrate({ instanceId: "one", declaration: stopHand })
    yield* (yield* Engine.StatechartEngine).start(hand.name, "one")
    yield* until(() => work.running === 1)
    // Another server could not read the request before the end of the transaction.
    expect(yield* Effect.flip(db.sql.withTransaction(migrate))).toMatchObject({
      _tag: "RequestRoutingUnavailable",
      operation: "AwaitedPeerMailboxQuiesceDuringTransaction",
    })
    expect([work.running, work.started]).toEqual([1, 1])
    expect(yield* migrate).toMatchObject({ _tag: "Migrated" })
    expect(work.running).toBe(0)
  }).pipe(single("stop_inside")),
)

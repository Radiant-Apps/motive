import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { Entity, EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { SqlError } from "effect/sql"
import { Activity, Migration, Resource, Retry, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, type Database, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Poke = Schema.TaggedStruct("Poke", {})
const Note = Schema.TaggedStruct("Note", {})
const Again = Retry.make("Again")
const Receipt = Resource.make("Receipt", { key: Schema.String, resource: Schema.String })
const Pay = Activity.make("Pay", {
  success: Schema.Struct({ receipt: Receipt.Output }),
  error: Schema.String,
  sends: [Note],
})
const rules = Rules.of<typeof Payment>()
class Payment extends State.Atomic<Payment>()("Payment", {
  paid: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Receipt),
    invoke(Pay).retry(Again),
    on(Pay.Done).update(Payment, ({ state }) => ({ paid: state.paid + 1 })),
    on(Pay.Error),
    on(Poke),
    on(Note),
  ])
}
const payment = Statechart.make(Payment, { accepts: [Poke] })

const Quick = Activity.make("Quick", { success: Schema.Void, sends: [Note] })
const jobRules = Rules.of<typeof Job>()
class Job extends State.Atomic<Job>()("Job", {
  done: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = jobRules(this, ({ invoke, on }) => [
    invoke(Quick),
    on(Quick.Done).update(Job, ({ state }) => ({ done: state.done + 1 })),
    on(Poke),
    on(Note),
  ])
}
const job = Statechart.make(Job, { accepts: [Poke] })
const cancel = Migration.make({
  from: job,
  to: job,
  migrationId: "cancel-quick",
  rejection: Schema.Never,
  migrate: (source) =>
    job.restore({
      _tag: "Running",
      configuration: [new Job({ done: 10 })],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Quick)))],
    }),
})

const live = (prefix: string, options: Options = {}, file?: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", ...options }).pipe(
    Layer.provideMerge(database({ prefix }, file)),
  )
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
type Transaction = Database["sql"]["withTransaction"]
/** Change how the machines' own transactions run. */
const intercept = (
  db: Database,
  around: <A, E, R>(
    id: string,
    body: Effect.Effect<A, E, R>,
    run: Transaction,
  ) => Effect.Effect<A, E | SqlError.SqlError, R>,
) => {
  const client: { -readonly [K in keyof typeof db.sql]: (typeof db.sql)[K] } = db.sql
  const { withTransaction } = client
  client.withTransaction = (body) =>
    Effect.flatMap(Effect.serviceOption(Entity.CurrentAddress), (address) =>
      Option.isNone(address)
        ? withTransaction(body)
        : around(String(address.value.entityId), body, withTransaction),
    )
}
/** Fail this machine's next step just before it is committed. */
const failNextStep = (db: Database, id: string, how: Effect.Effect<unknown, SqlError.SqlError>) =>
  Effect.gen(function* () {
    const { sql } = db
    const saved = Effect.map(
      sql<{ seq: number }>`SELECT seq FROM ${db.table("heads")} WHERE instance_id=${id}`,
      ([head]) => head!.seq,
    )
    const before = yield* saved
    const failed = yield* Deferred.make<void>()
    const fail = Effect.gen(function* () {
      if (Deferred.isDoneUnsafe(failed) || (yield* saved) === before) return
      yield* Deferred.succeed(failed, undefined)
      yield* how
    })
    intercept(db, (machine, body, run) => run(machine === id ? Effect.tap(body, fail) : body))
    return failed
  })
/** The runner does not repeat a step whose data is refused, so its machine
 * restarts. This one saves another step twice. */
const refused = (db: Database) =>
  db.sql`INSERT INTO ${db.table("steps")} SELECT * FROM ${db.table("steps")} LIMIT 1`
/** The machine, its neighbours and new machines all still answer. */
const answers = (chart: string, id: string, next: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.send(chart, id, Poke.make({}))
    yield* engine.send(chart, "other", Poke.make({}))
    yield* engine.start(chart, next)
  }).pipe(Effect.timeout("10 seconds"))

it.live(
  "retains the original Activity arming through a retry wait with both other floors at zero",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const target = { chartName: payment.name, instanceId: "waiting" }
      yield* payment
        .register({
          activities: { Pay: () => Effect.fail("busy") },
          retries: { Again: () => Schedule.spaced("1 hour") },
        })
        .pipe(
          Effect.provide(
            Receipt.toLayer(
              Receipt.of({
                prepare: () => Effect.succeed("key"),
                abandon: () => Effect.void,
                settle: () => Effect.void,
              }),
            ),
          ),
        )
      yield* engine.start(payment.name, target.instanceId)
      yield* until(engine.snapshot(payment.name, target.instanceId), (s) =>
        s.activities.some((a) => a.status === "Retrying"),
      )
      yield* engine.send(payment.name, target.instanceId, Poke.make({}))
      const steps = yield* store.inspect.steps(target)
      expect(steps.map((s) => s.seq)).toEqual([1, 2, 3])
      yield* engine.interrupt(payment.name, target.instanceId)
      expect(yield* store.inspect.steps(target)).toEqual([])
      expect((yield* store.head(target))?.status).toBe("interrupted")
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "retry_floor_c" }).pipe(
          Layer.provideMerge(database({ prefix: "retry_floor", stepRetention: 0, redeliveryWindowMs: 0 })),
        ),
      ),
    ),
  20000,
)

for (const name of ["success", "retry"] as const)
  it.live(
    "saves an Activity's " + name + " once when its step is refused, and keeps every machine going",
    () =>
      Effect.gen(function* () {
        const { db } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        const finish = yield* Deferred.make<void>()
        const keys: string[] = []
        const calls: string[] = []
        yield* payment
          .register({
            activities: {
              Pay: ({ idempotencyKey, meta }) =>
                Effect.gen(function* () {
                  if (meta.instanceId !== "one") return yield* Effect.never
                  keys.push(idempotencyKey)
                  yield* Deferred.await(finish)
                  if (name === "retry" && keys.length < 3) return yield* Effect.fail("busy")
                  return { receipt: "text" }
                }),
            },
            retries: { Again: () => Schedule.spaced(50) },
          })
          .pipe(
            Effect.provide(
              Receipt.toLayer(
                Receipt.of({
                  prepare: () => Effect.succeed("key"),
                  abandon: () => Effect.sync(() => calls.push("abandon")),
                  settle: ({ _tag }) => Effect.sync(() => calls.push(_tag)),
                }),
              ),
            ),
          )
        yield* engine.start(payment.name, "other")
        yield* engine.start(payment.name, "one")
        yield* until(
          Effect.sync(() => keys.length),
          (n) => n === 1,
        )
        const lost = yield* failNextStep(db, "one", refused(db))
        yield* Deferred.succeed(finish, undefined)
        yield* Deferred.await(lost)
        yield* answers(payment.name, "one", "new")
        const paid = Effect.map(
          engine.snapshot(payment.name, "one"),
          (frame) => Option.getOrThrow(frame.at(Payment)).paid,
        )
        yield* until(paid, (n) => n > 0)
        yield* answers(payment.name, "one", "newer")
        expect(yield* paid).toBe(1)
        expect(calls).toEqual(["Publish"])
        // The handler can run again, as after any restart, with the same key.
        expect(new Set(keys).size).toBe(1)
      }).pipe(Effect.provide(live("restart_" + name))),
    30000,
  )

it.live(
  "restarts a machine whose Activity reports something while it is being stopped",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const started = yield* Deferred.make<void>()
      let runs = 0
      yield* job.register({
        activities: {
          Quick: ({ send, meta }) =>
            Effect.gen(function* () {
              if (meta.instanceId !== "one" || ++runs > 1) return
              yield* Deferred.succeed(started, undefined)
              return yield* Effect.never
            }).pipe(Effect.onInterrupt(() => Effect.ignore(send(Note.make({}))))),
        },
      })
      yield* engine.start(job.name, "other")
      yield* engine.start(job.name, "one")
      yield* Deferred.await(started)
      const failed = yield* failNextStep(db, "one", refused(db))
      yield* engine.send(job.name, "one", Poke.make({}), { discard: true })
      yield* Deferred.await(failed)
      yield* answers(job.name, "one", "new")
      yield* until(engine.snapshot(job.name, "one"), (frame) => Option.getOrThrow(frame.at(Job)).done === 1)
    }).pipe(Effect.provide(live("restart_cleanup"))),
  30000,
)

/** Hold the transactions of these machines before they begin. */
const hold = (db: Database, ids: readonly string[]) =>
  Effect.gen(function* () {
    const open = yield* Deferred.make<void>()
    const held = new Set<string>()
    intercept(db, (id, body, run) =>
      Effect.suspend(() => {
        if (!ids.includes(id)) return run(body)
        held.add(id)
        return Effect.andThen(Deferred.await(open), run(body))
      }),
    )
    return {
      busy: until(
        Effect.sync(() => held.size),
        (n) => n === ids.length,
      ),
      release: Deferred.succeed(open, undefined),
    }
  })

it.live(
  "migrates a machine whose Activity is waiting for it to save a result",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const finish = yield* Deferred.make<void>()
      yield* job.register({ activities: { Quick: () => Deferred.await(finish) } })
      yield* engine.start(job.name, "other")
      yield* engine.start(job.name, "one")
      const { busy, release } = yield* hold(db, ["one"])
      yield* engine.send(job.name, "one", Poke.make({}), { discard: true })
      yield* busy
      const moving = yield* Effect.forkChild(
        StatechartMigration.migrate({ declaration: cancel, instanceId: "one" }),
      )
      // The migration asks the machine to stop its work, then the result arrives.
      yield* Effect.sleep("300 millis")
      yield* Deferred.succeed(finish, undefined)
      yield* Effect.sleep("300 millis")
      yield* release
      yield* Fiber.join(moving).pipe(Effect.timeout("10 seconds"))
      yield* answers(job.name, "one", "new")
      expect(Option.getOrThrow((yield* engine.snapshot(job.name, "one")).at(Job)).done).toBe(10)
    }).pipe(Effect.provide(live("restart_migrate"))),
  30000,
)

it.live(
  "hands a machine to another runner while its Activity is saving a result",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-handoff-"))),
      (dir) => {
        const runner = (port: number) =>
          live(
            "restart_move",
            {
              runnerStorage: "sql",
              shardingConfig: {
                runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                refreshAssignmentsInterval: "100 millis",
              },
            },
            join(dir, "move.sqlite"),
          )
        const ids = Array.from({ length: 8 }, (_, i) => "machine-" + i)
        return Effect.gen(function* () {
          const { db } = yield* driverStorage
          const engine = yield* Engine.StatechartEngine
          const sharding = yield* Sharding.Sharding
          const finish = yield* Deferred.make<void>()
          const register = job.register({ activities: { Quick: () => Deferred.await(finish) } })
          yield* register
          for (const id of ids) yield* engine.start(job.name, id)
          // Keep the machines busy, so that they are still here to save a result.
          const { busy, release } = yield* hold(db, ids)
          for (const id of ids) yield* engine.send(job.name, id, Poke.make({}), { discard: true })
          yield* busy
          yield* Effect.gen(function* () {
            yield* register
            const leaving = yield* until(
              Effect.sync(() =>
                ids.filter((id) => !sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default"))),
              ),
              (list) => list.length > 0,
            )
            yield* Deferred.succeed(finish, undefined)
            yield* Effect.sleep("300 millis")
            yield* release
            const next = yield* Engine.StatechartEngine
            for (const id of leaving)
              yield* until(
                next.snapshot(job.name, id),
                (frame) => Option.getOrThrow(frame.at(Job)).done === 1,
              )
          }).pipe(Effect.provide(runner(34432), { local: true }))
        }).pipe(Effect.provide(runner(34431), { local: true }))
      },
      (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
    ),
  30000,
)

const Ring = Schema.TaggedStruct("Ring", {})
const Rung = Timer.relative("Rung")
let online = true
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  done: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = deskRules(this, ({ invoke, arm, on }) => [
    arm(Rung),
    on(Rung.Done).when(() => {
      if (!online) throw new Error("offline")
      return true
    }),
    on(Rung.Done),
    invoke(Quick),
    on(Quick.Done).update(Desk, ({ state }) => ({ done: state.done + 1 })),
    on(Poke),
    on(Note),
    on(Ring).restart(Rung),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Poke, Ring] })
/** A machine whose first run, once it is stopped, reports something when `clean` is done. */
const slowCleanup = Effect.gen(function* () {
  const { db } = yield* driverStorage
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const started = yield* Deferred.make<void>()
  const clean = yield* Deferred.make<void>()
  let runs = 0
  online = true
  yield* desk.register({
    activities: {
      Quick: ({ send, meta }) =>
        Effect.suspend(() => {
          if (meta.instanceId !== "one" || ++runs > 1) return Effect.void
          Deferred.doneUnsafe(started, Exit.void)
          return Effect.onInterrupt(Effect.never, () =>
            Effect.andThen(Deferred.await(clean), Effect.ignore(send(Note.make({})))),
          )
        }),
    },
    timers: { Rung: ({ meta }) => (meta.seq === 1 ? 3_600_000 : 1) },
  })
  yield* engine.start(desk.name, "other")
  yield* engine.start(desk.name, "one")
  yield* Deferred.await(started)
  const parked = ops.listParked(desk.name)
  /** A failed timer decision parks the machine, which stops its Activity. */
  const park = Effect.gen(function* () {
    online = false
    yield* engine.send(desk.name, "one", Ring.make({}))
    const [incident] = yield* until(parked, (rows) => rows.length > 0)
    online = true
    return incident!
  })
  const resume = ({ target, incidentId }: Effect.Success<typeof park>) =>
    ops
      .redriveParked({ target, expectedIncidentId: incidentId, requestId: "resume " + incidentId })
      .pipe(Effect.andThen(until(parked, (rows) => rows.length === 0)), Effect.timeout("10 seconds"))
  return {
    db,
    parked,
    park,
    resume,
    clean: Deferred.succeed(clean, undefined),
    runs: () => runs,
    /** The Activity was given out again, and waits for its first run to end. */
    delivered: until(
      db.sql<{ status: string }>`SELECT status FROM ${db.table("duties")}
        WHERE instance_id='one' AND kind='Activity'`,
      ([duty]) => duty?.status === "delivering",
    ),
    done: until(engine.snapshot(desk.name, "one"), (frame) => Option.getOrThrow(frame.at(Desk)).done === 1),
  }
})

for (const [resumes, times] of [
  [1, "twice"],
  [2, "three times"],
] as const)
  it.live(
    "restarts a machine that was parked " + times + " while one Activity cleans up",
    () =>
      Effect.gen(function* () {
        const { db, park, resume, clean, runs, delivered, done } = yield* slowCleanup
        let incident = yield* park
        for (let i = 0; i < resumes; i++) {
          yield* resume(incident)
          yield* delivered
          incident = yield* park
        }
        const failed = yield* Deferred.make<void>()
        intercept(db, (machine, body, run) =>
          run(
            machine === "one" && Deferred.doneUnsafe(failed, Exit.void)
              ? Effect.andThen(refused(db), body)
              : body,
          ),
        )
        yield* (yield* Mailbox).wake({ chartName: desk.name, instanceId: "one" })
        yield* Deferred.await(failed)
        // The restart begins after a pause. Then the cleanup reports to its machine.
        yield* Effect.sleep("1500 millis")
        yield* clean
        yield* resume(incident)
        yield* done
        yield* answers(desk.name, "one", "new")
        expect(runs()).toBe(2)
      }).pipe(Effect.provide(live("restart_parked_" + resumes))),
    30000,
  )

const cancelDesk = Migration.make({
  from: desk,
  to: desk,
  migrationId: "cancel-desk",
  rejection: Schema.Never,
  migrate: (source) =>
    desk.restore({
      _tag: "Running",
      configuration: [new Desk({})],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Quick)))],
    }),
})
it.live(
  "runs an Activity again after a failed migration, once its first run has cleaned up",
  () =>
    Effect.gen(function* () {
      const { db, park, parked, resume, clean, runs, delivered, done } = yield* slowCleanup
      yield* resume(yield* park)
      yield* delivered
      const store = yield* driverStorage
      const own: { -readonly [K in keyof typeof store]: (typeof store)[K] } = store
      own.commitMigration = () => Effect.andThen(refused(db), Effect.never)
      const moving = yield* Effect.forkChild(
        Effect.exit(StatechartMigration.migrate({ declaration: cancelDesk, instanceId: "one" })),
      )
      // The migration stops the Activity and fails. A scan finds it every two seconds.
      yield* Effect.sleep("3 seconds")
      expect(runs()).toBe(1)
      yield* clean
      expect(Exit.isFailure(yield* Fiber.join(moving))).toBe(true)
      yield* done
      expect(runs()).toBe(2)
      expect(yield* parked).toEqual([])
    }).pipe(Effect.provide(live("restart_failed_migration"))),
  30000,
)

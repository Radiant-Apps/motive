import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Effect, Layer, Logger, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Purge, StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { journal } from "../../motive/test/author-errors.js"
import { two, version, warnings } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { taskOf } from "../src/Plan.js"

const Work = Activity.make("Work", { success: Schema.Never })
const oldRules = Rules.of<typeof JobV1>()
class JobV1 extends State.Compound<JobV1>()("Job") {
  static states = States.make(() => [BusyV1])
}
class BusyV1 extends State.Atomic<BusyV1>()("Busy") {
  static rules = oldRules(this, ({ invoke }) => [invoke(Work)])
}
const before = Statechart.make(JobV1)

const newRules = Rules.of<typeof JobV2>()
class JobV2 extends State.Compound<JobV2>()("Job", { note: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [BusyV2])
}
class BusyV2 extends State.Atomic<BusyV2>()("Busy") {
  static rules = newRules(this, ({ invoke }) => [invoke(Work)])
}
const after = Statechart.make(JobV2)

class Other extends State.Atomic<Other>()("Other") {}
const other = Statechart.make(Other)

const upgrade = Migration.make({
  from: before,
  to: after,
  migrationId: "job-v2",
  rejection: Schema.Never,
  migrate: (source) =>
    after.restore({
      _tag: "Running",
      configuration: [new JobV2({}), new BusyV2()],
      dispositions: [Migration.retain(Option.getOrThrow(source.activity(Work)), Work)],
    }),
})
const who = { chartName: before.name, instanceId: "left-behind" }
const recoveryIntervalMillis = 50
/** A runner whose Cluster tables belong to the test's own storage. */
const host = (options: Parameters<typeof layerSingle>[0] = {}) =>
  Layer.unwrap(
    Effect.map(driverStorage, ({ db }) =>
      layerSingle({ clusterPrefix: db.prefix + "_c", recoveryIntervalMillis, ...options }),
    ),
  )
/** These only end a test that waits for something that never comes. How long a
 * test takes depends on the computer, so no test may count on being faster. On
 * a slow one, the engine itself can wait for a minute before it tries again. */
const giveUp = Effect.timeout("2 minutes")
const limit = 300_000
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until, schedule: Schedule.spaced("20 millis") }), giveUp)
const hour = 3_600_000
/** Set the wall time used for deadlines and scans. Sleeps still use real time. */
const wallTime =
  (millis: (now: number) => number) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock
      const now = () => millis(clock.currentTimeMillisUnsafe())
      const adjusted: Clock.Clock = Object.create(clock, {
        currentTimeMillisUnsafe: { value: now },
        currentTimeMillis: { value: Effect.sync(now) },
      })
      return yield* Effect.provideService(body, Clock.Clock, adjusted)
    })
// A one-hour timer survives the first runner and is due on the next one.
const anHourAgo = wallTime((now) => now - hour)
const oldRelease = (working: Deferred.Deferred<void>) =>
  before.registration({
    activities: { Work: () => Effect.andThen(Deferred.succeed(working, undefined), Effect.never) },
  })
/** One process on the original release, open until the machine's work is running. */
const runOriginal = Effect.gen(function* () {
  const working = yield* Deferred.make<void>()
  const original = yield* oldRelease(working)
  yield* Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.register(original)
    yield* engine.start(who.chartName, who.instanceId)
    yield* Deferred.await(working).pipe(giveUp)
  }).pipe(Effect.provide(host(), { local: true }))
  return original
})
/** What a runner logs while it refuses a machine. Effect's cluster has one
 * storage read loop per runner, and it waits for an entity that is restarting.
 * A refusal must therefore never restart one. */
function refusals() {
  const { entries, logger } = journal()
  const logged = (text: string) => entries.filter(({ message }) => String(message).includes(text))
  return {
    logger,
    refused: () => logged("Machine cannot run").length,
    refusedMachines: () =>
      new Set(logged("Machine cannot run").map((entry) => entry.annotations.instanceId)),
    restarts: () => logged("Defect in entity, restarting"),
  }
}
const othersStart = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* other.register()
  for (let i = 0; i < 6; i++) {
    yield* engine.start(other.name, "new-" + i).pipe(giveUp)
    yield* Effect.sleep(200)
  }
})

it.live(
  "a busy machine left on the old chart does not stop the rest of the runner",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      yield* runOriginal

      const { logger, restarts } = refusals()
      const resumed = yield* Deferred.make<void>()
      const register = after.register(
        Effect.map(Statechart.CurrentInstance, ({ instanceId }) => ({
          activities: {
            Work: () =>
              Effect.andThen(
                instanceId === who.instanceId ? Deferred.succeed(resumed, undefined) : Effect.void,
                Effect.never,
              ),
          },
        })),
      )
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* register
        yield* othersStart
        yield* engine.start(after.name, "new").pipe(giveUp)
        expect(yield* Effect.flip(engine.snapshot(who.chartName, who.instanceId))).toMatchObject({
          _tag: "CheckpointIncompatible",
        })
        // Refusing is not an incident. The old release could still run it.
        expect(yield* store.head(who)).toMatchObject({ seq: 1, status: "running", incident_id: null })
        expect(yield* store.duties.list(who)).toMatchObject([
          { kind: "Activity", status: "pending", attempts: 1 },
        ])
        // Each retry stores a message, so a stuck machine must slow down. A slow
        // host needs more retries to get there, so wait for a pause.
        const wakes = Effect.map(
          sql<{ count: number }>`SELECT COUNT(*) AS count
            FROM ${sql(store.db.prefix + "_c_messages")} WHERE entity_id=${who.instanceId} AND tag='Perform'`,
          ([row]) => Number(row!.count),
        )
        yield* eventually(
          Effect.gen(function* () {
            const before = yield* wakes
            yield* Effect.sleep(recoveryIntervalMillis * 8)
            return (yield* wakes) === before
          }),
          (paused) => paused,
        )
      }).pipe(Effect.provide(host(), { local: true }), Effect.provide(logger))
      expect(restarts()).toEqual([])

      // Going back to the original release resumes the work with no repair.
      const original = yield* runOriginal

      yield* Effect.gen(function* () {
        yield* register
        // The runner may take over the machine mid-migration, which refuses safely.
        const migrated = yield* SM.migrate({ declaration: upgrade, instanceId: who.instanceId }).pipe(
          Effect.retry({
            while: (error) => error._tag === "MigrationSourceChanged",
            schedule: Schedule.spaced("50 millis"),
            times: 20,
          }),
        )
        expect(migrated).toMatchObject({ _tag: "Migrated" })
        yield* Deferred.await(resumed).pipe(giveUp)
      }).pipe(Effect.provide(host({ migrationSources: [original] }), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_refusal" }).pipe(Layer.orDie))),
  limit,
)

it.live(
  "a missing checkpoint field refuses only the damaged machine after restart",
  () =>
    Effect.gen(function* () {
      const rules = Rules.of<typeof Archive>()
      class Archive extends State.Atomic<Archive>()("Archive", {
        text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("x".repeat(2048)))),
      }) {
        static rules = rules(this, ({ invoke }) => [invoke(Work)])
      }
      const chart = Statechart.make(Archive)
      const running = yield* Deferred.make<void>()
      const register = chart.register({
        activities: { Work: () => Effect.andThen(Deferred.succeed(running, undefined), Effect.never) },
      })
      const options = { clusterPrefix: "mc_damaged_c", recoveryIntervalMillis }
      yield* Effect.gen(function* () {
        yield* register
        yield* (yield* Engine.StatechartEngine).start(chart.name, "damaged")
        yield* Deferred.await(running)
      }).pipe(Effect.provide(layerSingle(options), { local: true }))
      const { db } = yield* driverStorage
      expect(yield* db.sql`DELETE FROM mc_damaged_head_fields RETURNING digest`).toHaveLength(1)
      const { logger, restarts } = refusals()
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* register
        expect(yield* Effect.flip(engine.snapshot(chart.name, "damaged"))).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: "Head",
          phase: "Read",
          seq: 1,
        })
        yield* othersStart
      }).pipe(Effect.provide(layerSingle(options), { local: true }), Effect.provide(logger))
      expect(restarts()).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "mc_damaged" }).pipe(Layer.orDie))),
  limit,
)

// A released version cannot learn a newer one's kinds of work. After a rollback
// it must leave that work alone.
for (const [prefix, name, unread] of [
  ["mc_broken", "invalid JSON", { payload_json: "{" }],
  ["mc_null", "an empty payload", { payload_json: "null" }],
  ["mc_future_task", "a payload of an unknown kind", { payload_json: '{"kind":"Future"}' }],
  ["mc_future_row", "a row of an unknown kind", { kind: "Future" }],
] as const)
  it.live(
    name + " does not stop the rest of the runner and runs once it is readable",
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { sql } = store.db
        const original = yield* runOriginal
        const [duty] = yield* store.duties.list(who)
        const write = (change: { payload_json?: string; kind?: string }) => {
          const { payload_json, kind } = { ...duty!, ...change }
          return sql`UPDATE ${store.db.table("duties")} SET payload_json=${payload_json},kind=${kind}
            WHERE id=${duty!.id}`
        }
        yield* write(unread)
        const { logger, refused, restarts } = refusals()
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(original)
          yield* othersStart
          yield* eventually(Effect.sync(refused), (times) => times > 0)
          expect(yield* store.duties.list(who)).toMatchObject([
            { ...unread, status: "pending", attempts: 1 },
          ])
          expect(yield* store.head(who)).toMatchObject({ status: "running", incident_id: null })
        }).pipe(Effect.provide(host(), { local: true }), Effect.provide(logger))
        expect(refused()).toBe(1)
        expect(restarts()).toEqual([])
        yield* write({})
        yield* runOriginal
      }).pipe(Effect.provide(database({ prefix }).pipe(Layer.orDie))),
    limit,
  )

it.live(
  "a saved expiry it cannot read does not hide other work from the recovery scan",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      yield* runOriginal
      yield* db.sql`INSERT INTO ${db.table("provider_ledgers")}(provider_id,chart_name,instance_id,revision,ledger_json)
        VALUES('elsewhere',${who.chartName},'keeper',1,'{}')`
      yield* db.sql`INSERT INTO ${db.table("provider_obligations")}(provider_id,obligation_id,kind,payload_json,next_deliver_at)
        VALUES('elsewhere','key','Retention','null',1)`
      const { messages, logger } = warnings("Cannot read a saved expiry")
      yield* runOriginal.pipe(Effect.provide(logger))
      expect(messages).toEqual(["Cannot read a saved expiry"])
    }).pipe(Effect.provide(database({ prefix: "mc_expiry" }).pipe(Layer.orDie))),
  limit,
)

// The server can commit a claim and lose the connection before it says so. No
// fiber runs that work, so only a restart with a new epoch can claim it again.
it.live(
  "work runs after the connection drops while its claim commits",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db, duties } = store
      const claim = duties.claim.bind(duties)
      const transaction = db.transaction.bind(db)
      let claimed = false
      let dropped = 0
      duties.claim = (...args) =>
        Effect.tap(claim(...args), (jobs) =>
          Effect.sync(() => {
            claimed ||= jobs.length > 0
          }),
        )
      db.transaction = (body) =>
        Effect.gen(function* () {
          const nested = Option.isSome(yield* Effect.serviceOption(db.sql.transactionService))
          const result = yield* transaction(body)
          if (nested || !claimed || dropped) return result
          dropped++
          return yield* Effect.die(new Error("connection lost"))
        })
      yield* runOriginal
      expect(dropped).toBe(1)
      expect(yield* duties.list(who)).toMatchObject([{ kind: "Activity", attempts: 2 }])
    }).pipe(Effect.provide(database({ prefix: "mc_dropped" }).pipe(Layer.orDie))),
  limit,
)

it.live(
  "waiting work is found after a recovery scan fails to write",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      yield* runOriginal
      const resumed = yield* Deferred.make<void>()
      const original = yield* oldRelease(resumed)
      const { messages, logger } = warnings("Recovery scan failed")
      const table = sql(db.prefix + "_c_messages")
      // The first host can leave a wake it never read, which would start the
      // work without a scan. The outage has to begin before the next host does.
      yield* sql`DELETE FROM ${table} WHERE tag='Perform' AND processed=false`
      if (db.pg) {
        yield* sql`CREATE FUNCTION mc_outage() RETURNS trigger AS ${sql.literal(
          "$$ BEGIN RAISE EXCEPTION 'outage'; END $$",
        )} LANGUAGE plpgsql`
        yield* sql`CREATE TRIGGER mc_outage BEFORE INSERT ON ${table}
          FOR EACH ROW WHEN (NEW.tag='Perform') EXECUTE FUNCTION mc_outage()`
      } else
        yield* sql`CREATE TRIGGER mc_outage BEFORE INSERT ON ${table}
          WHEN NEW.tag='Perform' BEGIN SELECT RAISE(ABORT,'outage'); END`
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(original)
        yield* eventually(
          Effect.sync(() => messages.length),
          (failures) => failures > 1,
        )
        expect(yield* Effect.flip((yield* RecoveryReadiness).awaitReady)).toMatchObject({
          _tag: "StorageError",
          operation: "RecoveryScan",
        })
        yield* db.pg ? sql`DROP TRIGGER mc_outage ON ${table}` : sql`DROP TRIGGER mc_outage`
        yield* Deferred.await(resumed).pipe(giveUp)
      }).pipe(Effect.provide(host(), { local: true }), Effect.provide(logger))
    }).pipe(Effect.provide(database({ prefix: "mc_outage" }).pipe(Layer.orDie))),
  limit,
)

const Bell = Timer.relative("Bell")
const oldAlarmRules = Rules.of<typeof AlarmV1>()
class AlarmV1 extends State.Compound<AlarmV1>()("Alarm") {
  static states = States.make(() => [WaitingV1, RangV1])
}
class WaitingV1 extends State.Atomic<WaitingV1>()("Waiting") {
  static rules = oldAlarmRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, RangV1)])
}
class RangV1 extends State.Atomic<RangV1>()("Rang") {}
const oldAlarm = Statechart.make(AlarmV1)

const newAlarmRules = Rules.of<typeof AlarmV2>()
class AlarmV2 extends State.Compound<AlarmV2>()("Alarm", { note: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [WaitingV2, RangV2])
}
class WaitingV2 extends State.Atomic<WaitingV2>()("Waiting") {
  static rules = newAlarmRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, RangV2)])
}
class RangV2 extends State.Atomic<RangV2>()("Rang") {}
const newAlarm = Statechart.make(AlarmV2)
const upgradeAlarm = Migration.make({
  from: oldAlarm,
  to: newAlarm,
  migrationId: "alarm-v2",
  rejection: Schema.Never,
  migrate: (source) =>
    newAlarm.restore({
      _tag: "Running",
      configuration: [new AlarmV2({}), new WaitingV2()],
      dispositions: [Migration.retain(Option.getOrThrow(source.timer(Bell)), Bell)],
    }),
})

it.live(
  "a timer that comes due on an unmigrated machine rings after a migration or a rollback",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const timers = { Bell: () => hour }
      const chartName = oldAlarm.name
      const original = yield* oldAlarm.registration({ timers })
      const process = { clusterPrefix: "mc_refused_timer_c", recoveryIntervalMillis }
      const passes = (instanceId: string, seq: number) =>
        Effect.gen(function* () {
          while ((yield* store.head({ chartName, instanceId }))?.seq === seq) yield* Effect.sleep(20)
        }).pipe(giveUp)

      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(original)
        yield* engine.start(chartName, "migrated")
        yield* engine.start(chartName, "rolled-back")
      }).pipe(Effect.provide(layerSingle(process), { local: true }), anHourAgo)

      let now = yield* Clock.currentTimeMillis
      const { logger, refusedMachines, restarts } = refusals()
      yield* Effect.gen(function* () {
        yield* newAlarm.register({ timers })
        yield* eventually(
          Effect.sync(refusedMachines),
          (ids) => ids.has("migrated") && ids.has("rolled-back"),
        )
        yield* othersStart

        // Force another refusal, then wait for every alarm and wake already sent.
        // The first retry interval must now be too soon. A minute must be enough.
        const scan = (yield* RecoveryReadiness).awaitReady
        const messages = sql<{ processed: boolean | number }>`SELECT processed
          FROM mc_refused_timer_c_messages WHERE entity_id='rolled-back' AND tag IN ('Due','Perform')`
        yield* (yield* Mailbox).wake({ chartName, instanceId: "rolled-back" })
        const settled = yield* eventually(messages, (rows) => rows.every((row) => row.processed))
        now += recoveryIntervalMillis
        yield* scan
        expect(yield* messages).toHaveLength(settled.length)
        now += 60_000 - recoveryIntervalMillis
        yield* scan
        expect((yield* messages).length).toBeGreaterThan(settled.length)

        for (const instanceId of ["migrated", "rolled-back"]) {
          const target = { chartName, instanceId }
          expect(yield* store.head(target)).toMatchObject({ seq: 1, status: "running", incident_id: null })
          // No attempt was spent, however often the machine refused.
          expect(yield* store.duties.list(target)).toMatchObject([
            { kind: "Timer", status: "pending", attempts: 0 },
          ])
        }
        const migrated = yield* SM.migrate({ declaration: upgradeAlarm, instanceId: "migrated" }).pipe(
          Effect.retry({
            while: (error) => error._tag === "MigrationSourceChanged",
            schedule: Schedule.spaced("50 millis"),
            times: 20,
          }),
        )
        expect(migrated).toMatchObject({ _tag: "Migrated", seq: 2 })
        yield* passes("migrated", 2)
      }).pipe(
        Effect.provide(layerSingle({ ...process, migrationSources: [original] }), { local: true }),
        wallTime(() => now),
        Effect.provide(logger),
      )
      expect(restarts()).toEqual([])

      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(original)
        yield* passes("rolled-back", 1)
      }).pipe(Effect.provide(layerSingle(process), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_refused_timer" }).pipe(Layer.orDie))),
  limit,
)

it.live(
  "a timer it cannot read stays saved when its alarm fires",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const target = { chartName: oldAlarm.name, instanceId: "future" }
      const process = layerSingle({ clusterPrefix: "mc_future_timer_c", recoveryIntervalMillis })
      const register = oldAlarm.register({ timers: { Bell: () => hour } })
      yield* Effect.gen(function* () {
        yield* register
        yield* (yield* Engine.StatechartEngine).start(target.chartName, target.instanceId)
      }).pipe(Effect.provide(process, { local: true }), anHourAgo)
      const [timer] = yield* store.duties.list(target)
      const write = (payload: string) =>
        store.db.sql`UPDATE ${store.db.table("duties")} SET payload_json=${payload} WHERE id=${timer!.id}`
      yield* write('{"kind":"Future"}')
      const { logger, refused } = refusals()
      yield* Effect.gen(function* () {
        yield* register
        yield* eventually(Effect.sync(refused), (times) => times > 0)
        expect(yield* store.duties.list(target)).toEqual([{ ...timer, payload_json: '{"kind":"Future"}' }])
        yield* write(timer!.payload_json)
        yield* eventually(store.head(target), (head) => head?.seq === 2)
      }).pipe(Effect.provide(process, { local: true }), Effect.provide(logger))
    }).pipe(Effect.provide(database({ prefix: "mc_future_timer" }).pipe(Layer.orDie))),
  limit,
)

it.effect("reads a saved settlement only when it has a usable number", () =>
  Effect.gen(function* () {
    const read = (kind: string, operation: object) =>
      Effect.exit(
        taskOf(
          {
            id: "job",
            seq: 1,
            kind,
            payload_json: JSON.stringify({ kind: "Settlement", provider: "pool", operation }),
          },
          who,
        ),
      ).pipe(Effect.map((exit) => exit._tag))
    for (const _tag of ["Publish", "Consume", "Acknowledge", "Expire"]) {
      expect(yield* read(_tag, { _tag, order: 1 })).toBe("Success")
      for (const order of [undefined, null, 0, -1, 1.5, "3", 2 ** 53])
        expect(yield* read(_tag, { _tag, order })).toBe("Failure")
      expect(yield* read("Release", { _tag, order: 1 })).toBe("Failure")
    }
    expect(yield* read("Publish", { _tag: "Consume", order: 1 })).toBe("Failure")
    expect(yield* read("Release", { disposition: "Succeeded" })).toBe("Success")
    // The hook is chosen by the disposition, so neither kind can pass as the other.
    expect(yield* read("Release", {})).toBe("Failure")
    expect(yield* read("Release", { disposition: null })).toBe("Failure")
    expect(yield* read("Consume", { _tag: "Consume", order: 1, disposition: "Succeeded" })).toBe("Failure")
  }),
)

it.live(
  "work it cannot read stays with the sender that asks it to act",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const target = { chartName: other.name, instanceId: "recipient" }
      const source = { chartName: "Producer", instanceId: "sender" }
      yield* other.register()
      yield* (yield* Engine.StatechartEngine).start(target.chartName, target.instanceId)
      const grant = yield* store.reserve(source)
      yield* store.duties.enqueue([
        {
          id: "future",
          chart_name: source.chartName,
          instance_id: source.instanceId,
          seq: 1,
          action_index: 0,
          kind: "Send",
          source: "Step",
          destination: target.instanceId,
          lane: null,
          next_deliver_at: null,
          payload_json: JSON.stringify({ kind: "Future", target }),
        },
      ])
      const jobs = yield* store.duties.claim(grant, 0)
      const mailbox = yield* Mailbox
      const work = { kind: "Work" as const, id: "future", epoch: grant.epoch, attempt: 1 }
      expect(yield* Effect.flip(mailbox.request(target, work))).toMatchObject({
        _tag: "CheckpointIncompatible",
        instanceId: target.instanceId,
      })
      expect(yield* store.duties.list(source)).toEqual(jobs)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "mc_future_send_c" }).pipe(
          Layer.provideMerge(database({ prefix: "mc_future_send" }).pipe(Layer.orDie)),
        ),
      ),
    ),
  limit,
)

const Told = Schema.TaggedStruct("Told", {})
let faultyBell = false
const courierRules = Rules.of<typeof Courier>()
class Courier extends State.Compound<Courier>()("Courier") {
  static states = States.make(() => [Carrying, Home])
}
class Carrying extends State.Atomic<Carrying>()("Carrying") {
  static rules = courierRules(this, ({ arm, on, entry }) => [
    entry().emit(Told).emit(Told),
    arm(Bell),
    on(Bell.Done).when(() => {
      if (faultyBell) throw new Error("refused")
      return false
    }),
    on(Bell.Done, Home),
  ])
}
class Home extends State.Done<Home>()("Home") {}
const courier = Statechart.make(Courier)
const errand = { chartName: courier.name, instanceId: "errand" }
/** Stop the original release while it is sending the machine's first notification. */
const interruptedErrand = (process: { clusterPrefix: string; recoveryIntervalMillis: number }) =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    const telling = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      yield* courier.register({
        timers: { Bell: () => 60_000 },
        emits: { Told: () => Effect.andThen(Deferred.succeed(telling, undefined), Effect.never) },
      })
      yield* (yield* Engine.StatechartEngine).start(errand.chartName, errand.instanceId)
      yield* Deferred.await(telling).pipe(giveUp)
    }).pipe(Effect.provide(layerSingle(process), { local: true }))
    return {
      store,
      ring: store.db
        .sql`UPDATE ${store.db.table("duties")} SET next_deliver_at=1 WHERE chart_name=${courier.name} AND kind='Timer'`,
    }
  })

it.live(
  "interrupting a parked machine keeps work of a kind it does not know",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const ops = yield* Engine.StatechartOps
      yield* courier.register({
        timers: { Bell: () => 10 },
        emits: { Told: () => Effect.never },
      })
      faultyBell = true
      yield* (yield* Engine.StatechartEngine).start(errand.chartName, errand.instanceId)
      const [incident] = yield* eventually(ops.listParked(courier.name), (all) => all.length > 0)
      faultyBell = false
      yield* store.db.sql`UPDATE ${store.db.table("duties")} SET kind='Future' WHERE kind='Emit'`
      expect(
        yield* ops.interruptParked({ target: errand, expectedIncidentId: incident!.incidentId }),
      ).toMatchObject({ outcome: "Interrupted" })
      expect(yield* store.duties.list(errand)).toMatchObject([
        { kind: "Future", attempts: 1 },
        { kind: "Future", attempts: 0 },
      ])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "mc_future_kind_c" }).pipe(
          Layer.provideMerge(database({ prefix: "mc_future_kind" }).pipe(Layer.orDie)),
        ),
      ),
    ),
  limit,
)

it.live(
  "a machine's other work runs beside work it cannot read",
  () =>
    Effect.gen(function* () {
      const process = { clusterPrefix: "mc_beside_c", recoveryIntervalMillis }
      const { store, ring } = yield* interruptedErrand(process)
      yield* ring
      yield* store.db.sql`UPDATE ${store.db.table("duties")} SET payload_json='null' WHERE kind='Timer'`
      let told = 0
      yield* Effect.gen(function* () {
        yield* courier.register({
          timers: { Bell: () => 60_000 },
          emits: { Told: () => Effect.sync(() => ++told) },
        })
        yield* eventually(store.duties.list(errand), (duties) => duties.length === 1)
      }).pipe(Effect.provide(layerSingle(process), { local: true }))
      expect(told).toBe(2)
      expect(yield* store.duties.list(errand)).toMatchObject([
        { kind: "Timer", status: "pending", attempts: 0 },
      ])
    }).pipe(Effect.provide(database({ prefix: "mc_beside" }).pipe(Layer.orDie))),
  limit,
)

const newCourierRules = Rules.of<typeof CourierV2>()
class CourierV2 extends State.Compound<CourierV2>()("Courier", {
  note: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [CarryingV2, HomeV2])
}
class CarryingV2 extends State.Atomic<CarryingV2>()("Carrying") {
  static rules = newCourierRules(this, ({ arm, on, entry }) => [
    entry().emit(Told).emit(Told),
    arm(Bell),
    on(Bell.Done, HomeV2),
  ])
}
class HomeV2 extends State.Done<HomeV2>()("Home") {}
const newCourier = Statechart.make(CourierV2)

for (const overdue of [true, false])
  it.live(
    `an unmigrated machine sends what it already owes beside ${overdue ? "an overdue" : "a future"} timer`,
    () =>
      Effect.gen(function* () {
        const process = {
          clusterPrefix: overdue ? "mc_owed_due_c" : "mc_owed_c",
          recoveryIntervalMillis,
        }
        const { store, ring } = yield* interruptedErrand(process)
        if (overdue) yield* ring
        const told: string[] = []
        yield* Effect.gen(function* () {
          yield* newCourier.register({
            timers: { Bell: () => 60_000 },
            emits: { Told: ({ idempotencyKey }) => Effect.sync(() => void told.push(idempotencyKey)) },
          })
          yield* eventually(store.duties.list(errand), (duties) => duties.length === 1)
          expect(told).toHaveLength(2)
          expect(yield* store.duties.list(errand)).toMatchObject([
            { kind: "Timer", status: "pending", attempts: 0 },
          ])
          expect(yield* store.head(errand)).toMatchObject({ seq: 1, status: "running", incident_id: null })
        }).pipe(Effect.provide(layerSingle(process), { local: true }))
        yield* ring
        yield* Effect.gen(function* () {
          yield* courier.register({
            timers: { Bell: () => 60_000 },
            emits: { Told: () => Effect.void },
          })
          yield* eventually(store.head(errand), (head) => head?.status === "done")
        }).pipe(Effect.provide(layerSingle(process), { local: true }))
      }).pipe(Effect.provide(database({ prefix: overdue ? "mc_owed_due" : "mc_owed" }).pipe(Layer.orDie))),
    limit,
  )

for (const [prefix, name, emits] of [
  ["mc_no_handler", "is missing", {}],
  ["mc_failing", "fails", { emits: { Told: () => Effect.die(new Error("refused")) } }],
] as const)
  it.live(
    `a notification waits when its handler ${name} on an unmigrated machine`,
    () =>
      Effect.gen(function* () {
        const process = { clusterPrefix: prefix + "_c", recoveryIntervalMillis }
        const { store, ring } = yield* interruptedErrand(process)
        const { messages, logger } = warnings("Outbound delivery failed. It will be retried.")
        yield* Effect.gen(function* () {
          yield* newCourier.register({ timers: { Bell: () => 60_000 }, ...emits })
          const [first, second] = yield* eventually(
            store.duties.list(errand),
            ([d]) => d?.status === "pending" && d.attempts > 2,
          )
          expect(first).toMatchObject({ kind: "Emit", next_deliver_at: expect.any(Number) })
          // The next notification keeps its place behind the first.
          expect(second).toMatchObject({ kind: "Emit", status: "pending", attempts: 0 })
          expect(yield* store.head(errand)).toMatchObject({ status: "running", incident_id: null })
        }).pipe(Effect.provide(layerSingle(process), { local: true }), Effect.provide(logger))
        expect(messages).toHaveLength(1)

        // The original release sends both, and the timer still rings.
        yield* ring
        let told = 0
        yield* Effect.gen(function* () {
          yield* courier.register({
            timers: { Bell: () => 60_000 },
            emits: { Told: () => Effect.sync(() => ++told) },
          })
          yield* eventually(store.duties.list(errand), (duties) => duties.length === 0)
          expect(yield* store.head(errand)).toMatchObject({ status: "done", incident_id: null })
        }).pipe(Effect.provide(layerSingle(process), { local: true }))
        expect(told).toBe(2)
      }).pipe(Effect.provide(database({ prefix }).pipe(Layer.orDie))),
    limit,
  )

const shiftRules = Rules.of<typeof Shift>()
class Shift extends State.Atomic<Shift>()("Shift") {
  static rules = shiftRules(this, ({ invoke, entry }) => [entry().emit(Told), invoke(Work)])
}
const shift = Statechart.make(Shift)

for (const restarted of [false, true])
  it.live(
    `a retry on a machine this release cannot open is answered${restarted ? " after a restart" : ""}`,
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { duties } = store
        const target = { chartName: shift.name, instanceId: "night" }
        const process = {
          clusterPrefix: restarted ? "mc_retry_again_c" : "mc_retry_c",
          recoveryIntervalMillis,
        }
        const request = (expectedIncidentId: string, requestId: string) => ({
          target,
          expectedIncidentId,
          requestId,
        })
        const parked = Effect.gen(function* () {
          return (yield* (yield* Engine.StatechartOps).listParked(shift.name))[0]
        })
        const answer = (requestId: string) =>
          Effect.gen(function* () {
            const ops = yield* Engine.StatechartOps
            return yield* eventually(ops.disposition(target, requestId), (d) => d?.outcome !== "Queued")
          })
        const failWork = { Work: () => Effect.die(new Error("no work")) }

        const incident = yield* Effect.gen(function* () {
          yield* shift.register(
            {
              activities: failWork,
              emits: { Told: () => Effect.die(new Error("refused")) },
            },
            { redelivery: { maxAttempts: 1 } },
          )
          yield* (yield* Engine.StatechartEngine).start(target.chartName, target.instanceId)
          const open = yield* eventually(parked, (found) => !!found)
          const rows = yield* eventually(duties.list(target), (rows) =>
            rows.some((d) => d.status === "exhausted"),
          )
          return { open: open!, emit: rows.find((d) => d.kind === "Emit")! }
        }).pipe(Effect.provide(layerSingle(process), { local: true }))
        const retry = request(incident.open.incidentId, "retry")
        const [activity] = incident.open.duties
        expect(incident.open.duties.map((j) => j.kind)).toEqual(["Activity"])
        const { emit } = incident
        if (restarted) {
          const claim = duties.claim.bind(duties)
          yield* Effect.gen(function* () {
            yield* shift.register({ activities: failWork })
            // The runner stops after it accepts the request and before it acts on it.
            duties.claim = () => Effect.never
            expect(yield* (yield* Engine.StatechartOps).redriveParked(retry)).toMatchObject({
              outcome: "Queued",
            })
          }).pipe(Effect.provide(layerSingle(process), { local: true }))
          duties.claim = claim
        }

        // PostgreSQL can abort the commit that answers the request, and the
        // transaction runs again. The second run must hold the same work back.
        const aborts = postgres && !restarted
        const { db } = store
        const held: number[] = []
        if (aborts) {
          yield* db.sql`CREATE SEQUENCE mc_retry_commits`
          yield* db.sql`CREATE FUNCTION mc_retry_abort() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            IF nextval('mc_retry_commits')=1 THEN RAISE EXCEPTION 'abort once' USING ERRCODE='40001'; END IF;
            RETURN NULL; END $$`
          yield* db.sql`CREATE CONSTRAINT TRIGGER mc_retry_abort AFTER UPDATE ON ${db.table("heads")}
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
            WHEN (OLD.resolving='"retry"' AND NEW.resolving IS NULL) EXECUTE FUNCTION mc_retry_abort()`
          const claim = duties.claim.bind(duties)
          duties.claim = (...args) =>
            Effect.suspend(() => {
              held.push(args[3]?.length ?? 0)
              return claim(...args)
            })
        }

        let told = 0
        const next = yield* Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          yield* shift.register(
            { activities: { Work: () => Effect.never }, emits: { Told: () => Effect.sync(() => ++told) } },
            version(two),
          )
          if (!restarted) yield* ops.redriveParked(retry)
          expect(yield* answer("retry")).toMatchObject({
            outcome: "StillParked",
            pending: [activity!.id],
          })
          if (aborts) {
            expect(yield* db.sql`SELECT last_value::int AS commits FROM mc_retry_commits`).toEqual([
              { commits: 2 },
            ])
            const first = held.findIndex((count) => count > 0)
            expect(held.slice(first, first + 2)).toEqual([1, 1])
          }
          const again = yield* parked
          expect(again!.incidentId).not.toBe(incident.open.incidentId)
          expect(again!.duties).toMatchObject([
            { id: activity!.id, state: "Failed", failure: expect.anything() },
          ])
          expect(told).toBe(0)
          // A notification needs no checkpoint and does not resolve the incident.
          yield* ops.redriveOutbox(target.chartName, target.instanceId, [emit.id])
          yield* eventually(duties.list(target), (rows) => !rows.some((d) => d.id === emit.id))
          expect((yield* parked)?.incidentId).toBe(again!.incidentId)
          expect(told).toBe(1)
          return yield* parked
        }).pipe(Effect.provide(layerSingle(process), { local: true }))

        const working = yield* Deferred.make<void>()
        yield* Effect.gen(function* () {
          yield* shift.register({
            activities: { Work: () => Effect.andThen(Deferred.succeed(working, undefined), Effect.never) },
          })
          yield* (yield* Engine.StatechartOps).redriveParked(request(next!.incidentId, "resume"))
          yield* Deferred.await(working).pipe(giveUp)
        }).pipe(Effect.provide(layerSingle(process), { local: true }))
      }).pipe(
        Effect.provide(database({ prefix: restarted ? "mc_retry_again" : "mc_retry" }).pipe(Layer.orDie)),
      ),
    limit,
  )

class Reading extends State.Compound<Reading>()("Reading") {
  static states = States.make(() => [Open, Closed])
}
const readingRules = Rules.of<typeof Reading>()
class Open extends State.Atomic<Open>()("Open") {
  static rules = readingRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Closed)])
}
class Closed extends State.Done<Closed>()("Closed") {}
const reading = Statechart.make(Reading)
const Review = reading.as("Review")

const oldParentRules = Rules.of<typeof ParentV1>()
class ParentV1 extends State.Compound<ParentV1>()("Parent") {
  static states = States.make(() => [AskingV1, AnsweredV1])
}
class AskingV1 extends State.Atomic<AskingV1>()("Asking") {
  static rules = oldParentRules(this, ({ spawn, on }) => [spawn(Review), on(Review.Done, AnsweredV1)])
}
class AnsweredV1 extends State.Atomic<AnsweredV1>()("Answered") {}
const oldParent = Statechart.make(ParentV1)

const newParentRules = Rules.of<typeof ParentV2>()
class ParentV2 extends State.Compound<ParentV2>()("Parent", { note: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [AskingV2, AnsweredV2])
}
class AskingV2 extends State.Atomic<AskingV2>()("Asking") {
  static rules = newParentRules(this, ({ spawn, on }) => [spawn(Review), on(Review.Done, AnsweredV2)])
}
class AnsweredV2 extends State.Atomic<AnsweredV2>()("Answered") {}
const newParent = Statechart.make(ParentV2)

it.live(
  "a child that finishes while its parent is unmigrated waits to report instead of parking",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const process = { clusterPrefix: "mc_refused_child_c", recoveryIntervalMillis }
      const target = { chartName: oldParent.name, instanceId: "parent" }
      const registerChild = reading.register({ timers: { Bell: () => hour } })
      const [child] = yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* registerChild
        yield* oldParent.register()
        yield* engine.start(target.chartName, target.instanceId)
        const find = sql<{ instance_id: string }>`SELECT instance_id FROM ${store.db.table("heads")}
          WHERE chart_name=${reading.name} AND seq>0`
        return yield* find.pipe(
          Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("20 millis") }),
          giveUp,
        )
      }).pipe(Effect.provide(layerSingle(process), { local: true }), anHourAgo)
      const owner = { chartName: reading.name, instanceId: child!.instance_id }

      const { logger, restarts } = refusals()
      yield* Effect.gen(function* () {
        yield* registerChild
        yield* newParent.register()
        yield* othersStart
        // A later retry time leaves room for newer work, so refusals never spin.
        const [report] = yield* eventually(
          store.duties.list(owner),
          ([d]) => d?.kind === "ChildOutcome" && d.status === "pending" && d.next_deliver_at !== null,
        )
        expect(report!.attempts).toBeGreaterThan(0)
        expect(report!.attempts).toBeLessThan(12)
      }).pipe(Effect.provide(layerSingle(process), { local: true }), Effect.provide(logger))
      expect(restarts()).toEqual([])
      expect(yield* store.head(owner)).toMatchObject({ status: "done", incident_id: null })

      yield* Effect.gen(function* () {
        yield* registerChild
        yield* oldParent.register()
        while ((yield* store.head(target))?.seq === 1) yield* Effect.sleep(20)
      }).pipe(giveUp, Effect.provide(layerSingle(process), { local: true }))
      expect(yield* store.duties.list(owner)).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "mc_refused_child" }).pipe(Layer.orDie))),
  limit,
)

for (const broken of [false, true])
  it.live(
    "refused work returns to its queue after the connection drops during its release" +
      (broken ? ", even if the app's logger throws" : ""),
    () => {
      const prefix = "mc_release_" + broken
      // Only for the engine's own warnings. Effect's storage loop ends for good if the
      // logger throws in it, for example at a message whose chart is not registered yet.
      const own = ["Recipient cannot accept work", "Duty release failed"]
      const logger = Logger.make(({ message }) => {
        if (broken && own.includes(String([message].flat()[0]))) throw new Error("the log is full")
      })
      return Effect.gen(function* () {
        const store = yield* driverStorage
        const { duties } = store
        const process = { clusterPrefix: prefix + "_c", recoveryIntervalMillis }
        const registerChild = reading.register({ timers: { Bell: () => hour } })
        const reports = store.db.sql<{ status: string; next_deliver_at: number | null }>`
        SELECT status,next_deliver_at FROM ${store.db.table("duties")} WHERE kind='ChildOutcome'`
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* registerChild
          yield* oldParent.register()
          yield* engine.start(oldParent.name, "parent")
          yield* eventually(
            store.db
              .sql`SELECT 1 FROM ${store.db.table("heads")} WHERE chart_name=${reading.name} AND seq=1`,
            (rows) => rows.length > 0,
          )
        }).pipe(Effect.provide(layerSingle(process), { local: true }), anHourAgo)

        const release = duties.release.bind(duties)
        let releases = 0
        // The rollback fails with the connection, so SqlClient reports a defect.
        duties.release = (...args) =>
          Effect.suspend(() => (releases++ ? release(...args) : Effect.die(new Error("connection lost"))))
        yield* Effect.gen(function* () {
          yield* registerChild
          yield* newParent.register()
          yield* eventually(reports, ([d]) => d?.status === "pending" && d.next_deliver_at !== null)
        }).pipe(
          Effect.provide(layerSingle(process), { local: true }),
          Effect.provide(Logger.layer([logger])),
        )
        expect(releases).toBeGreaterThan(1)
      }).pipe(Effect.provide(database({ prefix }).pipe(Layer.orDie)))
    },
    limit,
  )

const Fetch = Activity.make("Fetch", { success: Schema.Void })
const Fetched = Schema.TaggedStruct("Fetched", {})
const fetchRules = Rules.of<typeof Fetcher>()
class Fetcher extends State.Compound<Fetcher>()("Fetcher") {
  static states = States.make(() => [Fetching, Idle])
}
class Fetching extends State.Atomic<Fetching>()("Fetching") {
  static rules = fetchRules(this, ({ invoke, on }) => [invoke(Fetch), on(Fetch.Done, Idle).emit(Fetched)])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
const fetcher = Statechart.make(Fetcher)
for (const [prefix, name, table, change, when] of [
  ["mc_unsaved_result", "an Activity", "steps", "INSERT", "NEW.event_json LIKE '%Outcome%'"],
  ["mc_unsaved_emit", "the handler of an emitted event", "duties", "DELETE", "OLD.kind='Emit'"],
] as const)
  it.live(
    name + " waits longer each time before it runs again, while the database refuses to save that it ran",
    () =>
      Effect.gen(function* () {
        const { db, duties } = yield* driverStorage
        const { sql } = db
        const [refuse, on] = [sql(prefix), db.table(table)]
        const event = sql.literal("AFTER " + change)
        const only = sql.literal("WHEN (" + when + ")")
        if (db.pg) {
          yield* sql`CREATE FUNCTION ${refuse}() RETURNS trigger AS ${sql.literal(
            "$$ BEGIN RAISE EXCEPTION 'refused'; END $$",
          )} LANGUAGE plpgsql`
          yield* sql`CREATE TRIGGER ${refuse} ${event} ON ${on} FOR EACH ROW ${only} EXECUTE FUNCTION ${refuse}()`
        } else
          yield* sql`CREATE TRIGGER ${refuse} ${event} ON ${on} ${only} BEGIN SELECT RAISE(ABORT,'refused'); END`
        let now = yield* Clock.currentTimeMillis
        const [target, runs] = [{ chartName: fetcher.name, instanceId: "one" }, [] as number[]]
        const run = Effect.map(Clock.currentTimeMillis, (now) => void runs.push(now))
        const ran = (times: number) =>
          eventually(
            Effect.sync(() => runs.length),
            (count) => count >= times,
          )
        const waiting = eventually(duties.list(target), ([job]) => job?.status === "pending")
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* fetcher.register(
            table === "steps"
              ? { activities: { Fetch: () => run }, emits: { Fetched: () => Effect.void } }
              : { activities: { Fetch: () => Effect.void }, emits: { Fetched: () => run } },
          )
          yield* engine.start(fetcher.name, "one")
          const pauses = [200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 60000, 60000]
          const scan = (yield* RecoveryReadiness).awaitReady
          for (const [i, pause] of pauses.entries()) {
            yield* ran(i + 1)
            const [job] = yield* waiting
            expect(job!.next_deliver_at).toBe(now + pause)
            // Prior claims on other runners do not count as refused saves.
            if (i === 0) yield* sql`UPDATE ${db.table("duties")} SET attempts=30 WHERE id=${job!.id}`
            if (i + 1 < pauses.length) {
              now += pause
              yield* scan
            }
          }
          expect(yield* (yield* Engine.StatechartOps).listParked(fetcher.name)).toEqual([])
          yield* db.pg ? sql`DROP TRIGGER ${refuse} ON ${on}` : sql`DROP TRIGGER ${refuse}`
          now += pauses.at(-1)!
          yield* scan
          yield* eventually(duties.list(target), (jobs) => !jobs.length)
          expect(runs).toHaveLength(pauses.length + 1)
          expect(Option.isSome((yield* engine.snapshot(fetcher.name, "one")).at(Idle))).toBe(true)
        }).pipe(
          Effect.provide(host(), { local: true }),
          wallTime(() => now),
        )
      }).pipe(Effect.provide(database({ prefix }).pipe(Layer.orDie))),
    limit,
  )

it.live("a purge after a refused claim leaves nothing for the second claim", () =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    const { db, duties } = store
    const target = { chartName: oldAlarm.name, instanceId: "ended" }
    const timers = { Bell: () => 3_600_000 }
    const original = yield* oldAlarm.registration({ timers })
    const options = { clusterPrefix: "refused_purge_c", recoveryIntervalMillis: 60_000 }
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.register(original)
      yield* engine.start(target.chartName, target.instanceId)
    }).pipe(Effect.provide(layerSingle(options), { local: true }))

    // Make the timer due for a claim without racing its separate alarm.
    const claim = duties.claim.bind(duties)
    duties.claim = (grant, _, ...args) => claim(grant, Number.MAX_SAFE_INTEGER, ...args)
    const refused = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const transaction = db.transaction.bind(db)
    db.transaction = (body) =>
      Effect.tapError(transaction(body), (error) =>
        error instanceof Engine.CheckpointIncompatible
          ? Effect.andThen(Deferred.succeed(refused, undefined), Deferred.await(resume))
          : Effect.void,
      )
    yield* Effect.gen(function* () {
      yield* newAlarm.register({ timers })
      const mailbox = yield* Mailbox
      yield* mailbox.wake(target)
      yield* Deferred.await(refused).pipe(Effect.timeout("10 seconds"))
      const declaration = Migration.make({
        from: oldAlarm,
        to: newAlarm,
        migrationId: "end",
        rejection: Schema.Never,
        migrate: (source) =>
          newAlarm.restore({
            _tag: "Interrupted",
            configuration: [],
            dispositions: [Migration.cancel(Option.getOrThrow(source.timer(Bell)))],
          }),
      })
      yield* SM.migrate({ declaration, instanceId: target.instanceId })
      expect(yield* Purge.purgeEndedTree(db, target)).toMatchObject({ purgedInstances: 1 })
      yield* Deferred.succeed(resume, undefined)
      yield* mailbox.wake(target)
      yield* eventually(
        db.sql`SELECT 1 FROM refused_purge_c_messages WHERE processed=false`,
        (r) => !r.length,
      )
      expect(yield* store.head(target)).toBeUndefined()
    }).pipe(
      Effect.ensuring(Deferred.succeed(resume, undefined)),
      Effect.provide(layerSingle({ ...options, migrationSources: [original] }), { local: true }),
    )
  }).pipe(Effect.provide(database({ prefix: "refused_purge" }))),
)

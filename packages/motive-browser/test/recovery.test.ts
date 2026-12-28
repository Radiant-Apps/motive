import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Layer, Logger, Option, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Migration, Retry, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import {
  BrowserGeneration,
  BrowserMigration as SM,
  IndexedDbDatabase,
  IndexedDbStorageService,
  type DutyRow,
} from "../src/internal.js"
import { taskOf } from "../src/BrowserRuntime.js"

const config = () => ({ database: "recovery", namespace: "worker", indexedDB: new IDBFactory() })
const storage = (options = config()) => IndexedDbStorage.layer(options)
const offline = (operation: string) =>
  new Engine.StorageError({ ...courier, operation, phase: "BeforeCommit", evidence: [] })

/** Let IndexedDB, the worker and the clock take turns until the answer arrives. */
function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean, step = 100) {
  return Effect.gen(function* () {
    for (let i = 0; i < 300; i++) {
      const value = yield* read
      if (done(value)) return value
      yield* TestClock.adjust(step)
    }
    return yield* Effect.die(new Error("The condition was never met"))
  })
}

const Told = Schema.TaggedStruct("Told", {})
const courierRules = Rules.of<typeof Courier>()
class Courier extends State.Atomic<Courier>()("Courier") {
  static rules = courierRules(this, ({ entry }) => [entry().emit(Told)])
}
const courierChart = Statechart.make(Courier)
const courier = { chartName: courierChart.name, instanceId: "owes" }
const tell = (effect: Effect.Effect<void>) =>
  BrowserStatechartEngine.layer(courierChart.toLayer({ emits: { Told: () => effect } }), {
    beforeReady: Effect.void,
  })
const Verify = Activity.make("Verify", { success: Schema.Void })
class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = Rules.of<typeof Verifying>()(this, ({ invoke, on }) => [invoke(Verify), on(Verify.Done)])
}
const checking = Statechart.named(Statechart.make(Verifying), courierChart.name)
const check = (effect: Effect.Effect<void>) =>
  BrowserStatechartEngine.layer(checking.toLayer({ activities: { Verify: () => effect } }), {
    beforeReady: Effect.void,
  })
class Changed extends State.Atomic<Changed>()("Changed") {}
const changed = BrowserStatechartEngine.layer(
  Statechart.named(Statechart.make(Changed), courierChart.name).toLayer(),
  { beforeReady: Effect.void },
)
const start = Effect.flatMap(Engine.StatechartEngine, (engine) =>
  engine.start(courier.chartName, courier.instanceId),
)

for (const reason of ["refused", "interrupted by a storage failure"])
  it.effect(`a notification ${reason} is delivered in the same worker after its release fails`, () =>
    Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      let runs = 0
      const seen: number[] = []
      let completions = 0
      const worker = tell(
        Effect.sync(() => {
          runs++
        }),
      )
      const flaky: DatabaseService = {
        ...store,
        releaseDuty: (...args) =>
          Effect.suspend(() =>
            seen.push(runs) <= 3 ? Effect.fail(offline("releaseDuty")) : store.releaseDuty(...args),
          ),
        completeDuty: (...args) =>
          Effect.suspend(() =>
            completions++ ? store.completeDuty(...args) : Effect.fail(offline("completeDuty")),
          ),
      }
      if (reason === "refused") {
        const begun = yield* Deferred.make<void>()
        yield* Effect.andThen(start, Deferred.await(begun)).pipe(
          Effect.provide(tell(Effect.andThen(Deferred.succeed(begun, undefined), Effect.never)), {
            local: true,
          }),
        )
        yield* until(store.listDuties(courier), ([d]) => d?.status === "pending").pipe(
          Effect.provide(changed, { local: true }),
          Effect.provideService(IndexedDbStorageService, flaky),
        )
        expect(seen).toEqual([0, 0, 0, 0])
        yield* TestClock.adjust(60_000)
        yield* until(store.listDuties(courier), (rows) => !rows.length).pipe(
          Effect.provide(worker, { local: true }),
        )
        expect(runs).toBe(1)
        return
      }
      yield* Effect.gen(function* () {
        yield* start
        yield* until(store.listDuties(courier), (rows) => !rows.length)
      }).pipe(
        Effect.provide(worker, { local: true }),
        Effect.provideService(IndexedDbStorageService, flaky),
      )
      // Retrying the release must not run the handler. The next delivery does.
      expect(seen).toEqual([1, 1, 1, 1])
      expect(runs).toBe(2)
    }).pipe(Effect.provide(storage())),
  )

for (const saved of [false, true])
  it.effect(
    saved
      ? "an incident whose reply was lost is recorded once"
      : "a failed Activity reuses its key until the worker can commit its incident",
    () =>
      Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        const keys: string[] = []
        let writes = 0
        const worker = BrowserStatechartEngine.layer(
          checking.toLayer({
            activities: {
              Verify: ({ idempotencyKey }) =>
                Effect.suspend(() => {
                  keys.push(idempotencyKey)
                  return Effect.die("Offline")
                }),
            },
          }),
          { beforeReady: Effect.void },
        )
        yield* Effect.gen(function* () {
          yield* start
          yield* until(store.head(courier), (row) => !!row?.incidentId && writes === (saved ? 1 : 3))
          // A repeat would be due every second.
          for (let i = 0; i < 30; i++) {
            yield* store.head(courier)
            yield* TestClock.adjust(100)
          }
          expect(yield* store.parkIncidents(courier.chartName)).toHaveLength(1)
          expect(yield* store.listDuties(courier)).toMatchObject([
            { status: "failed", attempts: saved ? 1 : 3 },
          ])
          expect(keys).toHaveLength(saved ? 1 : 3)
          expect(new Set(keys).size).toBe(1)
          expect(writes).toBe(saved ? 1 : 3)
        }).pipe(
          Effect.provide(worker, { local: true }),
          Effect.provideService(IndexedDbStorageService, {
            ...store,
            commitPark: (input) =>
              Effect.suspend(() => {
                if (++writes > 2) return store.commitPark(input)
                const lost = Effect.fail(offline("commitPark"))
                return saved ? Effect.andThen(store.commitPark(input), lost) : lost
              }),
          }),
        )
      }).pipe(Effect.provide(storage())),
  )

it.effect("closing the worker stops its retries and the next worker takes the work", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    let releases = 0
    yield* Effect.gen(function* () {
      yield* start
      yield* until(store.head(courier), () => releases > 2)
    }).pipe(
      Effect.provide(tell(Effect.void), { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        completeDuty: () => Effect.fail(offline("completeDuty")),
        releaseDuty: () =>
          Effect.suspend(() => {
            releases++
            return Effect.fail(offline("releaseDuty"))
          }),
      }),
    )
    const stopped = releases
    for (let i = 0; i < 30; i++) {
      yield* store.head(courier)
      yield* TestClock.adjust(100)
    }
    expect(releases).toBe(stopped)
    yield* until(store.listDuties(courier), (rows) => !rows.length).pipe(
      Effect.provide(tell(Effect.void), { local: true }),
    )
  }).pipe(Effect.provide(storage())),
)

const Run = Activity.make("Run", { success: Schema.Void })
const jobRules = Rules.of<typeof Job>()
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Finished])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = jobRules(this, ({ invoke, on }) => [invoke(Run), on(Run.Done, Finished)])
}
class Finished extends State.Done<Finished>()("Finished") {}
const job = Statechart.make(Job)

const Long = Activity.make("Long", { success: Schema.Never })
class Parent extends State.Atomic<Parent>()("Parent", {
  children: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) {
  static rules = Rules.of<typeof Parent>()(this, ({ invoke, on, spawn }) => [
    spawn(job),
    invoke(Long),
    on(job.Done).update(Parent, (): { children: number } => {
      throw new Error("a mistake in a rule")
    }),
    on(job.Defect),
    on(Long.Error),
  ])
}
const parentChart = Statechart.make(Parent)
it.effect("a machine that parks stops its Activities although the next write fails", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const target = { chartName: parentChart.name, instanceId: "parks" }
    const [begun, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let [parked, refused, stopped] = [false, 0, 0]
    const worker = BrowserStatechartEngine.layer(
      Layer.mergeAll(
        job.toLayer({ activities: { Run: () => Deferred.await(finish) } }),
        parentChart.toLayer({
          activities: {
            Long: () =>
              Effect.andThen(Deferred.succeed(begun, undefined), Effect.never).pipe(
                Effect.onInterrupt(() => Effect.sync(() => stopped++)),
              ),
          },
        }),
      ),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(target.chartName, target.instanceId)
      yield* Deferred.await(begun)
      yield* Deferred.succeed(finish, undefined)
      yield* until(
        Effect.sync(() => refused),
        (count) => count > 0,
      )
      expect((yield* store.head(target))?.incidentId).toBeTruthy()
      yield* until(
        Effect.sync(() => stopped),
        (count) => count > 0,
      )
      expect(stopped).toBe(1)
      expect(yield* (yield* Engine.StatechartOps).listParked(target.chartName)).toHaveLength(1)
    }).pipe(
      Effect.provide(worker, { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        commitPark: (input) =>
          Effect.tap(store.commitPark(input), () =>
            Effect.sync(() => {
              parked = true
            }),
          ),
        // The parent has taken over the outcome of its child, and says so here.
        completeDuty: (...args) =>
          Effect.suspend(() =>
            parked && !refused++ ? Effect.fail(offline("completeDuty")) : store.completeDuty(...args),
          ),
      }),
    )
  }).pipe(Effect.provide(storage())),
)

it.effect("an activity stopped for a migration resumes when giving its work back fails", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const target = { chartName: job.name, instanceId: "stopped" }
    let runs = 0
    const worker = BrowserStatechartEngine.layer(
      job.toLayer({
        activities: { Run: () => Effect.suspend(() => (runs++ ? Effect.void : Effect.never)) },
      }),
      { beforeReady: Effect.void },
    )
    let releases = 0
    const migration = yield* SM.storage(store)
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(job.name, target.instanceId)
      yield* until(store.head(target), () => runs === 1)
      const moved = yield* Effect.exit(
        SM.migrate({
          instanceId: target.instanceId,
          declaration: Migration.make({
            from: job,
            to: job,
            migrationId: "restart",
            rejection: Schema.Never,
            migrate: (source) =>
              job.restore({
                _tag: "Running",
                configuration: [new Job(), new Working()],
                dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Run)))],
              }),
          }),
        }),
      )
      expect(Exit.isFailure(moved)).toBe(true)
      yield* until(store.head(target), (row) => row?.status === "done")
      expect([runs, releases]).toEqual([2, 3])
    }).pipe(
      Effect.provide(worker, { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        migration: {
          ...migration,
          releaseStopped: (...args) =>
            Effect.suspend(() =>
              ++releases < 3 ? Effect.fail(offline("releaseStopped")) : migration.releaseStopped(...args),
            ),
        },
      }),
    )
  }).pipe(Effect.provide(storage())),
)

const Bell = Timer.relative("Bell")
const Backoff = Retry.make("Backoff")
const Check = Activity.make("Check", { success: Schema.Void, error: Schema.String })
const shiftRules = Rules.of<typeof Shift>()
class Shift extends State.Compound<Shift>()("Shift") {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open", {
  checked: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = shiftRules(this, ({ arm, invoke, on }) => [
    arm(Bell),
    invoke(Check).retry(Backoff),
    on(Check.Done).update(Open, () => ({ checked: true })),
    on(Check.Error),
    on(Bell.Done, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const shift = Statechart.make(Shift)
const shiftBindings = (check: () => Effect.Effect<void, string>) => ({
  timers: { Bell: () => 1000 },
  retries: { Backoff: () => Schedule.spaced(1000) },
  activities: { Check: check },
})
const nextRules = Rules.of<typeof NextShift>()
class NextShift extends State.Compound<NextShift>()("NextShift") {
  static states = States.make(() => [Staffed, Closed])
}
class Staffed extends State.Atomic<Staffed>()("Staffed") {
  static rules = nextRules(this, ({ arm, invoke, on }) => [
    arm(Bell),
    invoke(Check).retry(Backoff),
    on(Check.Done),
    on(Check.Error),
    on(Bell.Done, Closed),
  ])
}
const nextShift = Statechart.named(Statechart.make(NextShift), shift.name)

it.effect(
  "a storage failure leaves saved deadlines alone, waits between attempts and allows migration",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const store = yield* IndexedDbStorageService
      const target = { chartName: shift.name, instanceId: "night" }
      let checks = 0
      const bindings = shiftBindings(() =>
        Effect.suspend(() => (checks++ ? Effect.void : Effect.fail("Not yet"))),
      )
      const saved = [
        { kind: "Retry", nextDeliverAt: 1000 },
        { kind: "Timer", nextDeliverAt: 1000 },
      ]
      const deadlines = Effect.map(store.listDuties(target), (rows) =>
        rows.toSorted((a, b) => a.kind.localeCompare(b.kind)),
      )
      let broken = false
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(shift.name, target.instanceId)
        yield* until(deadlines, (rows) => rows.some((d) => d.kind === "Retry"), 0)
        broken = true
        yield* TestClock.adjust(1000)
        for (let i = 0; i < 100; i++) {
          expect(yield* deadlines).toMatchObject(saved)
          yield* TestClock.adjust(10)
        }
        for (const duty of yield* deadlines) {
          expect(duty.attempts).toBeGreaterThan(2)
          expect(duty.attempts).toBeLessThan(8)
        }
      }).pipe(
        Effect.provide(
          BrowserStatechartEngine.layer(shift.toLayer(bindings), { beforeReady: Effect.void }),
          { local: true },
        ),
        Effect.provideService(IndexedDbStorageService, {
          ...store,
          commitStep: (input) =>
            Effect.suspend(() => (broken ? Effect.fail(offline("commitStep")) : store.commitStep(input))),
        }),
      )
      expect(yield* deadlines).toMatchObject(saved)
      yield* Effect.gen(function* () {
        const moved = yield* SM.migrate({
          instanceId: target.instanceId,
          declaration: Migration.make({
            from: shift,
            to: nextShift,
            migrationId: "next",
            rejection: Schema.Never,
            migrate: (source) =>
              nextShift.restore({
                _tag: "Running",
                configuration: [new NextShift(), new Staffed()],
                dispositions: [
                  Migration.retain(Option.getOrThrow(source.timer(Bell)), Bell),
                  Migration.retain(Option.getOrThrow(source.activity(Check)), Check),
                ],
              }),
          }),
        })
        expect(moved._tag).toBe("Migrated")
        yield* until(store.head(target), (row) => row?.status === "done")
      }).pipe(
        Effect.provide(
          BrowserStatechartEngine.layer(nextShift.toLayer(bindings), {
            beforeReady: Effect.void,
            migrationSources: [yield* shift.registration(bindings)],
          }),
          { local: true },
        ),
      )
    }).pipe(Effect.provide(storage())),
)

const alarmRules = Rules.of<typeof Alarm>()
class Alarm extends State.Compound<Alarm>()("Alarm") {
  static states = States.make(() => [Armed, Rang])
}
class Armed extends State.Atomic<Armed>()("Armed") {
  static rules = alarmRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Rang)])
}
class Rang extends State.Done<Rang>()("Rang") {}
const alarm = Statechart.make(Alarm)
const damaged = { chartName: alarm.name, instanceId: "a-damaged" }
const healthy = { chartName: alarm.name, instanceId: "b-healthy" }
const alarms = BrowserStatechartEngine.layer(alarm.toLayer({ timers: { Bell: () => 1000 } }), {
  beforeReady: Effect.void,
})
/** Write a row past the store's checks. */
const writer = (options: ReturnType<typeof config>) =>
  Effect.gen(function* () {
    const raw = yield* IndexedDbDatabase.openExisting(options)
    return (store: string, value: object) =>
      IndexedDbDatabase.transaction(
        raw,
        [store],
        "readwrite",
        "strict",
        function* (tx) {
          yield* IndexedDbDatabase.request(
            tx.objectStore(store).put({ ...value, namespace: options.namespace }),
          )
        },
        (cause) => IndexedDbDatabase.accessError(options, "fixture", "WriteFailed", cause),
      )
  })
/** Two alarms are due at 1000. Hand back the raw database to damage one. */
const twoAlarms = (options: ReturnType<typeof config>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(alarm.name, damaged.instanceId)
      yield* engine.start(alarm.name, healthy.instanceId)
    }).pipe(Effect.provide(alarms, { local: true }))
    return yield* writer(options)
  })
/** What the worker warned about. The logger throws, which must stop nothing. */
function warnings() {
  const messages: string[] = []
  const layer = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel !== "Warn") return
      messages.push(String(message))
      throw new Error("logger")
    }),
  ])
  return { layer, count: (text: string) => messages.filter((m) => m.includes(text)).length }
}
/** Every heartbeat from a tab asks for another scan. */
const rescan = Effect.gen(function* () {
  const store = yield* IndexedDbStorageService
  const runtime = yield* BrowserGeneration
  for (let i = 0; i < 20; i++) {
    yield* runtime.nudgeDeadlines
    yield* store.head(healthy)
    yield* TestClock.adjust(1000)
  }
})

const unreadable: Record<string, (payload: string) => string> = {
  "malformed JSON": () => "{",
  null: () => "null",
  "an unknown kind": () => '{"kind":"FutureKind"}',
  "an incomplete payload": () => '{"kind":"Deliver"}',
  "a kind that is not a string": (payload) => JSON.stringify({ ...JSON.parse(payload), kind: ["Deliver"] }),
  "a payload for another kind of duty": () => '{"kind":"Emit","address":"Told"}',
}
for (const [name, damage] of Object.entries(unreadable))
  it.effect(`work saved as ${name} stays stored while other machines run`, () => {
    const options = config()
    return Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const put = yield* twoAlarms(options)
      const [duty] = yield* store.listDuties(damaged)
      const payloadJson = damage(duty!.payloadJson)
      yield* put("duties", { ...duty, payloadJson })
      yield* TestClock.adjust(1000)
      const log = warnings()
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(alarm.name, "c-new")
        yield* rescan
        for (const instanceId of [healthy.instanceId, "c-new"])
          expect(yield* store.head({ chartName: alarm.name, instanceId })).toMatchObject({ status: "done" })
        const move = Migration.make({
          from: alarm,
          to: alarm,
          migrationId: "move",
          rejection: Schema.Never,
          migrate: (source) =>
            alarm.restore({
              _tag: "Running",
              configuration: [new Alarm(), new Armed()],
              dispositions: [Migration.retain(Option.getOrThrow(source.timer(Bell)), Bell)],
            }),
        })
        expect(
          yield* Effect.flip(SM.migrate({ declaration: move, instanceId: damaged.instanceId })),
        ).toMatchObject({ _tag: "CheckpointIncompatible" })
      }).pipe(Effect.provide(alarms, { local: true }), Effect.provide(log.layer))
      expect(yield* store.head(damaged)).toMatchObject({ status: "running", incidentId: null })
      expect(yield* store.listDuties(damaged)).toEqual([{ ...duty, payloadJson }])
      expect(log.count("Cannot read saved work")).toBe(1)
      // A release that can read the work picks it up.
      yield* put("duties", { ...duty })
      yield* until(store.head(damaged), (row) => row?.status === "done").pipe(
        Effect.provide(alarms, { local: true }),
      )
    }).pipe(Effect.scoped, Effect.provide(storage(options)))
  })

for (const change of [{ attempt: 0 }, { key: null }])
  it.effect(`an activity saved with ${JSON.stringify(change)} stays stored`, () => {
    const options = config()
    return Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const target = { chartName: job.name, instanceId: "misplaced" }
      let runs = 0
      const worker = BrowserStatechartEngine.layer(
        job.toLayer({
          activities: { Run: () => Effect.suspend(() => (runs++ ? Effect.void : Effect.never)) },
        }),
        { beforeReady: Effect.void },
      )
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(job.name, target.instanceId)
        yield* until(store.head(target), () => runs === 1)
      }).pipe(Effect.provide(worker, { local: true }))
      const put = yield* writer(options)
      const [duty] = yield* store.listDuties(target)
      const payloadJson = JSON.stringify({ ...JSON.parse(duty!.payloadJson), ...change })
      yield* put("duties", { ...duty, payloadJson })
      const log = warnings()
      yield* rescan.pipe(Effect.provide(worker, { local: true }), Effect.provide(log.layer))
      expect(yield* store.listDuties(target)).toMatchObject([{ id: duty!.id, payloadJson }])
      expect(log.count("Cannot read saved work")).toBe(1)
      expect(runs).toBe(1)
      yield* put("duties", { ...duty })
      yield* until(store.head(target), (row) => row?.status === "done").pipe(
        Effect.provide(worker, { local: true }),
      )
    }).pipe(Effect.scoped, Effect.provide(storage(options)))
  })

const machine = { chartName: "Job", instanceId: "one" }
const run = { ref: "run", attempt: 1 }
const sent = (packet: object) => ({ header: { mountId: "mount", packet: { ...run, ...packet } } })
const published = sent({
  _tag: "Published",
  confirmation: { provider: "pool", path: ["file"], keyId: "7" },
})
const requester = { ...machine, mount: 0, ...run }
const badOrders = [undefined, null, 0, -1, 1.5, "3", 2 ** 53]
/** What each kind of duty looks like, and damage that would get it run or dropped by mistake. */
const work: ReadonlyArray<readonly [kind: string, task: object, ...damaged: object[]]> = [
  ["Activity", { kind: "Activity", mountId: "mount", ...run }, { attempt: 0 }, { key: null }, { ref: "" }],
  [
    "Timer",
    { kind: "Deliver", target: machine, message: sent({ _tag: "Timer" }) },
    {
      message: sent({ _tag: "Timer", attempt: 0 }),
    },
    { message: sent({ _tag: "Retry" }) },
  ],
  ["Retry", { kind: "Deliver", target: machine, message: sent({ _tag: "Retry" }) }, { target: {} }],
  [
    "ChildEmit",
    {
      kind: "Deliver",
      target: machine,
      message: sent({ _tag: "ChildEmit", address: "Told", n: 1 }),
    },
    { message: sent({ _tag: "ChildEmit", address: "Told", n: 0 }) },
  ],
  [
    "ChildOutcome",
    {
      kind: "Deliver",
      target: machine,
      message: sent({ _tag: "ChildOutcome", through: 0 }),
    },
    { message: sent({ _tag: "ChildOutcome", through: -1 }) },
  ],
  ["Birth", { kind: "Birth", target: machine }, { target: null }, { kind: "Cancel" }],
  ["Stop", { kind: "Cancel", target: machine }, { target: null }, { kind: "Birth" }],
  ["Send", { kind: "Send", target: machine, address: "Told" }, { address: null }],
  [
    "Emit",
    { kind: "Emit", address: "Told" },
    { address: null },
    {
      kind: "Deliver",
      target: machine,
      message: sent({ _tag: "Emit", epoch: 1, delivery: 1, through: 0, n: 1 }),
    },
  ],
  [
    "Wake",
    { kind: "Wake", target: requester },
    { target: { ...requester, attempt: 0 } },
    { target: { ...requester, key: 7 } },
    { target: { ...requester, ref: "" } },
    { target: { ...requester, mount: -1 } },
    { refusal: "Later" },
  ],
  ["Expiry", { kind: "Expiry", target: machine, provider: "pool", generation: "g" }, { generation: 1 }],
  [
    "Publish",
    {
      kind: "Settlement",
      provider: "pool",
      operation: { _tag: "Publish", order: 1 },
      confirmation: published,
    },
    { confirmation: undefined },
    { confirmation: sent({ _tag: "Timer" }) },
    { operation: { _tag: "Consume", order: 1 } },
    { operation: { _tag: "Publish", order: 1, disposition: "Succeeded" } },
    ...badOrders.map((order) => ({ operation: { _tag: "Publish", order } })),
    { target: machine },
  ],
  ...["Acknowledge", "Consume", "Expire"].map(
    (_tag) =>
      [
        _tag,
        {
          kind: "Settlement",
          provider: "pool",
          operation: { _tag, order: 1 },
        },
        ...badOrders.map((order) => ({ operation: { _tag, order } })),
        { operation: {} },
        { confirmation: published },
        { operation: { disposition: "Succeeded" } },
      ] as const,
  ),
  [
    "Release",
    { kind: "Settlement", provider: "pool", operation: { disposition: "Succeeded" } },
    { operation: {} },
    { operation: { _tag: "Consume", order: 1 } },
  ],
  [
    "Abandon",
    { kind: "Abandon", operation: { provider: "pool", grant: { arming: "run" } } },
    {
      operation: { provider: "pool" },
    },
  ],
]
for (const [kind, task, ...damaged] of work)
  it(`reads saved ${kind} work only when it is complete`, () => {
    const read = (value: object) => taskOf({ kind, payloadJson: JSON.stringify(value) })
    expect(read(task)).toEqual(task)
    expect(damaged.filter((change) => read({ ...task, ...change }))).toEqual([])
  })

for (const [name, change] of [
  ["of an unknown kind", { kind: "FutureKind", payloadJson: '{"kind":"FutureKind"}' }],
  ["of another machine", { instanceId: "c-other" }],
] as const)
  it.effect(`interrupting a machine leaves work ${name} stored under its timer's id`, () => {
    const options = config()
    return Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const put = yield* twoAlarms(options)
      const [duty] = yield* store.listDuties(damaged)
      const saved = { ...duty!, ...change }
      yield* put("duties", saved)
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).interrupt(alarm.name, damaged.instanceId)
      }).pipe(Effect.provide(alarms, { local: true }))
      expect(yield* store.head(damaged)).toMatchObject({ status: "interrupted" })
      expect(yield* store.listDuties(saved)).toContainEqual(saved)
    }).pipe(Effect.scoped, Effect.provide(storage(options)))
  })

it.effect("a damaged machine record does not stop the others and its work resumes once repaired", () => {
  const options = config()
  return Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const put = yield* twoAlarms(options)
    const raw = yield* IndexedDbDatabase.openExisting(options)
    const head = yield* IndexedDbDatabase.transaction(
      raw,
      ["heads"],
      "readonly",
      "strict",
      (tx) =>
        IndexedDbDatabase.request(
          tx.objectStore("heads").get([options.namespace, damaged.chartName, damaged.instanceId]),
        ),
      (cause) => IndexedDbDatabase.accessError(options, "fixture", "ReadFailed", cause),
    )
    yield* put("heads", { ...head, epoch: 0 })
    yield* TestClock.adjust(1000)
    const log = warnings()
    yield* Effect.gen(function* () {
      yield* rescan
      expect(yield* store.head(healthy)).toMatchObject({ status: "done" })
      expect(yield* Effect.flip(store.head(damaged))).toMatchObject({ _tag: "StorageError" })
      expect(yield* store.listDuties(damaged)).toMatchObject([{ status: "pending", attempts: 0 }])
      expect(log.count("Cannot recover machine")).toBe(1)
      yield* put("heads", head)
      yield* until(store.head(damaged), (row) => row?.status === "done", 1000)
    }).pipe(Effect.provide(alarms, { local: true }), Effect.provide(log.layer))
  }).pipe(Effect.scoped, Effect.provide(storage(options)))
})

/** Park the courier on an unhandled Activity defect, then change its saved copies. */
const parkedCourier = (options: ReturnType<typeof config>, worker: ReturnType<typeof check>) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const parked = store.parkIncidents(courier.chartName)
    const [record] = yield* Effect.andThen(
      start,
      until(parked, (rows) => rows.length > 0),
    ).pipe(Effect.provide(worker, { local: true }))
    const row = record!.duties[0]!
    const [duty] = yield* store.listDuties(courier)
    const raw = yield* IndexedDbDatabase.openExisting(options)
    const { namespace } = options
    const save = (change: Partial<DutyRow>, copies: "live" | "both") =>
      IndexedDbDatabase.transaction(
        raw,
        ["duties", "park_duties"],
        "readwrite",
        "strict",
        function* (tx) {
          const journal = JSON.parse(row.dutyJson)
          const dutyJson = JSON.stringify({ ...journal, delivery: { ...journal.delivery, ...change } })
          if (copies === "both") tx.objectStore("park_duties").put({ ...row, namespace, dutyJson })
          yield* IndexedDbDatabase.request(tx.objectStore("duties").put({ ...duty, namespace, ...change }))
        },
        (cause) => IndexedDbDatabase.accessError(options, "fixture", "WriteFailed", cause),
      )
    const request = (requestId: string) => ({
      target: courier,
      expectedIncidentId: record!.incident.incidentId,
      requestId,
    })
    return { save, request }
  })

for (const copies of ["live", "both"] as const)
  it.effect(
    copies === "live"
      ? "retrying a parked delivery checks the work that will run, not its copy in the incident"
      : "retrying a parked delivery this release cannot read keeps it for one that can",
    () => {
      const options = config()
      return Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        let online = false
        let told = 0
        const worker = check(
          Effect.suspend(() => {
            if (!online) return Effect.die("Offline")
            told++
            return Effect.void
          }),
        )
        const { save, request } = yield* parkedCourier(options, worker)
        online = true
        yield* save({ payloadJson: '{"kind":"FutureKind"}' }, copies)
        yield* Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          expect(yield* Effect.flip(ops.redriveParked(request("old")))).toMatchObject({
            _tag: "CheckpointIncompatible",
            artifact: "Duty",
          })
          expect(yield* store.head(courier)).toMatchObject({ status: "parked", resolving: null })
          expect(yield* store.listDuties(courier)).toMatchObject([{ status: "failed", attempts: 1 }])
          yield* save({}, copies)
          yield* ops.redriveParked(request("new"))
          yield* until(store.listDuties(courier), (rows) => !rows.length)
          expect(told).toBe(1)
          expect(yield* store.head(courier)).toMatchObject({ status: "running", incidentId: null })
        }).pipe(Effect.provide(worker, { local: true }))
      }).pipe(Effect.scoped, Effect.provide(storage(options)))
    },
  )

it.effect("interrupting a parked machine keeps failed work of an unknown kind", () => {
  const options = config()
  return Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const worker = check(Effect.die("Offline"))
    const { save, request } = yield* parkedCourier(options, worker)
    const future = { kind: "FutureKind", payloadJson: '{"kind":"FutureKind"}' }
    yield* save(future, "both")
    yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      expect(yield* ops.interruptParked(request("stop"))).toMatchObject({ outcome: "Interrupted" })
      yield* rescan
    }).pipe(Effect.provide(worker, { local: true }))
    expect(yield* store.head(courier)).toMatchObject({ status: "interrupted", incidentId: null })
    expect(yield* store.listDuties(courier)).toMatchObject([{ ...future, status: "pending", attempts: 1 }])
  }).pipe(Effect.scoped, Effect.provide(storage(options)))
})

for (const claimed of [true, false])
  it.effect(
    claimed
      ? "a claim whose reply was lost fails startup and the next worker runs the work"
      : "a claim that was not saved does not stop startup and is tried again",
    () => {
      const options = config()
      return Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        yield* twoAlarms(options)
        yield* TestClock.adjust(1000)
        let claims = 0
        const finished = Effect.forEach([damaged, healthy], (target) =>
          until(store.head(target), (row) => row?.status === "done"),
        )
        const started = yield* Effect.exit(
          (claimed ? Effect.void : finished).pipe(
            Effect.provide(alarms, { local: true }),
            Effect.provideService(IndexedDbStorageService, {
              ...store,
              claimDuties: (...args) =>
                Effect.suspend(() => {
                  if (++claims > 1) return store.claimDuties(...args)
                  const lost = new Engine.StorageError({
                    ...damaged,
                    operation: "claimDuties",
                    phase: claimed ? "AfterCommit" : "BeforeCommit",
                    evidence: [],
                  })
                  return claimed
                    ? Effect.andThen(store.claimDuties(...args), Effect.fail(lost))
                    : Effect.fail(lost)
                }),
            }),
          ),
        )
        expect(Exit.isSuccess(started)).toBe(!claimed)
        if (claimed) {
          const saved = yield* Effect.forEach([damaged, healthy], store.listDuties)
          expect(saved.flat().filter((row) => row.status === "delivering")).toMatchObject([{ attempts: 1 }])
          yield* finished.pipe(Effect.provide(alarms, { local: true }))
        }
      }).pipe(Effect.scoped, Effect.provide(storage(options)))
    },
  )

it.effect("a store that ignores the optional scan arguments does not make the worker spin", () =>
  Effect.gen(function* () {
    const options = config()
    yield* Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      yield* twoAlarms(options)
      yield* TestClock.adjust(1000)
      let scans = 0
      const next = BrowserStatechartEngine.layer(
        Statechart.named(Statechart.make(Changed), alarm.name).toLayer(),
        { beforeReady: Effect.void },
      )
      yield* Effect.gen(function* () {
        for (let i = 0; i < 100; i++) {
          yield* store.head(healthy)
          yield* TestClock.adjust(10)
        }
      }).pipe(
        Effect.provide(next, { local: true }),
        Effect.provideService(IndexedDbStorageService, {
          ...store,
          claimDuties: (grant, now, limit) => store.claimDuties(grant, now, limit),
          nextDutyDeadline: (name) =>
            Effect.suspend(() => {
              scans++
              return store.nextDutyDeadline(name)
            }),
        }),
      )
      expect(scans).toBeGreaterThan(1)
      expect(scans).toBeLessThan(10)
      expect(yield* store.listDuties(damaged)).toMatchObject([{ kind: "Timer", nextDeliverAt: 1000 }])
    }).pipe(Effect.scoped, Effect.provide(storage(options)))
  }),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

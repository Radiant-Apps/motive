import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Layer, Logger, Option, Schedule, Schema } from "effect"
import { IDBDatabase, IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, vi } from "vitest"
import { Activity, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { boom, journal, only } from "../../motive/test/author-errors.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { BrowserInspect, BrowserMigration, IndexedDbStorage } from "../src/index.js"
import { BrowserMigrationParticipant, IndexedDbStorageService } from "../src/internal.js"

/** Which transactions the browser refuses, as it does when the disk is full. */
let full: (stores: readonly string[], mode?: string) => boolean
let refused: string[]
const steps = (stores: readonly string[], mode?: string) => mode === "readwrite" && stores.includes("steps")
beforeEach(() => {
  full = () => false
  refused = []
  // oxlint-disable-next-line typescript/unbound-method -- It is called with its database below.
  const { transaction } = IDBDatabase.prototype
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    stores,
    mode,
    options,
  ) {
    const names = [stores].flat().map(String)
    if (!full(names, mode)) return transaction.call(this, stores, mode, options)
    refused.push(names.join())
    throw new DOMException("disk-secret", "QuotaExceededError")
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

type Store = IndexedDbStorageService["Service"]
let indexedDB: IDBFactory
const config = () => ({ database: "desk", namespace: "main", indexedDB: (indexedDB = new IDBFactory()) })
type Services =
  | Engine.StatechartEngine
  | Engine.StatechartOps
  | BrowserMigrationParticipant
  | IndexedDbStorageService
  | BrowserInspect
/** The worker's own engine, and a log. */
const logged = <E>(
  body: (log: ReturnType<typeof journal>) => Effect.Effect<void, E, Services>,
  change = (store: Store) => store,
  logger?: Layer.Layer<never>,
) =>
  Effect.suspend(() => {
    const log = journal()
    const worker = Layer.effectContext(
      Effect.gen(function* () {
        const runtime = yield* makeBrowserRuntime(change(yield* IndexedDbStorageService))
        return Context.make(Engine.StatechartEngine, runtime.driver).pipe(
          Context.add(Engine.StatechartOps, runtime.ops),
          Context.add(BrowserMigrationParticipant, runtime.migration),
        )
      }),
    )
    return body(log).pipe(
      Effect.provide(
        worker.pipe(
          Layer.provideMerge(IndexedDbStorage.layer(config())),
          Layer.provideMerge(logger ?? log.logger),
        ),
      ),
    )
  })
const eventually = (ready: () => boolean) =>
  Effect.sync(ready).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("8 seconds"),
  )

const Write = Schema.TaggedStruct("Write", {})
const Print = Activity.make("Print", { success: Schema.Void })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Print),
    on(Print.Done),
    on(Print.Error),
    on(Print.Defect),
    on(Write),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Write] })
const who = { chartName: desk.name, instanceId: "a" }
/** A desk that prints. Its printer throws each time once `jam` is done. */
const start = (jam: Effect.Effect<unknown>) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const begun = yield* Deferred.make<void>()
    const count = { runs: 0 }
    yield* desk.register({
      activities: {
        Print: () =>
          Deferred.succeed(begun, undefined).pipe(
            Effect.andThen(jam),
            Effect.andThen(
              Effect.sync(() => {
                count.runs++
                boom("print-secret")
              }),
            ),
          ),
      },
    })
    yield* engine.start(desk.name, "a")
    yield* Deferred.await(begun)
    return { engine, count }
  })

it.live("a request that the browser's database refuses is logged, and its caller gets only evidence", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine } = yield* start(Effect.never)
      const send = engine.send(desk.name, "a", { _tag: "Write" })
      full = steps
      const error = yield* Effect.flip(send)
      full = () => false
      expect(error).toMatchObject({ _tag: "StorageError", operation: "commitStep" })
      expect(JSON.stringify(error)).not.toContain("secret")
      expect(yield* only(log, "disk-secret")).toMatchObject({
        message: "The database failed a request.",
        annotations: who,
        cause: expect.stringContaining("QuotaExceededError"),
      })
      yield* send
      expect((yield* engine.snapshot(desk.name, "a")).seq).toBe(2)
    }),
  ),
)

it.live("a request that finds the database deleted does not log Motive's own reason", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine } = yield* start(Effect.never)
      indexedDB.deleteDatabase("desk")
      yield* Effect.sleep(50)
      expect(yield* Effect.flip(engine.snapshot(desk.name, "a"))).toMatchObject({ _tag: "StorageError" })
      yield* Effect.sleep(300)
      expect(log.entries.filter(({ level }) => level === "ERROR")).toEqual([])
    }),
  ),
)

it.live("an accepted event that waits for the browser's database is logged once, with the error", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine } = yield* start(Effect.never)
      full = steps
      yield* engine.send(desk.name, "a", { _tag: "Write" }, { discard: true })
      yield* eventually(() => refused.length > 2)
      full = () => false
      yield* engine
        .snapshot(desk.name, "a")
        .pipe(
          Effect.repeat({ until: ({ seq }) => seq === 2, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("8 seconds"),
        )
      expect(log.about("disk-secret")).toMatchObject([
        { level: "WARN", message: "Cannot apply accepted events", annotations: who },
      ])
    }),
  ),
)

const retried = "The database failed, so this work is tried again."
const at = { ...who, kind: "Activity", activity: "Print" }
for (const [name, reruns] of [
  ["while the disk is full", false],
  ["while only its result does not fit", true],
] as const)
  it.live("work that is tried again " + name + " is logged once", () =>
    logged((log) =>
      Effect.gen(function* () {
        const jam = yield* Deferred.make<void>()
        const { count } = yield* start(Deferred.await(jam))
        let saved = 0
        full = (stores, mode) => {
          if (!steps(stores, mode)) return false
          // A new run is saved before its handler runs.
          if (reruns && saved === count.runs) return false
          saved = count.runs
          return true
        }
        yield* Deferred.succeed(jam, undefined)
        yield* eventually(() => refused.length > 3)
        expect(count.runs > 3).toBe(reruns)
        expect(log.about("disk-secret")).toMatchObject([
          { level: "WARN", message: retried, annotations: at },
        ])
        expect(log.about("print-secret")).toMatchObject([
          { level: "ERROR", message: expect.stringMatching(/could not confirm/), annotations: at },
        ])
        full = () => false
        yield* eventually(() => log.about("print-secret").length > 1)
        expect(log.about("print-secret")[1]).toMatchObject({
          message: "The state machine handled the failure.",
        })
        expect(log.about("disk-secret")).toHaveLength(1)
      }),
    ),
  )

it.live("a result that cannot be saved is logged once while the worker tries again", () =>
  logged((log) =>
    Effect.gen(function* () {
      const jam = yield* Deferred.make<void>()
      const { count } = yield* start(Deferred.await(jam))
      full = (_stores, mode) => mode === "readwrite"
      yield* Deferred.succeed(jam, undefined)
      yield* eventually(() => refused.filter((stores) => stores === "heads,duties").length > 2)
      expect(log.about("disk-secret")).toMatchObject([
        { level: "WARN", message: retried, annotations: at },
        { level: "WARN", message: "Could not save the result of a browser duty", annotations: who },
      ])
      expect(count.runs).toBe(1)
      full = () => false
      yield* eventually(() => count.runs === 2)
    }),
  ),
)

const offline = new Engine.StorageError({ ...who, operation: "offline", phase: "Read", evidence: [] })
let online = true
let scans = 0
it.live("a scan that fails is logged once until it succeeds", () =>
  logged(
    (log) =>
      Effect.gen(function* () {
        yield* start(Effect.never)
        const failed = () =>
          log.entries.filter(({ message }) => JSON.stringify(message).includes("offline"))
        for (const times of [1, 2]) {
          online = false
          scans = 0
          yield* (yield* BrowserMigrationParticipant).wake
          yield* eventually(() => scans > 3)
          expect(failed()).toHaveLength(times)
          online = true
          scans = 0
          yield* eventually(() => scans > 0)
          yield* Effect.sleep(50)
        }
        expect(failed()[0]).toMatchObject({ level: "WARN", message: ["Browser recovery", "offline"] })
      }),
    (store) => ({
      ...store,
      nextDutyDeadline: (...args) =>
        Effect.suspend(() => {
          scans++
          return online ? store.nextDutyDeadline(...args) : Effect.fail(offline)
        }),
    }),
  ),
)

const thrown = () => {
  throw new DOMException("disk-secret", "UnknownError")
}
for (const [name, options] of [
  [
    "refuses to open",
    () => ({ ...config(), indexedDB: Object.assign(new IDBFactory(), { open: thrown }) }),
  ],
  [
    "cannot create its tables",
    () => {
      vi.spyOn(IDBDatabase.prototype, "createObjectStore").mockImplementation(thrown)
      return config()
    },
  ],
  [
    "cannot be written",
    () => {
      full = (stores) => stores.includes("meta")
      return config()
    },
  ],
] as const)
  it.live("the original error of a database that " + name + " is logged once", () => {
    const log = journal()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Effect.scoped(Layer.build(IndexedDbStorage.layer(options()))))
      expect(error).toMatchObject({ _tag: "IndexedDbStoreAccessError", evidence: [{ kind: "Fail" }] })
      expect(JSON.stringify(error)).not.toContain("secret")
      expect(yield* only(log, "disk-secret")).toMatchObject({
        message: "The database could not be opened.",
        annotations: { database: "desk", namespace: "main" },
      })
    }).pipe(Effect.provide(log.logger))
  })

it.live("an option that the store refuses says why itself and is not logged", () => {
  const log = journal()
  return Effect.gen(function* () {
    const layer = IndexedDbStorage.layer({ ...config(), retention: -1 })
    expect(yield* Effect.flip(Effect.scoped(Layer.build(layer)))).toMatchObject({
      reason: "InvalidRetention",
    })
    expect(log.entries).toEqual([])
  }).pipe(Effect.provide(log.logger))
})

it.live("a worker that cannot start because of its database logs the original error", () => {
  const log = journal()
  return Effect.gen(function* () {
    const runtime = yield* makeBrowserRuntime(yield* IndexedDbStorageService, {}, true)
    yield* desk
      .register({ activities: { Print: () => Effect.never } })
      .pipe(Effect.provideService(Engine.StatechartEngine, runtime.driver))
    full = () => true
    expect(yield* Effect.flip(runtime.awaitReady)).toMatchObject({ _tag: "StorageError" })
    expect(yield* only(log, "disk-secret")).toMatchObject({ message: "The database failed a request." })
  }).pipe(Effect.provide(Layer.provideMerge(IndexedDbStorage.layer(config()), log.logger)), Effect.scoped)
})

const padRules = Rules.of<typeof Pad>()
class Pad extends State.Atomic<Pad>()("Pad") {
  static rules = padRules(this, ({ on }) => [on(Write)])
}
const pad = Statechart.make(Pad, { accepts: [Write] })
const declaration = Migration.make({
  from: pad,
  to: pad,
  migrationId: "v2",
  rejection: Schema.Never,
  migrate: () => pad.restore({ _tag: "Running", configuration: [new Pad()] }),
})
/** The application's own code in the worker calls these, and gets the error as it is. */
const direct = <A, E>(
  name: string,
  call: Effect.Effect<A, E, Services>,
  message = "The database failed a request.",
  refuses: typeof full = () => true,
) =>
  it.live("an error of the database is logged once: " + name, () =>
    logged((log) =>
      Effect.gen(function* () {
        yield* pad.register()
        yield* (yield* Engine.StatechartEngine).start(pad.name, "a")
        full = refuses
        const error = yield* Effect.flip(call)
        full = () => false
        expect(refused).not.toEqual([])
        expect(JSON.stringify(error)).not.toContain("secret")
        expect(yield* only(log, "disk-secret")).toMatchObject({ message })
      }),
    ),
  )
direct(
  "listParked",
  Effect.flatMap(Engine.StatechartOps, (ops) => ops.listParked(pad.name)),
)
direct(
  "disposition",
  Effect.flatMap(Engine.StatechartOps, (ops) => ops.disposition(who, "r")),
)
direct(
  "BrowserInspect",
  Effect.flatMap(BrowserInspect, (inspect) => inspect.headCheckpoint(who)),
)
direct(
  "validate",
  Effect.flatMap(IndexedDbStorageService, (store) => store.validate),
  "The saved machines could not be checked.",
)
direct("BrowserMigration.abort", BrowserMigration.abort({ epoch: "e" }))
const migrate = BrowserMigration.migrate({ declaration, instanceId: "a" })
direct(
  "a migration that cannot be read",
  migrate,
  "The migration failed and the machine did not change.",
  (stores, mode) => mode === "readonly" && stores[0] === "members",
)
direct("a migration that cannot be saved", migrate, undefined, steps)

const lost = (operation: string) =>
  new Engine.StorageError({ ...who, operation, phase: "BeforeCommit", evidence: [] })
/** Fail these calls of the store, once each, with an error that has no original. */
const failing = (
  store: Store,
  turns: Record<"commitStep" | "releaseDuty" | "nextDutyDeadline", number>,
) => {
  const once = <A extends readonly unknown[], B, E, R>(
    name: keyof typeof turns,
    call: (...args: A) => Effect.Effect<B, E, R>,
  ) => {
    return (...args: A) =>
      Effect.suspend((): Effect.Effect<B, E | Engine.StorageError, R> =>
        turns[name]-- > 0 ? Effect.fail(lost(name)) : call(...args),
      )
  }
  return {
    ...store,
    commitStep: once("commitStep", store.commitStep),
    releaseDuty: once("releaseDuty", store.releaseDuty),
    nextDutyDeadline: once("nextDutyDeadline", store.nextDutyDeadline),
  }
}
for (const [what, turns] of [
  ["a result", { commitStep: 1, releaseDuty: 0, nextDutyDeadline: 0 }],
  ["work that is given back", { commitStep: 1, releaseDuty: 1, nextDutyDeadline: 0 }],
  ["a scan", { commitStep: 0, releaseDuty: 0, nextDutyDeadline: 1 }],
] as const)
  it.live("a logger that throws does not stop a machine when the database fails: " + what, () => {
    const left = { commitStep: 0, releaseDuty: 0, nextDutyDeadline: 0 }
    const throwing = Logger.layer([Logger.make(() => boom("logger-secret"))])
    return logged(
      () =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          let runs = 0
          yield* desk.register({
            activities: { Print: () => Effect.sync(() => runs++ || Object.assign(left, turns)) },
          })
          for (const instanceId of ["a", "b"]) {
            yield* engine.start(desk.name, instanceId)
            yield* engine
              .snapshot(desk.name, instanceId)
              .pipe(
                Effect.repeat({ until: ({ seq }) => seq > 1, schedule: Schedule.spaced("10 millis") }),
                Effect.timeout("6 seconds"),
              )
            yield* eventually(() => Object.values(left).every((turn) => turn <= 0))
          }
        }),
      (store) => failing(store, left),
      throwing,
    )
  })

it.live("an exception is logged although the database failed the run before it", () =>
  logged((log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      let [runs, unsaved] = [0, 0]
      yield* desk.register({
        activities: {
          Print: () => Effect.sync(() => (++runs === 2 ? boom("second-secret") : undefined)),
        },
      })
      full = (stores, mode) => {
        // Neither of the first two results fits.
        if (!steps(stores, mode) || runs > 2 || unsaved === runs) return false
        unsaved = runs
        return true
      }
      yield* engine.start(desk.name, "a")
      yield* eventually(() => runs === 3)
      expect(yield* only(log, "second-secret")).toMatchObject({
        message: expect.stringMatching(/could not confirm/),
        annotations: at,
      })
      expect(log.about("disk-secret")).toHaveLength(1)
    }),
  ),
)

const Told = Schema.TaggedStruct("Told", {})
const tellRules = Rules.of<typeof Teller>()
class Teller extends State.Atomic<Teller>()("Teller") {
  static rules = tellRules(this, ({ entry }) => [entry().emit(Told)])
}
const teller = Statechart.make(Teller)
it.live("a failure of the database is logged again after a redrive", () => {
  let [calls, fails] = [0, 1]
  return logged(
    (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        yield* teller.register(
          {
            emits: { Told: () => (++calls === 2 ? boom("emit-secret") : Effect.void) },
          },
          { redelivery: { maxAttempts: 1 } },
        )
        yield* engine.start(teller.name, "a")
        yield* eventually(() => log.about("emit-secret").length > 0)
        expect(log.about("unsaved")).toHaveLength(1)
        const store = yield* IndexedDbStorageService
        const [job] = yield* store.listDuties({ chartName: teller.name, instanceId: "a" })
        expect(job?.status).toBe("exhausted")
        expect(yield* ops.listParked(teller.name)).toEqual([])
        fails = 2
        yield* ops.redriveOutbox(teller.name, "a", [job!.id])
        yield* eventually(() => calls === 5)
        expect(log.about("unsaved")).toHaveLength(2)
      }),
    (store) => ({
      ...store,
      completeDuty: (...args) =>
        Effect.suspend(() => (fails-- > 0 ? Effect.fail(lost("unsaved")) : store.completeDuty(...args))),
    }),
  )
})

const Tick = Schema.TaggedStruct("Tick", {})
const Count = Activity.make("Count", { success: Schema.Void, sends: [Tick], emits: [Told] })
const meterRules = Rules.of<typeof Meter>()
class Meter extends State.Atomic<Meter>()("Meter", {
  ticks: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = meterRules(this, ({ invoke, on }) => [
    invoke(Count),
    on(Count.Done),
    on(Tick).update(this, ({ state }) => ({ ticks: state.ticks + 1 })),
  ])
}
const meter = Statechart.make(Meter)
const counted = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(meter.name, "a")
  const done = yield* engine
    .snapshot(meter.name, "a")
    .pipe(
      Effect.repeat({ until: (frame) => !frame.activities.length, schedule: Schedule.spaced("10 millis") }),
      Effect.timeout("8 seconds"),
    )
  return done
})
for (const kind of ["send", "discard", "emit"])
  it.live("an Activity waits out a full disk during " + kind + " and logs the outage once", () =>
    logged((log) =>
      Effect.gen(function* () {
        let runs = 0
        let left = 0
        const got: unknown[] = []
        full = (stores, mode) => steps(stores, mode) && left-- > 0
        yield* meter.register({
          activities: {
            Count: ({ send, emit }) =>
              Effect.gen(function* () {
                runs++
                yield* send(Tick)
                left = 3
                got.push(
                  yield* kind === "emit"
                    ? emit(Told)
                    : kind === "discard"
                      ? send(Tick, {}, { discard: true })
                      : send(Tick),
                )
                yield* send(Tick)
              }),
          },
        })
        const done = yield* counted
        expect(yield* (yield* Engine.StatechartOps).listParked(meter.name)).toEqual([])
        expect(done.states[0]).toMatchObject({ ticks: kind === "emit" ? 2 : 3 })
        expect(got).toEqual([kind === "send" ? { outcome: "Handled" } : undefined])
        expect(runs).toBe(1)
        expect(refused).toHaveLength(3)
        expect(log.about("disk-secret")).toMatchObject([
          {
            level: "WARN",
            message: expect.stringMatching(/waiting to deliver/),
            annotations: { chartName: "Meter", instanceId: "a", activity: "Count" },
            cause: expect.stringMatching(/QuotaExceededError[^]*\n\s+at /),
          },
        ])
        expect(log.about("DeliveryGap")).toEqual([])
        expect(log.about(retried)).toEqual([])
      }),
    ),
  )

for (const kind of ["send", "discard", "emit"])
  it.live("a lost commit reply during " + kind + " restarts only a handler that needs the answer", () => {
    let runs = 0
    let lose = false
    let replies = 0
    return logged(
      (log) =>
        Effect.gen(function* () {
          yield* meter.register({
            activities: {
              Count: ({ send, emit }) =>
                Effect.gen(function* () {
                  if (++runs === 1) {
                    lose = true
                    if (kind === "emit") yield* emit(Told)
                    else if (kind === "discard") yield* send(Tick, {}, { discard: true })
                    else {
                      yield* send(Tick)
                      replies++
                    }
                  }
                  yield* send(Tick)
                }),
            },
          })
          const done = yield* counted
          expect(yield* (yield* Engine.StatechartOps).listParked(meter.name)).toEqual([])
          expect(lose).toBe(false)
          expect(runs).toBe(kind === "send" ? 2 : 1)
          expect(replies).toBe(0)
          expect(done.states[0]).toMatchObject({ ticks: kind === "emit" ? 1 : 2 })
          expect(log.about("DeliveryGap")).toEqual([])
        }),
      (store) => ({
        ...store,
        commitStep: (...args) =>
          Effect.tap(store.commitStep(...args), () => {
            if (!lose) return Effect.void
            lose = false
            return Effect.fail(lost("commitStep"))
          }),
      }),
    )
  })

const officeRules = Rules.of<typeof Office>()
class Office extends State.Atomic<Office>()("Office") {
  static rules = officeRules(this, ({ entry, invoke, on }) => [
    entry().emit(Told),
    invoke(Print),
    on(Print.Done),
  ])
}
const office = Statechart.make(Office)
it.live(
  "an independent notification logs a persistent database failure once through decision redrive",
  () => {
    let [runs, unsaved] = [0, true]
    return logged(
      (log) =>
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const store = yield* IndexedDbStorageService
          yield* office.register({
            emits: { Told: () => Effect.void },
            activities: {
              Print: () =>
                Effect.suspend(() =>
                  ++runs > 1
                    ? Effect.void
                    : Effect.andThen(
                        Effect.orDie(eventually(() => log.about("unsaved").length > 0)),
                        Effect.sync(() => boom("print-secret")),
                      ),
                ),
            },
          })
          yield* (yield* Engine.StatechartEngine).start(office.name, "a")
          yield* only(log, "print-secret")
          const [incident] = yield* ops.listParked(office.name)
          expect(log.about("unsaved")).toHaveLength(1)
          yield* ops.redriveParked({ target: incident!.target, expectedIncidentId: incident!.incidentId })
          yield* eventually(() => runs === 2)
          unsaved = false
          yield* store
            .listDuties(incident!.target)
            .pipe(
              Effect.repeat({ until: (rows) => rows.length === 0, schedule: Schedule.spaced("10 millis") }),
              Effect.timeout("8 seconds"),
            )
          expect(log.about("unsaved")).toHaveLength(1)
        }),
      (store) => ({
        ...store,
        completeDuty: (...args) =>
          Effect.suspend(() => (unsaved ? Effect.fail(lost("unsaved")) : store.completeDuty(...args))),
      }),
    )
  },
)

const binderRules = Rules.of<typeof Binder>()
class Binder extends State.Atomic<Binder>()("Binder") {
  static rules = binderRules(this, ({ spawn }) => [spawn(pad)])
}
const binder = Statechart.make(Binder)
it.live("an error of the database is logged once: a migration that cancels a child", () =>
  logged((log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* pad.register()
      yield* binder.register()
      yield* engine.start(binder.name, "a")
      const store = yield* IndexedDbStorageService
      yield* store
        .listDuties({ chartName: binder.name, instanceId: "a" })
        .pipe(
          Effect.repeat({ until: (rows) => rows.length === 0, schedule: Schedule.spaced("5 millis") }),
          Effect.timeout("4 seconds"),
        )
      const replace = Migration.make({
        from: binder,
        to: binder,
        migrationId: "replace",
        rejection: Schema.Never,
        migrate: (source) =>
          Effect.suspend(() => {
            full = steps
            const child = Option.getOrThrow(source.child(pad))
            return binder.restore({
              _tag: "Running",
              configuration: [new Binder()],
              dispositions: [Migration.replace(child, pad)],
            })
          }),
      })
      const error = yield* Effect.flip(BrowserMigration.migrate({ declaration: replace, instanceId: "a" }))
      full = () => false
      expect(error).toMatchObject({ _tag: "StorageError" })
      expect(JSON.stringify(error)).not.toContain("secret")
      expect((yield* only(log, "disk-secret")).annotations).toMatchObject({ chartName: pad.name })
    }),
  ),
)

const roomRules = Rules.of<typeof Room>()
class Room extends State.Compound<Room>()("Room") {
  static states = States.make(() => [Printing, Resting])
}
class Printing extends State.Atomic<Printing>()("Printing") {
  static rules = roomRules(this, ({ invoke, on }) => [invoke(Print), on(Print.Done), on(Write, Resting)])
}
class Resting extends State.Atomic<Resting>()("Resting") {}
const room = Statechart.make(Room, { accepts: [Write] })
it.live("an error of the database is logged once: a migration that gives back stopped work", () =>
  logged((log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const begun = yield* Deferred.make<void>()
      yield* room.register({
        activities: { Print: () => Effect.andThen(Deferred.succeed(begun, undefined), Effect.never) },
      })
      yield* engine.start(room.name, "a")
      yield* Deferred.await(begun)
      const rest = Migration.make({
        from: room,
        to: room,
        migrationId: "rest",
        rejection: Schema.Never,
        migrate: (source) =>
          Effect.suspend(() => {
            full = (stores, mode) =>
              mode === "readwrite" && stores.join() === "duties" && refused.length === 0
            return room.restore({
              _tag: "Running",
              configuration: [new Room(), new Resting()],
              dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Print)))],
            })
          }),
      })
      const error = yield* Effect.flip(BrowserMigration.migrate({ declaration: rest, instanceId: "a" }))
      expect(refused).toEqual(["duties"])
      expect(error).toMatchObject({ _tag: "StorageError" })
      expect(yield* only(log, "disk-secret")).toMatchObject({
        message: "The database failed a request.",
        annotations: { chartName: room.name, instanceId: "a" },
      })
    }),
  ),
)

// The worker knows only in its memory what the log already has.
const kept = new Set<ReadonlyMap<unknown, unknown>>()
// oxlint-disable-next-line typescript/unbound-method -- It is called with its map below.
const { set } = Map.prototype
afterEach(() => {
  Map.prototype.set = set
  kept.clear()
})
for (const stop of ["a step", "a migration"])
  it.live("work that failed and was then stopped by " + stop + " leaves nothing behind", () =>
    logged((log) =>
      Effect.gen(function* () {
        Map.prototype.set = function (key: unknown, value: unknown) {
          if (value instanceof Set && value.has("database")) kept.add(this)
          return set.call(this, key, value)
        }
        const engine = yield* Engine.StatechartEngine
        let runs = 0
        yield* room.register({
          activities: {
            Print: () =>
              Effect.suspend(() => {
                if (runs++) return Effect.never
                full = (stores, mode) => steps(stores, mode) && refused.length === 0
                return Effect.void
              }),
          },
        })
        yield* engine.start(room.name, "a")
        yield* eventually(() => log.about(retried).length > 0)
        expect(Array.from(kept, ({ size }) => size)).toEqual([1])
        if (stop === "a step") yield* engine.send(room.name, "a", { _tag: "Write" })
        else {
          const declaration = Migration.make({
            from: room,
            to: room,
            migrationId: "rest",
            rejection: Schema.Never,
            migrate: (source) =>
              room.restore({
                _tag: "Running",
                configuration: [new Room(), new Resting()],
                dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Print)))],
              }),
          })
          yield* BrowserMigration.migrate({ declaration, instanceId: "a" })
        }
        expect(Array.from(kept, ({ size }) => size)).toEqual([0])
      }),
    ),
  )

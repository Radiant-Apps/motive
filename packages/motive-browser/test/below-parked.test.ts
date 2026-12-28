import { legacyIncident } from "./legacy-incident.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { belowParked, charts } from "../../motive/test/below-parked.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const storage = () =>
  IndexedDbStorage.layer({ database: "below", namespace: "main", indexedDB: new IDBFactory() })

it.effect("a step below a parked machine waits, and its handlers do not run again", () =>
  belowParked(
    BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(Layer.provide(storage())),
  ),
)

const Rang = Activity.make("Rang", { success: Schema.Void })
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", { input: Schema.Struct({ pen: Pen.Input }), success: Schema.Void })
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk") {
  static states = States.make(() => [Writing, Resting])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })),
    on([Write.Done, Write.Error], Resting),
  ])
}
class Resting extends State.Atomic<Resting>()("Resting") {}
const clerk = Statechart.make(Clerk)
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ provide, spawn, on, invoke }) => [
    provide(Pen),
    spawn(clerk),
    on(clerk.Defect),
    invoke(Rang),
    on(Rang.Done),
  ])
}
const desk = Statechart.make(Desk)

it.effect("the next worker gives back a permit although the machine above is parked", () =>
  Effect.gen(function* () {
    const begun = yield* Deferred.make<void>()
    const fail = yield* Deferred.make<void>()
    const returned = yield* Deferred.make<void>()
    const worker = (releaseGrant: () => Effect.Effect<unknown>) =>
      BrowserStatechartEngine.layer(
        Layer.merge(
          clerk.toLayer({ activities: { Write: () => Effect.void } }),
          desk
            .toLayer({
              activities: {
                Rang: () => Effect.andThen(Deferred.await(fail), Effect.die(new Error("No bell"))),
              },
            })
            .pipe(
              Layer.provide(
                Pen.toLayer(
                  Pen.of({
                    acquire: ({ key }) => Effect.succeed(key),
                    release: () => Effect.void,
                    releaseGrant: () => Effect.asVoid(releaseGrant()),
                  }),
                ),
              ),
            ),
        ),
        { beforeReady: Effect.void },
      )
    const parked = Effect.flatMap(Engine.StatechartOps, (ops) => ops.listParked(desk.name))
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(desk.name, "one")
      yield* Deferred.await(begun)
      yield* Deferred.succeed(fail, undefined)
      while (!(yield* parked).length) yield* TestClock.adjust(100)
    }).pipe(
      Effect.provide(
        worker(() => Effect.andThen(Deferred.succeed(begun, undefined), Effect.never)),
        { local: true },
      ),
    )
    yield* Effect.gen(function* () {
      yield* Deferred.await(returned)
      expect(yield* parked).toHaveLength(1)
    }).pipe(
      Effect.provide(
        worker(() => Deferred.succeed(returned, undefined)),
        { local: true },
      ),
    )
  }).pipe(Effect.provide(storage())),
)

/** A store with faults. `fault` sees the work that a step takes, or else the status
 * that the step saves, and can change the save. */
const faulty = (fault: (work: string) => ((save: Save) => Save) | "legacy" | undefined) =>
  Layer.effect(
    IndexedDbStorageService,
    Effect.map(IndexedDbStorageService, (store): DatabaseService => {
      const works = new Map<string, string>()
      return {
        ...store,
        claimDuties: (...args) =>
          Effect.tap(store.claimDuties(...args), (rows) =>
            Effect.sync(() => {
              for (const row of rows) works.set(row.id, row.chartName + " " + row.kind)
            }),
          ),
        commitStep: (input) => {
          const save = store.commitStep(input)
          const work = works.get(input.consumeDuty?.id ?? "") ?? input.status
          const action = fault(work)
          if (action === "legacy")
            return legacyIncident(input.target, work.split(" ")[1]).pipe(
              Effect.provideService(IndexedDbStorageService, store),
              Effect.andThen(failed("Unknown")),
            )
          return action?.(save) ?? save
        },
      }
    }),
  ).pipe(Layer.provideMerge(storage()))
type Save = Effect.Effect<void, Engine.StorageError>
const failed = (phase: "BeforeCommit" | "Unknown") =>
  Effect.fail(
    new Engine.StorageError({
      chartName: "",
      instanceId: "",
      operation: "commitStep",
      phase,
      evidence: [],
    }),
  )

/** Let the database, the worker and the clock take turns. */
const pass = (seconds: number) =>
  Effect.repeat(Effect.andThen(TestClock.adjust(100), TestClock.withLive(Effect.sleep("1 millis"))), {
    times: seconds * 10,
  })
/** Wait for a result, but not for ever. */
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 100 && !done(); i++) yield* pass(1)
  })
const listed = (chartName: string) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    while (true) {
      const [record] = yield* store.parkIncidents(chartName)
      const incident = record?.incident
      if (incident)
        return {
          target: { chartName, instanceId: incident.instanceId },
          expectedIncidentId: incident.incidentId,
          requestId: "resolve",
        }
      yield* pass(0.1)
    }
  })

const Hello = Schema.TaggedStruct("Hello", {})
const Heard = Schema.TaggedStruct("Heard", {})
const Read = Activity.make("Read", { success: Schema.Void, sends: [Hello] })
const readerRules = Rules.of<typeof Reader>()
class Reader extends State.Atomic<Reader>()("Reader") {
  static rules = readerRules(this, ({ invoke, on }) => [
    invoke(Read),
    on([Read.Done, Read.Error]),
    on(Hello).emit(Heard),
  ])
}
const reader = Statechart.make(Reader)
const Nap = Timer.relative("Nap")
const roomRules = Rules.of<typeof Room>()
class Room extends State.Compound<Room>()("Room") {
  static states = States.make(() => [Quiet, Napping])
  static rules = roomRules(this, ({ spawn, on }) => [spawn(reader), on(reader.Defect)])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = roomRules(this, ({ on }) => [on(reader.emits.Heard, Napping)])
}
class Napping extends State.Atomic<Napping>()("Napping") {
  static rules = roomRules(this, ({ arm, on }) => [arm(Nap), on(Nap.Done)])
}
const room = Statechart.make(Room)
const houseRules = Rules.of<typeof House>()
class House extends State.Atomic<House>()("House") {
  static rules = houseRules(this, ({ spawn, on, invoke }) => [
    spawn(room),
    on(room.Defect),
    invoke(Rang),
    on(Rang.Done),
  ])
}
const house = Statechart.make(House)

it.effect("only the work that a redrive names passes a parked machine, not what its steps cause", () => {
  const read = Deferred.makeUnsafe<void>()
  const rung = Deferred.makeUnsafe<void>()
  let offline = true
  let reads = 0
  let naps = 0
  const fail = Deferred.makeUnsafe<void>()
  let ring: Effect.Effect<void> = Effect.andThen(Deferred.await(fail), Effect.die(new Error("No bell")))
  const worker = BrowserStatechartEngine.layer(
    Layer.mergeAll(
      reader.toLayer({
        activities: {
          Read: ({ send }) =>
            Effect.suspend(() =>
              ++reads === 1 ? Deferred.await(read) : Effect.andThen(send(Hello.make({})), Effect.never),
            ),
        },
      }),
      room.toLayer({ timers: { Nap: () => Effect.sync(() => (naps++, "1 hour")) } }),
      house.toLayer({ activities: { Rang: () => Effect.suspend(() => ring) } }),
    ),
    { beforeReady: Effect.void },
  ).pipe(
    Layer.provideMerge(faulty((work) => (offline && work === "Reader Activity" ? "legacy" : undefined))),
  )
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* engine.start(house.name, "one")
    while (!reads) yield* pass(0.1)
    yield* Deferred.succeed(read, undefined)
    const child = yield* listed(reader.name)
    offline = false
    yield* Deferred.succeed(fail, undefined)
    const top = yield* listed(house.name)
    // The redrive at the top stays open while the reader's redrive runs.
    ring = Deferred.await(rung)
    yield* ops.redriveParked(top)
    yield* ops.redriveParked(child)
    while (!naps) yield* pass(0.1)
    yield* pass(10)
    expect(naps).toBe(1)
    yield* Deferred.succeed(rung, undefined)
    yield* until(() => naps > 1)
    expect(naps).toBe(2)
  }).pipe(Effect.provide(worker))
})

const Close = Schema.TaggedStruct("Close", {})
const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.eraseOnAcknowledged(Schema.String),
  Resource.consumeOnSuccess,
)
const Print = Activity.make("Print", { success: Schema.Struct({ page: Page.Output }) })
const pressRules = Rules.of<typeof Press>()
class Press extends State.Compound<Press>()("Press") {
  static states = States.make(() => [Running, Closed])
  static rules = pressRules(this, ({ provide }) => [provide(Page)])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = pressRules(this, ({ invoke, on }) => [
    invoke(Print),
    on([Print.Done, Print.Error]),
    on(Close, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const press = Statechart.make(Press, { accepts: [Close] })
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Atomic<Shop>()("Shop", {
  closed: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = shopRules(this, ({ spawn, on }) => [
    spawn(press),
    on(Close).send(press.events.Close),
    on(press.Defect),
    on(press.Done).update(Shop, (): { closed: number } => {
      throw new Error("Cannot hear")
    }),
  ])
}
const shop = Statechart.make(Shop, { accepts: [Close] })

it.effect("what an ended machine kept expires below a parked one, also after a failed save", () => {
  const settled: string[] = []
  let failures = 1
  const worker = BrowserStatechartEngine.layer(
    Layer.merge(
      press
        .toLayer({
          activities: { Print: () => Effect.succeed({ page: "text" }) },
          timers: { Ttl: () => "1 hour" },
        })
        .pipe(
          Layer.provide(
            Page.toLayer(
              Page.of({
                acquire: () => Effect.succeed("text"),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
                prepare: () => Effect.succeed("one"),
                abandon: () => Effect.void,
                settle: ({ _tag }) => Effect.sync(() => void settled.push(_tag)),
              }),
            ),
          ),
        ),
      shop.toLayer(),
    ),
    { beforeReady: Effect.void },
  ).pipe(
    Layer.provideMerge(
      faulty((work) =>
        work === "Press Expiry" && failures-- > 0 ? () => failed("BeforeCommit") : undefined,
      ),
    ),
  )
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(shop.name, "one")
    while (!settled.includes("Publish")) yield* pass(0.1)
    yield* pass(1)
    yield* engine.send(shop.name, "one", Close.make({}))
    yield* listed(shop.name)
    yield* TestClock.adjust("1 hour")
    yield* until(() => settled.length > 1)
    expect(settled).toEqual(["Publish", "Expire"])
    yield* listed(shop.name)
  }).pipe(Effect.provide(worker))
})

const Beep = Timer.relative("Beep")
const alarmRules = Rules.of<typeof Alarm>()
class Alarm extends State.Atomic<Alarm>()("Alarm") {
  static rules = alarmRules(this, ({ arm, on }) => [arm(Beep), on(Beep.Done)])
}
const alarm = Statechart.make(Alarm)
const guardRules = Rules.of<typeof Guard>()
class Guard extends State.Compound<Guard>()("Guard") {
  static states = States.make(() => [Watching, Alone])
}
class Watching extends State.Atomic<Watching>()("Watching") {
  static rules = guardRules(this, ({ spawn, on }) => [spawn(alarm), on(alarm.Defect, Alone)])
}
class Alone extends State.Atomic<Alone>()("Alone") {}
const guard = Statechart.make(Guard)

it.effect(
  "a parent hears of an interrupted child although the store lost the answer to the interrupt",
  () => {
    let offline = true
    const worker = BrowserStatechartEngine.layer(
      Layer.merge(alarm.toLayer({ timers: { Beep: () => "1 second" } }), guard.toLayer()),
      { beforeReady: Effect.void },
    ).pipe(
      Layer.provideMerge(
        faulty((work) => {
          if (offline && work === "Alarm Timer") return "legacy"
          return work === "interrupted" ? (save) => Effect.andThen(save, failed("Unknown")) : undefined
        }),
      ),
    )
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* engine.start(guard.name, "one")
      const request = yield* listed(alarm.name)
      offline = false
      expect(yield* Effect.flip(ops.interruptParked(request))).toMatchObject({ phase: "Unknown" })
      // Nothing else happens here that could wake the worker.
      for (let i = 0; i < 100 && (yield* engine.snapshot(guard.name, "one")).seq === 1; i++) yield* pass(1)
      expect((yield* engine.snapshot(guard.name, "one")).states[1]).toBeInstanceOf(Alone)
    }).pipe(Effect.provide(worker))
  },
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

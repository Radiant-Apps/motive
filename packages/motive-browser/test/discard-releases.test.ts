// Two releases of an app take turns on the same saved machines, and the old one cannot read every event that
// the new one took with `{ discard: true }`. Such an event waits for the new release.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Logger, References, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Migration, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage, type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const Shared = Seat.slot("Shared")
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Seat.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
class Hall extends State.Atomic<Hall>()("Hall") {
  static rules = Rules.of<typeof Hall>()(this, ({ provide }) => [provide(Seat, { capacity: 1 })])
}
const hall = Statechart.make(Hall)
const seats = Seat.toLayer(
  Seat.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)

const Cheer = Schema.TaggedStruct("Cheer", { n: Schema.Int })
/** The old release takes only small numbers, and its check throws for very large ones. */
const Few = Schema.TaggedStruct("Note", {
  n: Schema.Int.check(
    Schema.makeFilter((n: number) => {
      if (n >= 100) throw new Error("Cannot compare this")
      return n < 10
    }),
  ),
})
const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
const notes = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
class OldDiary extends State.Atomic<OldDiary>()("Diary", { notes }) {
  static rules = Rules.of<typeof OldDiary>()(this, ({ on }) => [
    on(Few).update(OldDiary, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
const oldDiary = Statechart.make(OldDiary, { accepts: [Few] })
class Diary extends State.Atomic<Diary>()("Diary", { notes }) {
  static rules = Rules.of<typeof Diary>()(this, ({ on }) => [
    on(Note).update(Diary, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
    on(Cheer).update(Diary, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
const diary = Statechart.make(Diary, { accepts: [Note, Cheer] })
const upgrade = Migration.make({
  from: oldDiary,
  to: diary,
  migrationId: "cheer",
  rejection: Schema.Never,
  migrate: (source) =>
    diary.restore({
      _tag: "Running",
      configuration: [new Diary({ notes: (source.snapshot.states[0] as OldDiary).notes })],
    }),
})
/** The same two releases of a machine that keeps a seat of another machine. */
class OldGuest extends State.Atomic<OldGuest>()("Guest") {
  static rules = Rules.of<typeof OldGuest>()(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("front") })).using(Shared),
    on([Sit.Done, Sit.Error, Few]),
  ])
}
const oldGuest = Statechart.make(OldGuest, { accepts: [Few] })
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("front") })).using(Shared),
    on([Sit.Done, Sit.Error, Note, Cheer]),
  ])
}
const guest = Statechart.make(Guest, { accepts: [Note, Cheer] })

const one = { release: "1", build: "app-1" }
const two = { release: "2", build: "app-2" }
const lineage = (current: Migration.Release) => ({
  ...current,
  predecessors: current === two ? [one] : [],
  readsMessagesFrom: [],
  codecs: { checkpoint: "1", message: "1", result: "1" },
  providers: {},
  slots: {},
})
const target: Target = { chartName: "Diary", instanceId: "one" }
const poll = { schedule: Schedule.spaced("10 millis"), times: 300 }

const rooms = Effect.gen(function* () {
  const store = yield* IndexedDbStorageService
  const logs: unknown[] = []
  const logger = Logger.make(({ fiber, message }) => {
    logs.push([message, fiber.getRef(References.CurrentLogAnnotations)].flat())
  })
  const signals = new Map<string, Deferred.Deferred<void>>()
  const signal = (id: string) => {
    const found = signals.get(id) ?? Deferred.makeUnsafe<void>()
    signals.set(id, found)
    return found
  }
  const seated = (id: string) => signal(id + " sits")
  /** Let this guest go. */
  const leave = (id: string) => Deferred.succeed(signal(id + " leaves"), undefined)
  const visits: string[] = []
  const bindings = {
    activities: {
      Sit: Sit.of(({ meta: { instanceId } }) =>
        Effect.suspend(() => {
          visits.push(instanceId)
          return Effect.andThen(
            Deferred.succeed(seated(instanceId), undefined),
            Deferred.await(signal(instanceId + " leaves")),
          )
        }),
      ),
    },
  }
  const seat = hall.resource(Seat)
  const shared = { slots: { Shared: seat.instance(Statechart.id("hall")) } }
  const both = yield* hall
    .registration(undefined, { access: [seat.authorize({ input: () => true })] })
    .pipe(Effect.provide(seats))
  const versioned = (current: Migration.Release) => ({
    lineage: { ...lineage(current), slots: { Shared: "1" } },
    ...shared,
  })
  const old = [
    both,
    yield* oldDiary.registration(undefined, { lineage: lineage(one) }),
    yield* oldGuest.registration(bindings, versioned(one)),
  ]
  const next = [
    both,
    yield* diary.registration(undefined, { lineage: lineage(two) }),
    yield* guest.registration(bindings, versioned(two)),
  ]
  const work =
    (release: readonly Registration[]) =>
    <A, E, R>(
      body: Effect.Effect<A, E, R>,
      sources: readonly Registration[] = [],
      over: Partial<DatabaseService> = {},
    ) =>
      Effect.provide(
        body,
        BrowserStatechartEngine.layer(
          Layer.effectDiscard(
            Effect.flatMap(Engine.StatechartEngine, (engine) =>
              Effect.forEach(release, engine.register, { discard: true }),
            ),
          ),
          { beforeReady: Effect.void, migrationSources: sources },
        ).pipe(
          Layer.provide(Layer.succeed(IndexedDbStorageService, { ...store, ...over })),
          Layer.provideMerge(Logger.layer([logger])),
        ),
        { local: true },
      )
  return { store, logs, old, oldWorker: work(old), newWorker: work(next), seated, leave, visits }
})
const post = (who: Target, event: unknown, messageId?: string) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine.send(who.chartName, who.instanceId, event, {
      discard: true,
      ...(messageId !== undefined && { messageId }),
    }),
  )
const start = (who: Target) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(who.chartName, who.instanceId))
const send = (who: Target, event: unknown) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(who.chartName, who.instanceId, event))
const interrupt = (who: Target) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) => engine.interrupt(who.chartName, who.instanceId))
const read = Effect.map(
  Effect.flatMap(Engine.StatechartEngine, (engine) => engine.snapshot(target.chartName, target.instanceId)),
  ({ states }) => (states[0] as Diary).notes,
)
const cheer = (n: number) => Cheer.make({ n })
const note = (n: number) => Note.make({ n })
const storage = () =>
  IndexedDbStorage.layer({ database: "rooms", namespace: "main", indexedDB: new IDBFactory() })

for (const starts of ["has started", "starts there", "never starts there"] as const)
  it.live("an old release keeps the events that it cannot read, for a machine that " + starts, () =>
    Effect.gen(function* () {
      const { store, logs, old, oldWorker, newWorker } = yield* rooms
      const held = store.acceptedEvents(target)
      const started = starts === "has started"
      if (started) yield* oldWorker(Effect.andThen(start(target), send(target, note(1))))
      const events = [cheer(2), note(30), note(400), note(5)]
      // The new worker ends before it can take a step.
      const never = started ? {} : { reserve: () => Effect.never }
      yield* newWorker(
        Effect.forEach(events, (event) => post(target, event), { discard: true }),
        [],
        never,
      )
      expect(yield* held).toHaveLength(4)
      logs.length = 0
      yield* oldWorker(
        Effect.gen(function* () {
          const waits = { _tag: "CheckpointIncompatible", artifact: "Event", phase: "BeforeCommit" }
          expect(yield* Effect.flip(send(target, note(6)))).toMatchObject(waits)
          // A start comes before the first event anyway.
          if (starts !== "never starts there")
            expect(yield* start(target)).toMatchObject({
              outcome: started ? "AlreadyStarted" : "Started",
            })
          expect(yield* Effect.flip(send(target, note(6)))).toMatchObject(waits)
          yield* Effect.sleep("50 millis")
          // Another machine goes on meanwhile.
          const other = { ...target, instanceId: "other" }
          yield* send(other, note(1))
        }),
      )
      expect(yield* held).toHaveLength(4)
      // Once for the first of them, with its name and without its content.
      expect(logs).toEqual(
        ["Cannot read an accepted event. It stays saved and waits for a release that can."].map((text) => [
          text,
          { ...target, event: "Cheer" },
        ]),
      )
      const after = yield* newWorker(
        Effect.gen(function* () {
          if (starts !== "never starts there")
            yield* BrowserMigration.migrate({ declaration: upgrade, instanceId: target.instanceId }).pipe(
              Effect.retry({ while: (e) => e._tag === "MigrationSourceChanged", ...poll }),
            )
          yield* send(target, note(6)).pipe(Effect.retry(poll))
          return yield* read
        }),
        old,
      )
      expect(after).toEqual([...(started ? [1] : []), 2, 30, 400, 5, 6])
      expect(yield* held).toEqual([])
    }).pipe(Effect.provide(storage())),
  )

for (const [who, upgraded] of [
  ["a release that cannot read an event", false],
  ["the new release before the upgrade", true],
] as const)
  it.live("an interrupt by " + who + " ends the machine, and its seat is free", () =>
    Effect.gen(function* () {
      const { store, logs, old, oldWorker, newWorker, seated } = yield* rooms
      const [first, second] = ["first", "second"].map((instanceId) => ({ chartName: "Guest", instanceId }))
      yield* oldWorker(
        Effect.gen(function* () {
          yield* start({ chartName: "Hall", instanceId: "hall" })
          yield* start(first!)
          yield* Deferred.await(seated("first"))
          yield* start(second!)
        }),
      )
      yield* newWorker(
        Effect.gen(function* () {
          yield* post(first!, cheer(1), "the first")
          yield* post(first!, note(2), "the second")
          // Nobody can end it without the release that saved it.
          expect(yield* Effect.flip(interrupt(first!))).toMatchObject({ _tag: "CheckpointIncompatible" })
        }),
      )
      expect(yield* store.acceptedEvents(first!)).toHaveLength(2)
      expect(seated("second").effect).toBeUndefined()
      logs.length = 0
      const end = Effect.gen(function* () {
        yield* interrupt(first!)
        yield* store.acceptedEvents(first!).pipe(Effect.repeat({ ...poll, until: (rows) => !rows.length }))
        expect((yield* store.head(first!))?.status).toBe("interrupted")
        if (!upgraded) yield* Deferred.await(seated("second"))
      })
      yield* upgraded ? newWorker(end, old) : oldWorker(end)
      // The seat goes to the machine that waits for it.
      if (upgraded) yield* oldWorker(Deferred.await(seated("second")))
      // Another release can take the key from the data, so none is in the log.
      const events = [{ event: "Cheer" }, { event: "Note" }]
      expect(logs.filter((log) => String(log).startsWith("Dropped"))).toEqual([
        ["Dropped accepted events with their interrupted machine", { ...first, count: 2, events }],
      ])
    }).pipe(Effect.timeout("10 seconds"), Effect.provide(storage())),
  )

it.live("an Activity goes on and ends on the old release, although an event waits for the new one", () =>
  Effect.gen(function* () {
    const { store, oldWorker, newWorker, seated, leave, visits } = yield* rooms
    const [first, second] = ["first", "second"].map((instanceId) => ({ chartName: "Guest", instanceId }))
    yield* oldWorker(
      Effect.gen(function* () {
        yield* start({ chartName: "Hall", instanceId: "hall" })
        yield* start(first!)
        yield* Deferred.await(seated("first"))
      }),
    )
    yield* newWorker(post(first!, cheer(1)))
    visits.length = 0
    yield* oldWorker(
      Effect.gen(function* () {
        // A new worker starts the Activity again.
        while (!visits.length) yield* Effect.sleep("5 millis")
        yield* start(second!)
        yield* leave("first")
        // Its seat goes to the next one.
        yield* Deferred.await(seated("second"))
        yield* Effect.sleep("300 millis")
      }),
    )
    expect(visits).toEqual(["first", "second"])
    expect(yield* store.acceptedEvents(first!)).toHaveLength(1)
  }).pipe(Effect.timeout("10 seconds"), Effect.provide(storage())),
)

it.effect("an interrupt does not wait until the old release tries an event again", () =>
  Effect.gen(function* () {
    const { store, oldWorker, newWorker } = yield* rooms
    const held = store.acceptedEvents(target)
    yield* newWorker(post(target, cheer(1)), [], { reserve: () => Effect.never })
    yield* oldWorker(
      Effect.gen(function* () {
        // Each try makes the pause longer.
        for (let i = 0; i < 9; i++) {
          yield* TestClock.adjust("1 minute")
          yield* TestClock.withLive(Effect.sleep("20 millis"))
        }
        expect(yield* held).toHaveLength(1)
        yield* interrupt(target)
        yield* TestClock.withLive(
          held.pipe(Effect.repeat({ ...poll, times: 100, until: (rows) => !rows.length })),
        )
      }),
    )
    expect(yield* held).toEqual([])
  }).pipe(Effect.provide(storage())),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

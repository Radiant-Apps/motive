import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { caller, Flip, inn, inRoom, provider, setup } from "../../motive/test/lifetime.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

let read: (n: number) => Effect.Effect<number> = Effect.succeed
/** Its schema runs an Effect each time the event is read. */
const Slow = Schema.TaggedStruct("Slow", {
  n: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int, {
      decode: SchemaGetter.transformEffect((n: number) => read(n)),
      encode: SchemaGetter.transform((n: number) => n),
    }),
  ),
})
class Hall extends State.Atomic<Hall>()("Hall", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Hall>()(this, ({ on }) => [
    on(Slow).update(Hall, ({ state, event }) => ({ log: state.log + event.n })),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Slow] })
const one = { chartName: hall.name, instanceId: "one" }

interface Entry {
  readonly level: string
  readonly text: string
  readonly about: object
}
/** An engine that still accepts charts, and what it logs from a warning up. */
const engine = (
  entries: Entry[],
  change: (store: DatabaseService) => Partial<DatabaseService> = () => ({}),
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const { driver, ops } = yield* makeBrowserRuntime({ ...store, ...change(store) }, {})
      return Context.make(Engine.StatechartEngine, driver).pipe(Context.add(Engine.StatechartOps, ops))
    }),
  ).pipe(
    Layer.provideMerge(
      IndexedDbStorage.layer({ database: "closing", namespace: "events", indexedDB: new IDBFactory() }),
    ),
    Layer.provideMerge(
      Logger.layer([
        Logger.make(({ cause, fiber, logLevel, message }) => {
          if (logLevel !== "Warn" && logLevel !== "Error") return
          entries.push({
            level: logLevel,
            text: message + Cause.pretty(cause),
            about: fiber.getRef(References.CurrentLogAnnotations),
          })
        }),
      ]),
    ),
  )
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )

/** The first read is the one of the sender. The second one belongs to the worker,
 * and its registration closes meanwhile. */
for (const [title, then] of [
  ["the read fails", "fails"],
  ["the read interrupts itself", "interrupt"],
  ["the read interrupts itself and its cleanup fails", "cleanup"],
  ["the next registration closes too", "twice"],
  ["the next release cannot read the event", "unreadable"],
] as const)
  it.live("an event stays when its registration closes during a read, and " + title, () => {
    const entries: Entry[] = []
    const about = { ...one, event: "Slow" }
    return Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const driver = yield* Engine.StatechartEngine
      const [entered, closed, again] = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ]
      const [first, second] = [yield* Scope.make(), yield* Scope.make()]
      const failure = (n: number) => Effect.die(new Error("closed service " + n))
      let reads = 0
      let unreadable = false
      read = (n) =>
        Effect.suspend(() => {
          reads++
          if (reads === 2)
            return Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(closed)),
              Effect.andThen(
                then === "interrupt"
                  ? Effect.interrupt
                  : then === "cleanup"
                    ? Effect.ensuring(Effect.interrupt, failure(n))
                    : failure(n),
              ),
            )
          if (reads === 3 && then === "twice")
            return Scope.close(second, Exit.void).pipe(
              Effect.andThen(Deferred.succeed(again, undefined)),
              Effect.andThen(failure(n)),
            )
          return unreadable ? failure(n) : Effect.succeed(n)
        })
      yield* Scope.provide(hall.register(), first)
      yield* driver.start(hall.name, "one")
      yield* driver.send(hall.name, "one", Slow.make({ n: 731629 }), {
        discard: true,
        messageId: "private",
      })
      yield* Deferred.await(entered).pipe(Effect.timeout("10 seconds"))
      yield* Scope.close(first, Exit.void)
      yield* Deferred.succeed(closed, undefined)
      yield* Effect.sleep("300 millis")
      expect(yield* store.acceptedEvents(one)).toHaveLength(1)
      if (then === "twice") {
        yield* Scope.provide(hall.register(), second)
        yield* Deferred.await(again).pipe(Effect.timeout("10 seconds"))
      }
      unreadable = then === "unreadable"
      yield* hall.register()
      if (unreadable) {
        yield* until(
          Effect.sync(() => entries.length),
          (count) => count > 1,
        )
        unreadable = false
      }
      yield* until(
        Effect.map(driver.snapshot(hall.name, "one"), (frame) => Option.getOrThrow(frame.at(Hall)).log),
        (log) => log === "731629",
      )
      expect(yield* store.acceptedEvents(one)).toHaveLength(0)
      const waits = (text: string) => ({ level: "Warn", text, about })
      // Neither the data nor the ID of the event. The error of its schema counts
      // only once the registration is open.
      expect(entries).toEqual([
        waits("A registration closed while reading an accepted event. It stays saved."),
        ...(then === "unreadable"
          ? [
              waits(
                expect.stringMatching(
                  /^Cannot read .* release that can\.Error: closed service 731629\n\s+at /,
                ),
              ),
            ]
          : []),
      ])
    }).pipe(
      Effect.ensuring(Effect.sync(() => (read = Effect.succeed))),
      Effect.scoped,
      Effect.provide(engine(entries)),
    )
  })

/** Whether the service of the provider below has closed. */
let gone = false
const fragile = Effect.gen(function* () {
  gone = false
  yield* provider({
    allow: Effect.suspend(() => (gone ? Effect.die("the pool is closed") : Effect.succeed(true))),
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => (gone = true)))
})

it.effect("an event waits for the chart of a Resource for as long as that has no registration", () => {
  const entries: Entry[] = []
  const guest = { chartName: caller.name, instanceId: "one" }
  let looks = 0
  return Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const kit = yield* setup
    const { close } = yield* kit.inScope(fragile)
    yield* caller.register({ activities: { Sit: () => Effect.void } }, inRoom)
    yield* kit.engine.start(inn.name, "one")
    yield* kit.engine.start(caller.name, "one")
    yield* close
    yield* kit.engine.send(caller.name, "one", Flip.make({}), { discard: true })
    /** Move the clock on until the next try. The database does not follow it, so
     * give the worker some real time at each step. */
    let seconds = 0
    const nextTry = Effect.gen(function* () {
      const before = looks
      const step = Effect.gen(function* () {
        seconds += 10
        yield* TestClock.adjust("10 seconds")
        yield* TestClock.withLive(Effect.sleep("2 millis"))
      })
      yield* Effect.repeat(step, { until: () => looks > before, times: 500 })
    })
    yield* Effect.repeat(nextTry, { times: 20 })
    looks = 0
    seconds = 0
    yield* Effect.repeat(nextTry, { until: () => looks > 100 })
    // It gives up what the database refuses after 100 tries, but not this. Nor
    // does it try more often than its pause of a minute allows.
    expect(seconds).toBeGreaterThan(99 * 60)
    expect(yield* store.acceptedEvents(guest)).toHaveLength(1)
    // Somebody can still end such a machine. This one goes on instead.
    yield* provider({})
    yield* Effect.andThen(nextTry, store.acceptedEvents(guest)).pipe(
      Effect.repeat({ until: ({ length }) => !length, times: 5 }),
    )
    expect(yield* store.acceptedEvents(guest)).toHaveLength(0)
    // The event starts an Activity, and only its result writes the log.
    yield* TestClock.withLive(kit.until(kit.callerLog, "s"))
    expect(entries.filter(({ text }) => text.includes("Dropped"))).toEqual([])
    expect(yield* kit.parked).toBe(0)
  }).pipe(
    Effect.scoped,
    Effect.provide(
      engine(entries, (store) => ({
        acceptedEvents: (target, limit) =>
          Effect.suspend(() => {
            // Each try reads a whole batch. The scan only looks for the first event.
            if (target.chartName === caller.name && limit !== undefined && limit > 1) looks++
            return store.acceptedEvents(target, limit)
          }),
      })),
    ),
  )
})

it.live("an interrupt ends a machine whose event waits for a closed registration", () => {
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const kit = yield* setup
    const { close } = yield* kit.inScope(fragile)
    yield* caller.register({ activities: { Sit: () => Effect.void } }, inRoom)
    yield* kit.engine.start(inn.name, "one")
    yield* kit.engine.start(caller.name, "one")
    yield* close
    yield* kit.engine.send(caller.name, "one", Flip.make({}), { discard: true })
    const refused = yield* Effect.exit(kit.engine.send(caller.name, "one", Flip.make({})))
    expect(refused).toEqual(Exit.fail(expect.objectContaining({ _tag: "RuntimeStopped" })))
    expect((yield* kit.engine.interrupt(caller.name, "one"))._tag).toBe("Interrupted")
    // The worker logs this once it finds the events, after it has answered.
    yield* until(
      Effect.sync(() => entries.map(({ text }) => text)),
      (texts) => texts.includes("Dropped accepted events with their interrupted machine"),
    )
  }).pipe(Effect.scoped, Effect.provide(engine(entries)))
})

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

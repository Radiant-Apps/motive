import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { IDBFactory } from "fake-indexeddb"
import { moves, startingWork } from "../../motive/test/starting-work.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/StorageContract.js"

const indexedDB = new IDBFactory()
let migrating = false
/** Only a start that needs a Resource looks for owed cleanup in this way, and a
 * migration. That one must not wait here, because the start waits for it. */
const storage = (namespace: string, look: Effect.Effect<void>) =>
  Layer.effect(
    IndexedDbStorageService,
    Effect.map(IndexedDbStorageService, (store) => ({
      ...store,
      providerObligations: (id: string) =>
        Effect.tap(store.providerObligations(id), () => (migrating ? Effect.void : look)),
    })),
  ).pipe(Layer.provide(IndexedDbStorage.layer({ database: "moved-start", namespace, indexedDB })))
const runner = <E>(charts: Effect.Effect<void, E, Engine.StatechartEngine>) =>
  BrowserStatechartEngine.layer(Layer.effectDiscard(charts), { beforeReady: Effect.void })

const migrate = (move: (typeof moves)[keyof typeof moves]) =>
  Effect.suspend(() => {
    migrating = true
    return Effect.ensuring(
      BrowserMigration.migrate(move),
      Effect.sync(() => {
        migrating = false
      }),
    )
  })
startingWork(storage, (_, charts) => runner(charts), {
  empty: migrate(moves.empty),
  again: migrate(moves.again),
})

const Plate = Resource.make("Plate", { key: Schema.String, resource: Schema.String })
const Print = Activity.make("Print", {
  input: Schema.Struct({ plate: Plate.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const LeftPrint = Print.as("LeftPrint")
const RightPrint = Print.as("RightPrint")
const Restart = Schema.TaggedStruct("Restart", {})
const Go = Schema.TaggedStruct("Go", {})
const Stop = Schema.TaggedStruct("Stop", {})
const rules = Rules.of<typeof Press>()
/** Two sides with a plate each, so that no plate makes one side wait for the other. */
class Press extends State.Parallel<Press>()("Press") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ provide }) => [provide(Plate, { exclusive: true })])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Printing, Done])
  static rules = rules(this, ({ on }) => [on(Restart, Printing).reenter()])
}
class Printing extends State.Atomic<Printing>()("Printing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(LeftPrint, () => ({ plate: Plate.acquire("left") })),
    on(LeftPrint.Done),
    on(LeftPrint.Error),
  ])
}
class Done extends State.Atomic<Done>()("Done") {}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Idle, Busy])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Go, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RightPrint, () => ({ plate: Plate.acquire("right") })),
    on(RightPrint.Done),
    on(RightPrint.Error),
    on(Stop, Idle),
  ])
}
const press = Statechart.make(Press, { accepts: [Restart, Go, Stop] })
const toRight = Migration.make({
  from: press,
  to: press,
  migrationId: "to-right",
  rejection: Schema.Never,
  migrate: (source) =>
    press.restore({
      _tag: "Running",
      configuration: [new Press(), new Left(), new Done(), new Right(), new Busy()],
      dispositions: [
        Migration.retain(Option.getOrThrow(source.resourceProvider(Plate)), Plate),
        ...source.resourceGrants.map(({ grant }) =>
          Migration.retain(Option.getOrThrow(source.resourceGrant(Plate, grant)), Plate),
        ),
        Migration.retain(Option.getOrThrow(source.activity(LeftPrint)), RightPrint),
      ],
    }),
})
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("5 seconds"),
  )

const send = (event: typeof Restart.Type | typeof Go.Type | typeof Stop.Type) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(press.name, "one", event))

/** Prints that log where they are. The cleanup of a stopped one at the right
 * lasts until `cleaned`. */
const printing = ({
  take = () => Effect.void,
  free = Effect.void,
}: {
  readonly take?: (plate: string) => Effect.Effect<void>
  readonly free?: Effect.Effect<void>
}) =>
  Effect.gen(function* () {
    const cleaning = yield* Deferred.make<void>()
    const cleaned = yield* Deferred.make<void>()
    const log: string[] = []
    const charts = press
      .register({
        activities: {
          Print: Print.of(({ input: { plate }, address }) =>
            Effect.gen(function* () {
              log.push(plate + " plate at " + address.occurrence)
              return yield* Effect.never
            }).pipe(
              Effect.onInterrupt(() =>
                plate === "left"
                  ? Effect.void
                  : Effect.gen(function* () {
                      yield* Deferred.succeed(cleaning, undefined)
                      yield* Deferred.await(cleaned)
                      log.push("cleaned")
                    }),
              ),
            ),
          ),
        },
      })
      .pipe(
        Effect.provide(
          Plate.toLayer(
            Plate.of({
              acquire: ({ key }) => Effect.as(take(key), key),
              release: () => Effect.void,
              releaseGrant: () => free,
            }),
          ),
        ),
      )
    const logged = (size: number) =>
      until(
        Effect.sync(() => log.length),
        (length) => length === size,
      )
    return { charts, log, logged, cleaning, cleaned }
  })

it.live("a second worker starts a moved Activity after the cleanup at its new site", () => {
  let looks = 0
  return Effect.gen(function* () {
    const freed = yield* Deferred.make<void>()
    const { charts, log, logged, cleaning, cleaned } = yield* printing({ free: Deferred.await(freed) })
    const worker = <A, E, R>(steps: Effect.Effect<A, E, R>) =>
      Effect.provide(steps, runner(charts), { local: true })
    const looked = (before: number) =>
      until(
        Effect.sync(() => looks),
        (now) => now > before,
      )
    yield* worker(
      Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(press.name, "one")
        yield* logged(1)
        const before = looks
        yield* send(Restart.make({}))
        yield* looked(before)
      }),
    )
    const before = looks
    yield* worker(
      Effect.gen(function* () {
        const { snapshot } = yield* Engine.StatechartEngine
        yield* looked(before)
        yield* send(Go.make({}))
        yield* logged(2)
        yield* send(Stop.make({}))
        yield* Deferred.await(cleaning)
        yield* BrowserMigration.migrate({ declaration: toRight, instanceId: "one" })
        yield* Deferred.succeed(freed, undefined)
        // The start is saved now, but the cleanup at the right goes on.
        yield* until(snapshot(press.name, "one"), (s) => s.activities[0]?.delivery?.delivery === 2)
        yield* Effect.sleep("200 millis")
        yield* Deferred.succeed(cleaned, undefined)
        yield* logged(4)
        expect(log).toEqual([
          "left plate at LeftPrint",
          "right plate at RightPrint",
          "cleaned",
          "left plate at RightPrint",
        ])
      }).pipe(Effect.ensuring(Deferred.succeed(cleaned, undefined))),
    )
  }).pipe(
    Effect.provide(
      storage(
        "cleanup",
        Effect.sync(() => {
          looks++
        }),
      ),
    ),
  )
})

it.live("an Activity that moves while it takes its Resource waits for the cleanup at its new site", () =>
  Effect.gen(function* () {
    const taking = yield* Deferred.make<void>()
    const taken = yield* Deferred.make<void>()
    const { charts, log, logged, cleaning, cleaned } = yield* printing({
      take: (plate) =>
        plate === "left"
          ? Effect.andThen(Deferred.succeed(taking, undefined), Deferred.await(taken))
          : Effect.void,
    })
    yield* Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(press.name, "one")
      yield* Deferred.await(taking)
      yield* send(Go.make({}))
      yield* logged(1)
      yield* send(Stop.make({}))
      yield* Deferred.await(cleaning)
      yield* BrowserMigration.migrate({ declaration: toRight, instanceId: "one" })
      yield* Deferred.succeed(taken, undefined)
      yield* Effect.sleep("200 millis")
      yield* Deferred.succeed(cleaned, undefined)
      yield* logged(3)
      expect(log).toEqual(["right plate at RightPrint", "cleaned", "left plate at RightPrint"])
    }).pipe(Effect.ensuring(Deferred.succeed(cleaned, undefined)), Effect.provide(runner(charts)))
  }).pipe(Effect.provide(storage("taking", Effect.void))),
)

const Lamp = Resource.make("Lamp", { key: Schema.String, resource: Schema.String })
const Read = Activity.make("Read", {
  input: Schema.Struct({ lamp: Lamp.Input }),
  success: Schema.Void,
})
/** Any number of readers can have the lamp, so no reader waits for another. */
class Room extends State.Atomic<Room>()("Room") {
  static rules = Rules.of<typeof Room>()(this, ({ provide, invoke, on }) => [
    provide(Lamp),
    invoke(Read, () => ({ lamp: Lamp.acquire("desk") })),
    on(Read.Done),
    on(Read.Error),
    on(Restart, Room).reenter(),
  ])
}
const room = Statechart.make(Room, { accepts: [Restart] })

it.live("an Activity takes a Resource after the one that it replaces has given it back", () => {
  const log: string[] = []
  const write = (line: string) => Effect.sync(() => void log.push(line))
  const charts = room
    .register({ activities: { Read: () => Effect.andThen(write("reads"), Effect.never) } })
    .pipe(
      Effect.provide(
        Lamp.toLayer(
          Lamp.of({
            acquire: ({ key }) => Effect.as(write("takes"), key),
            release: () => Effect.andThen(Effect.sleep("100 millis"), write("gives back")),
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
  const logged = (size: number) =>
    until(
      Effect.sync(() => log.length),
      (length) => length === size,
    )
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(room.name, "one")
    yield* logged(2)
    yield* engine.send(room.name, "one", Restart.make({}))
    yield* logged(5)
    expect(log).toEqual(["takes", "reads", "gives back", "takes", "reads"])
  }).pipe(Effect.provide(runner(charts).pipe(Layer.provide(storage("lamp", Effect.void)))))
})

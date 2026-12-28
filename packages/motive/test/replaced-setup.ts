import { expect, vi } from "vitest"
import { Context, Deferred, Effect, Option, Schedule, Schema, SchemaGetter } from "effect"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import { Registry } from "@radiantops/motive/internal"
import { Add, kid, Shop, shop } from "./failing-setup.js"

/** The registration that the codec of a key belongs to. */
class Source extends Context.Service<Source, string>()("test/Source") {}
/** Runs in the middle of the step that reads the key of an Output. */
let read: (name: string) => Effect.Effect<void> = () => Effect.void
const Key = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text: string) =>
      Effect.flatMap(Effect.serviceOption(Source), (name) =>
        Effect.as(Option.isSome(name) ? read(name.value) : Effect.void, text),
      ),
    ),
    encode: SchemaGetter.transform((text: string) => text),
  }),
)
const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Key, resource: Schema.String }).pipe(Resource.expires(Ttl))
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ provide }) => [provide(File)])
}
const shelf = Statechart.make(Shelf)
const file = shelf.resource(File)
const files = File.toLayer(
  File.of({
    acquire: () => Effect.succeed("text"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    prepare: () => Effect.succeed("a"),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  }),
)
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
class Drawer extends State.Atomic<Drawer>()("Drawer") {
  static rules = Rules.of<typeof Drawer>()(this, ({ provide }) => [provide(Pen)])
}
const drawer = Statechart.make(Drawer)
const pen = drawer.resource(Pen)
const Copy = Activity.make("Copy", {
  input: Schema.Struct({ pen: Pen.Input }),
  success: Schema.Struct({ key: File.Output }),
})
const [Kept, Borrowed] = [File.slot("Kept"), Pen.slot("Borrowed")]
class Copier extends State.Atomic<Copier>()("Copier", {
  copied: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Copier>()(this, ({ invoke, on }) => [
    invoke(Copy, () => ({ pen: Pen.acquire("blue") }))
      .using(Kept)
      .using(Borrowed),
    on(Copy.Done).update(Copier, ({ state }) => ({ copied: state.copied + 1 })),
    on(Copy.Error),
  ])
}
const copier = Statechart.make(Copier)

const reaches = <E, R>(count: Effect.Effect<number, E, R>, expected: number) =>
  Effect.gen(function* () {
    yield* count.pipe(
      Effect.repeat({ until: (now) => now === expected, schedule: Schedule.spaced("20 millis") }),
      Effect.timeoutOption("5 seconds"),
    )
    expect(yield* count).toBe(expected)
  })
/** A copier whose Activity takes a pen from a drawer and keeps a file on a shelf.
 * These are two other machines, so their charts can be registered again. */
const office = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const deadlines: string[] = []
  const pens: string[] = []
  const shelfOf = (name: string, setup: Effect.Effect<void> = Effect.void) => {
    const Ttl = () =>
      Effect.sync(() => {
        deadlines.push(name)
        return 60_000
      })
    return shelf
      .registration(Effect.as(setup, { timers: { Ttl } }), {
        access: [file.authorize({ output: () => true })],
      })
      .pipe(Effect.provideService(Source, name), Effect.provide(files))
  }
  const drawerOf = (setup: Effect.Effect<void> = Effect.void) => {
    const note = (what: string) => Effect.sync(() => void pens.push(what))
    const handlers = Pen.of({
      acquire: ({ key }) => Effect.as(note("taken"), key),
      release: () => note("released"),
      releaseGrant: () => note("given back"),
    })
    return drawer
      .registration(undefined, { access: [pen.authorize({ input: () => true })] })
      .pipe(Effect.provide(Pen.toLayer(Effect.as(setup, handlers))))
  }
  const first = yield* shelfOf("A")
  yield* engine.register(first)
  yield* engine.register(yield* drawerOf())
  yield* engine.start(shelf.name, "one")
  yield* engine.start(drawer.name, "one")
  const start = (copy: Effect.Effect<void>) =>
    Effect.andThen(
      copier.register(
        { activities: { Copy: () => Effect.as(copy, { key: "text" }) } },
        {
          slots: {
            Kept: file.instance(Statechart.id("one")),
            Borrowed: pen.instance(Statechart.id("one")),
          },
        },
      ),
      engine.start(copier.name, "one"),
    )
  const copied = Effect.map(
    engine.snapshot(copier.name, "one"),
    (frame) => Option.getOrThrow(frame.at(Copier)).copied,
  )
  return { engine, deadlines, pens, shelfOf, drawerOf, first, start, copied }
})

/** The step that saves a result reads its key with B, whose setup never ends. In
 * the middle of this step A is registered again, so it is the newest from then on. */
export const startsAgain = {
  title: "a step whose registration has no handlers starts again with the newest one",
  run: () =>
    Effect.gen(function* () {
      const { engine, deadlines, shelfOf, first, start, copied } = yield* office
      const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      yield* start(Effect.andThen(Deferred.succeed(working, undefined), Deferred.await(finish)))
      yield* Deferred.await(working)
      yield* engine.register(yield* shelfOf("B", Effect.never))
      const seen: string[] = []
      read = (name) =>
        Effect.suspend(() => (seen.push(name) === 1 ? Effect.orDie(engine.register(first)) : Effect.void))
      yield* Deferred.succeed(finish, undefined)
      yield* reaches(copied, 1)
      expect(seen[0]).toBe("B")
      expect(new Set(deadlines)).toEqual(new Set(["A"]))
    }).pipe(Effect.ensuring(Effect.sync(() => (read = () => Effect.void)))),
}

/** An Activity has the handlers of the drawer, and waits for those of the shelf,
 * when the drawer gets a registration whose setup never ends. */
export const goesOn = {
  title: "an Activity goes on with handlers that it has while the setup of a newer registration hangs",
  run: () =>
    Effect.gen(function* () {
      const { engine, shelfOf, drawerOf, start, copied } = yield* office
      const [asked, open] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      yield* engine.register(
        yield* shelfOf("B", Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(open))),
      )
      let runs = 0
      yield* start(
        Effect.sync(() => {
          runs++
        }),
      )
      yield* Deferred.await(asked)
      yield* engine.register(yield* drawerOf(Effect.never))
      yield* Deferred.succeed(open, undefined)
      yield* reaches(copied, 1)
      expect(runs).toBe(1)
    }),
}

/** A machine is interrupted while the result of its Activity waits for the handlers of the
 * shelf. The pen goes back only after this work has stopped. */
export const givesBack = (interruptible: boolean) => ({
  title:
    "an interrupted machine gives back what it borrowed while it waits for another machine's setup, " +
    `which ${interruptible ? "can" : "cannot"} be interrupted`,
  run: () =>
    Effect.gen(function* () {
      const { engine, pens, shelfOf, start } = yield* office
      const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const [asked, open] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      yield* Effect.addFinalizer(() => Deferred.succeed(open, undefined))
      yield* start(Effect.andThen(Deferred.succeed(working, undefined), Deferred.await(finish)))
      yield* Deferred.await(working)
      const connects = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(open))
      yield* engine.register(
        yield* shelfOf("B", interruptible ? connects : Effect.uninterruptible(connects)),
      )
      yield* Deferred.succeed(finish, undefined)
      yield* Deferred.await(asked)
      yield* Effect.timeout(engine.interrupt(copier.name, "one"), "5 seconds")
      yield* reaches(
        Effect.sync(() => pens.length),
        3,
      )
      expect(pens).toEqual(["taken", "released", "given back"])
    }),
})

/** Registers a chart once, at the last moment before a turn takes the handlers of a
 * machine. A test says when that may happen. */
export const comesLate = (registration: Registration) =>
  Effect.gen(function* () {
    const { register } = yield* Engine.StatechartEngine
    const run = Effect.runForkWith(yield* Effect.context())
    const came = yield* Deferred.make<void>()
    const late = { may: false, came: Effect.timeout(Deferred.await(came), "5 seconds") }
    let once = true
    const track: Registry["track"] = Reflect.get(Registry.prototype, "track")
    vi.spyOn(Registry.prototype, "track").mockImplementation(function (this: Registry, used) {
      const from = track.call(this, used)
      for (const name of ["get", "getReady"] as const) {
        const take = from[name]
        from[name] = function (this: Registry, ...args) {
          if (once && late.may && args[0].chartName === registration.program.chart.name) {
            once = false
            run(Effect.andThen(register(registration), Deferred.succeed(came, undefined)))
          }
          return take.apply(this, args) as never
        }
      }
      return from
    })
    return late
  })

/** A server takes new handlers in one turn, and the browser asks for them in each. */
export const heldUp = {
  title: "a setup that hangs does not hold up a turn that has begun to take the earlier handlers",
  run: (server: boolean) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ready = { timers: { Ring: () => Effect.succeed(3_600_000) } }
      const add = (text: string) =>
        engine
          .send(shop.name, "one", Add.make({ text }), { messageId: text })
          .pipe(Effect.timeout("5 seconds"))
      yield* kid.register({ activities: { Wait: () => Effect.never } })
      yield* shop.register(ready)
      yield* engine.start(shop.name, "one")
      yield* add("1")
      if (server) yield* shop.register(ready)
      const late = yield* comesLate(yield* shop.registration(Effect.never))
      late.may = true
      // A repeat needs no handlers.
      expect(yield* add("1")).toMatchObject({ key: "1" })
      yield* late.came
      expect(yield* add("1")).toMatchObject({ key: "1" })
      yield* shop.register(ready)
      yield* add("2")
      const frame = yield* engine.snapshot(shop.name, "one")
      expect(Option.getOrThrow(frame.at(Shop)).log).toBe("12")
    }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
}

/** The step that saves a result has chosen a registration of the shelf, and takes its
 * handlers. Just then the shelf gets a newer one, so these handlers close. The step
 * must not make them again, because their setup hangs the second time. */
export const providerHeldUp = {
  title: "a setup that hangs does not hold up a step that has begun to take a provider's earlier handlers",
  run: () =>
    Effect.gen(function* () {
      const { engine, deadlines, shelfOf, first, start, copied } = yield* office
      const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      yield* start(Effect.andThen(Deferred.succeed(working, undefined), Deferred.await(finish)))
      yield* Deferred.await(working)
      let builds = 0
      const second = Effect.suspend(() => (++builds === 1 ? Effect.void : Effect.never))
      yield* engine.register(yield* shelfOf("B", second))
      const late = yield* comesLate(yield* shelfOf("C", Effect.never))
      read = () => Effect.sync(() => void (late.may = builds === 1))
      yield* Deferred.succeed(finish, undefined)
      yield* late.came
      yield* engine.register(first)
      yield* reaches(copied, 1)
      expect(builds).toBe(1)
      expect(new Set(deadlines)).toEqual(new Set(["A"]))
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          read = () => Effect.void
          vi.restoreAllMocks()
        }),
      ),
    ),
}

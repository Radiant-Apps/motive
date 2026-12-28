import { expect } from "vitest"
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import {
  Activity,
  Migration,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"
import { one, two, version } from "./message-release.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
export const Flip = Schema.TaggedStruct("Flip", {})
const Rang = Schema.TaggedStruct("Rang", {})
const Work = Activity.make("Work", { success: Schema.Void, error: Schema.String })
const Bell = Timer.relative("Bell")
const Again = Retry.make("Again", { version: "one" })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Quiet, Loud])
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work).retry(Again),
    on(Work.Done)
      .update(Desk, ({ state }) => ({ log: state.log + "w" }))
      .emit(Rang),
    on(Work.Error).update(Desk, ({ state }) => ({ log: state.log + "x" })),
    on(Note).update(Desk, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ on }) => [on(Flip, Loud)])
}
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done).update(Desk, ({ target }) => ({ log: target.log + "b" })),
  ])
}
export const desk = Statechart.make(Desk, { accepts: [Note, Flip] })

export const moveDesk = Migration.make({
  from: desk,
  to: desk,
  migrationId: "desk-two",
  rejection: Schema.Never,
  migrate: (s) =>
    desk.restore({
      _tag: "Running",
      configuration: [new Desk(), new Quiet()],
      dispositions: [Migration.retain(Option.getOrThrow(s.activity(Work)), Work)],
    }),
})

const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Compound<Kid>()("Kid") {
  static states = States.make(() => [Busy, Broke])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = kidRules(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done),
    on(Work.Error, Broke, () => "broke"),
  ])
}
class Broke extends State.Error<Broke>()("Broke", Schema.String) {}
const kid = Statechart.make(Kid)
const clubRules = Rules.of<typeof Club>()
class Club extends State.Atomic<Club>()("Club", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = clubRules(this, ({ spawn, on }) => [
    spawn(kid).retry(Again),
    on(kid.Error).update(Club, ({ state }) => ({ log: state.log + "k" })),
  ])
}
const club = Statechart.make(Club)

const Room = Resource.make("Room", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Room.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const innRules = Rules.of<typeof Inn>()
class Inn extends State.Atomic<Inn>()("Inn") {
  static rules = innRules(this, ({ provide }) => [provide(Room, { exclusive: true })])
}
export const inn = Statechart.make(Inn)
const room = inn.resource(Room)
const Shared = Room.slot("Shared")
const guestRules = Rules.of<typeof Guest>()
class Guest extends State.Atomic<Guest>()("Guest", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = guestRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(Sit.Done).update(Guest, ({ state }) => ({ log: state.log + "g" })),
    on(Sit.Error).update(Guest, ({ state }) => ({ log: state.log + "?" })),
  ])
}
const guest = Statechart.make(Guest)

/** Uses the Room only once an event asks for it. */
const callerRules = Rules.of<typeof Caller>()
class Caller extends State.Compound<Caller>()("Caller", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Idle, Seated])
  static rules = callerRules(this, ({ on }) => [
    on(Note).update(Caller, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = callerRules(this, ({ on }) => [on(Flip, Seated)])
}
class Seated extends State.Atomic<Seated>()("Seated") {
  static rules = callerRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(Sit.Done).update(Caller, ({ target }) => ({ log: target.log + "s" })),
    on(Sit.Error).update(Caller, ({ target }) => ({ log: target.log + "?" })),
  ])
}
export const caller = Statechart.make(Caller, { accepts: [Note, Flip] })

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Reject = Activity.make("Reject", {
  success: Schema.Never,
  error: Schema.Struct({ keys: Schema.Array(File.Output) }),
})
const refusingRules = Rules.of<typeof Refusing>()
class Refusing extends State.Atomic<Refusing>()("Refusing") {
  static rules = refusingRules(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Reject),
    on(Reject.Error),
  ])
}
const refusing = Statechart.make(Refusing)

/** What the codec of the text below does before it answers. */
let codec: Partial<Record<"encode" | "decode", (text: string) => Effect.Effect<void>>> = {}
const before = (step: "encode" | "decode", text: string) =>
  Effect.as(
    Effect.suspend(() => codec[step]?.(text) ?? Effect.void),
    text,
  )
const Coded = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    encode: SchemaGetter.transformEffect((text: string) => before("encode", text)),
    decode: SchemaGetter.transformEffect((text: string) => before("decode", text)),
  }),
)
export const Put = Schema.TaggedStruct("Put", { text: Coded })
const bookRules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", {
  log: Coded.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = bookRules(this, ({ on }) => [
    on(Put).update(Book, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
export const book = Statechart.make(Book, { accepts: [Put] })

/** Its text tells which registration read it. */
class Reader extends Context.Service<Reader, string>()("Reader") {}
const Read = Schema.TaggedStruct("Read", {
  text: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((text: string) => Effect.map(Reader, (name) => name + text)),
      encode: SchemaGetter.transform((text: string) => text),
    }),
  ),
})
const pageRules = Rules.of<typeof Page>()
class Page extends State.Atomic<Page>()("Page", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = pageRules(this, ({ on }) => [
    on(Read).update(Page, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
const page = Statechart.make(Page, { accepts: [Read] })

/** Each of its events asks for the Room, and tells which registration read it. */
const SitAgain = Sit.as("SitAgain")
const rotaRules = Rules.of<typeof Rota>()
class Rota extends State.Compound<Rota>()("Rota", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Free, Odd, Even])
}
class Free extends State.Atomic<Free>()("Free") {
  static rules = rotaRules(this, ({ on }) => [
    on(Read, Odd).update(Rota, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
class Odd extends State.Atomic<Odd>()("Odd") {
  static rules = rotaRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(Sit.Done),
    on(Sit.Error),
    on(Read, Even).update(Rota, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
class Even extends State.Atomic<Even>()("Even") {
  static rules = rotaRules(this, ({ invoke, on }) => [
    invoke(SitAgain, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(SitAgain.Done),
    on(SitAgain.Error),
    on(Read, Odd).update(Rota, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
const rota = Statechart.make(Rota, { accepts: [Read] })

/** Uses the Room once a timer fires. */
const lateRules = Rules.of<typeof Late>()
class Late extends State.Compound<Late>()("Late", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Waiting, Arrived])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = lateRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Arrived)])
}
class Arrived extends State.Atomic<Arrived>()("Arrived") {
  static rules = lateRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(Sit.Done).update(Late, ({ target }) => ({ log: target.log + "s" })),
    on(Sit.Error).update(Late, ({ target }) => ({ log: target.log + "?" })),
  ])
}
const late = Statechart.make(Late)

type Work = Effect.Effect<void, string, Scope.Scope>
type Policy = Effect.Effect<{ readonly times: number }>
interface Handlers {
  readonly work?: Work
  readonly policy?: Policy
  readonly bell?: Effect.Effect<number>
  readonly rang?: Effect.Effect<void>
}
type Look = Effect.Effect<string, Engine.Fault>
const never = { times: 0 }
const hour = 3_600_000

export const setup = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  /** Make a registration in a scope of its own. Returns what closes it. */
  const inScope = <A, E>(make: Effect.Effect<A, E, Engine.StatechartEngine | Scope.Scope>) =>
    Effect.gen(function* () {
      const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
      yield* Scope.provide(make, scope)
      return { close: Scope.close(scope, Exit.void) }
    })
  const bindings = ({ work, policy, bell, rang }: Handlers) => ({
    activities: { Work: () => work ?? Effect.void },
    retries: { Again: () => policy ?? Effect.succeed(never) },
    timers: { Bell: () => bell ?? Effect.succeed(hour) },
    emits: { Rang: () => rang ?? Effect.void },
  })
  const parked = Effect.map(
    Effect.forEach([desk, kid, club, inn, guest, caller, refusing, book, page, late, rota], ({ name }) =>
      ops.listParked(name),
    ),
    (all) => all.flat().length,
  )
  const log = engine.snapshot(desk.name, "one").pipe(
    Effect.map((frame) => Option.getOrThrow(frame.at(Desk)).log),
    Effect.catchTag("InstanceParked", () => Effect.succeed("parked")),
  )
  const guestLog = Effect.map(engine.snapshot(guest.name, "one"), (f) => Option.getOrThrow(f.at(Guest)).log)
  const callerLog = Effect.map(
    engine.snapshot(caller.name, "one"),
    (f) => Option.getOrThrow(f.at(Caller)).log,
  )
  const bookLog = Effect.map(engine.snapshot(book.name, "one"), (f) => Option.getOrThrow(f.at(Book)).log)
  const pageLog = Effect.map(engine.snapshot(page.name, "one"), (f) => Option.getOrThrow(f.at(Page)).log)
  const lateLog = Effect.map(engine.snapshot(late.name, "one"), (f) => Option.getOrThrow(f.at(Late)).log)
  const clubLog = Effect.map(engine.snapshot(club.name, "one"), (f) => Option.getOrThrow(f.at(Club)).log)
  const until = (read: Look, expected: string) =>
    Effect.gen(function* () {
      yield* read.pipe(
        Effect.repeat({ until: (seen) => seen === expected, schedule: Schedule.spaced("20 millis") }),
        Effect.timeoutOption("8 seconds"),
      )
      expect(yield* read).toBe(expected)
    })
  /** Nothing more happens to the machines, and none is parked. */
  const rests = (read: Look, expected: string) =>
    Effect.gen(function* () {
      yield* Effect.sleep("400 millis")
      expect(yield* read).toBe(expected)
      expect(yield* parked).toBe(0)
    })
  const [entered, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
  return {
    engine,
    ops,
    inScope,
    bindings,
    register: (handlers: Handlers, release?: Migration.Release) =>
      inScope(desk.register(bindings(handlers), release && version(release))),
    start: engine.start(desk.name, "one"),
    send: (event: typeof Note.Type | typeof Flip.Type) => engine.send(desk.name, "one", event),
    accept: (event: typeof Note.Type | typeof Flip.Type) =>
      engine.send(desk.name, "one", event, { discard: true }),
    log,
    clubLog,
    guestLog,
    callerLog,
    bookLog,
    pageLog,
    lateLog,
    until,
    rests,
    parked,
    entered: Deferred.await(entered),
    /** Say that this place was reached, and wait there for `go`. */
    pause: Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate)),
    go: Deferred.succeed(gate, undefined),
  }
})
type Kit = Effect.Success<typeof setup>
/** Registers the chart that provides the Room. */
export const provider = (calls: {
  readonly acquire?: Effect.Effect<string>
  readonly release?: Effect.Effect<void>
  readonly allow?: Effect.Effect<boolean>
}) =>
  inn
    .register(undefined, {
      access: [room.authorize({ input: () => calls.allow ?? Effect.succeed(true) })],
    })
    .pipe(
      Effect.provide(
        Room.toLayer(
          Room.of({
            acquire: () => calls.acquire ?? Effect.succeed("a"),
            release: () => calls.release ?? Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
export const inRoom = { slots: { Shared: room.instance(Statechart.id("one")) } }
const stopped = (effect: Effect.Effect<unknown, Engine.Fault>) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(effect)
    expect(exit).toEqual(Exit.fail(expect.objectContaining({ _tag: "RuntimeStopped" })))
  })

/** What happens to the failure of an Activity when its registration closes. */
const failures: readonly {
  readonly title: string
  readonly handlers: (kit: Kit) => Handlers
  readonly log: string
}[] = [
  {
    title: "a failure counts if it came before the close, also if its cleanup ends later",
    handlers: ({ pause }) => ({
      work: Effect.andThen(
        Effect.addFinalizer(() => pause),
        Effect.fail("declined"),
      ),
    }),
    log: "x",
  },
  {
    title: "a failure counts if it came before the close, also if its cleanup fails later",
    handlers: ({ pause }) => ({
      work: Effect.andThen(
        Effect.addFinalizer(() => Effect.andThen(pause, Effect.die("the pool is closed"))),
        Effect.fail("declined"),
      ),
    }),
    log: "x",
  },
  {
    title: "a defect counts if it came before the close, also if its cleanup fails later",
    handlers: ({ pause }) => ({
      work: Effect.andThen(
        Effect.addFinalizer(() => Effect.andThen(pause, Effect.die("the pool is closed"))),
        Effect.die(new Error("a bug")),
      ),
    }),
    log: "parked",
  },
  {
    title: "a failure after the close does not count",
    handlers: ({ pause }) => ({ work: Effect.andThen(pause, Effect.fail("the pool is closed")) }),
    log: "",
  },
  {
    title: "a cleanup that fails after the close does not count",
    handlers: ({ pause }) => ({
      work: Effect.addFinalizer(() => Effect.andThen(pause, Effect.die("the pool is closed"))),
    }),
    log: "",
  },
  {
    title: "a retry policy that fails after the close does not count",
    handlers: ({ pause }) => ({
      work: Effect.fail("declined"),
      policy: Effect.andThen(pause, Effect.die("the pool is closed")),
    }),
    log: "",
  },
]

interface Case {
  readonly title: string
  readonly run: (kit: Kit) => Effect.Effect<void, Engine.Fault, Engine.StatechartEngine | Scope.Scope>
}
/** A registration lives as long as the scope it was made in. The engine goes on
 * in all of these cases, and a later registration takes over. */
export const lifetimes: readonly Case[] = [
  ...failures.map(({ title, handlers, log }): Case => ({
    title,
    run: (kit) =>
      Effect.gen(function* () {
        const { close } = yield* kit.register(handlers(kit))
        yield* kit.start
        yield* kit.entered
        yield* close
        yield* kit.go
        if (log) return yield* kit.until(kit.log, log)
        yield* kit.rests(kit.log, "")
        yield* kit.register({})
        yield* kit.until(kit.log, "w")
      }),
  })),
  {
    title: "running work that succeeds is saved, and what follows it waits",
    run: (kit) =>
      Effect.gen(function* () {
        let rang = ""
        const { close } = yield* kit.register({
          work: kit.pause,
          rang: Effect.sync(() => void (rang += "old")),
        })
        yield* kit.start
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.until(kit.log, "w")
        yield* kit.rests(kit.log, "w")
        expect(rang).toBe("")
        yield* kit.register({ rang: Effect.sync(() => void (rang += "new")) })
        yield* kit.until(
          Effect.sync(() => rang),
          "new",
        )
      }),
  },
  {
    title: "an emit that fails after the close runs again",
    run: (kit) =>
      Effect.gen(function* () {
        let rang = 0
        const { close } = yield* kit.register({
          rang: Effect.andThen(kit.pause, Effect.die("the pool is closed")),
        })
        yield* kit.start
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(kit.log, "w")
        yield* kit.register({ rang: Effect.sync(() => (rang += 1)) })
        yield* kit.until(
          Effect.sync(() => String(rang)),
          "1",
        )
      }),
  },
  {
    title: "what follows running work is not lost if the next registration closes unused",
    run: (kit) =>
      Effect.gen(function* () {
        let rang = 0
        const first = yield* kit.register({ work: kit.pause })
        yield* kit.start
        yield* kit.entered
        yield* first.close
        const second = yield* kit.register({})
        yield* second.close
        yield* kit.engine.register(yield* Effect.scoped(desk.registration(kit.bindings({}))))
        yield* kit.go
        yield* kit.rests(kit.log, "w")
        yield* kit.register({ rang: Effect.sync(() => (rang += 1)) })
        yield* kit.until(
          Effect.sync(() => String(rang)),
          "1",
        )
      }),
  },
  {
    title: "the Outputs of a failure that does not count are not prepared",
    run: (kit) =>
      Effect.gen(function* () {
        let prepared = ""
        const register = (name: string) =>
          refusing
            .register({
              activities: { Reject: () => Effect.andThen(kit.pause, Effect.fail({ keys: ["a"] })) },
            })
            .pipe(
              Effect.provide(
                File.toLayer(
                  File.of({
                    prepare: () => Effect.sync(() => ((prepared += name), "a")),
                    abandon: () => Effect.void,
                    settle: () => Effect.void,
                  }),
                ),
              ),
            )
        const { close } = yield* kit.inScope(register("old"))
        yield* kit.engine.start(refusing.name, "one")
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(
          Effect.sync(() => prepared),
          "",
        )
        yield* register("new")
        yield* kit.until(
          Effect.sync(() => prepared),
          "new",
        )
      }),
  },
  {
    title: "a new start or send is refused, and a timer waits",
    run: (kit) =>
      Effect.gen(function* () {
        const { close } = yield* kit.register({ bell: Effect.succeed(200) })
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* kit.send(Flip.make({}))
        yield* close
        yield* stopped(kit.send(Note.make({ text: "1" })))
        yield* stopped(kit.accept(Note.make({ text: "2" })))
        yield* stopped(kit.engine.start(desk.name, "two"))
        // This one is not in memory, so nothing can build its handlers.
        yield* stopped(kit.engine.interrupt(desk.name, "two"))
        const target = { chartName: desk.name, instanceId: "two" }
        yield* stopped(kit.ops.interruptParked({ target, expectedIncidentId: "one" }))
        yield* stopped(kit.ops.redriveParked({ target, expectedIncidentId: "one" }))
        yield* kit.rests(kit.log, "w")
        yield* kit.register({})
        yield* kit.engine.start(desk.name, "two")
        // The machine is still in memory. It takes this at once.
        yield* kit.send(Note.make({ text: "3" }))
        yield* kit.until(
          Effect.map(kit.log, (log) => log.split("").sort().join("")),
          "3bw",
        )
      }),
  },
  {
    title: "a machine in memory goes on when the older of two registrations closes",
    run: (kit) =>
      Effect.gen(function* () {
        const { close } = yield* kit.register({})
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* kit.register({ bell: Effect.succeed(50) })
        yield* close
        yield* kit.send(Flip.make({}))
        yield* kit.until(kit.log, "wb")
      }),
  },
  {
    title: "a machine in memory uses the newest open registration from its next step",
    run: (kit) =>
      Effect.gen(function* () {
        const used: string[] = []
        const register = (name: string) =>
          kit.register({
            work: Effect.sync(() => void used.push(name + " work")),
            bell: Effect.sync(() => (used.push(name + " bell"), hour)),
          })
        yield* register("old")
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* register("new")
        // One that closed before it was used takes nothing over.
        yield* kit.engine.register(yield* Effect.scoped(desk.registration(kit.bindings({}))))
        yield* kit.engine.start(desk.name, "two")
        yield* kit.until(
          Effect.sync(() => used.join()),
          "old work,new work",
        )
        yield* kit.send(Flip.make({}))
        expect(used).toEqual(["old work", "new work", "new bell"])
      }),
  },
  {
    title: "machines go back to an older registration when a newer one closes",
    run: (kit) =>
      Effect.gen(function* () {
        const used: string[] = []
        const register = (name: string) =>
          kit.register({
            work: Effect.sync(() => void used.push(name + " work")),
            bell: Effect.sync(() => (used.push(name + " bell"), hour)),
          })
        yield* register("old")
        const { close } = yield* register("new")
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* close
        yield* kit.engine.start(desk.name, "two")
        yield* kit.until(
          Effect.sync(() => used.join()),
          "new work,old work",
        )
        yield* kit.send(Flip.make({}))
        expect(used).toEqual(["new work", "old work", "old bell"])
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "a machine that the older registration cannot read waits, and does not park",
    run: (kit) =>
      Effect.gen(function* () {
        yield* kit.register({}, one)
        const newer = yield* kit.register({ bell: Effect.succeed(200) }, two)
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* kit.send(Flip.make({}))
        yield* newer.close
        const sent = yield* Effect.exit(kit.send(Note.make({ text: "1" })))
        expect(sent).toEqual(Exit.fail(expect.objectContaining({ _tag: "CheckpointIncompatible" })))
        // The timer is due now. The older registration can do nothing with it.
        yield* Effect.sleep("500 millis")
        expect(yield* kit.parked).toBe(0)
        yield* kit.engine.start(desk.name, "two")
        // The next registration can read it, so the older one is no obstacle.
        yield* kit.register({}, two)
        yield* kit.until(kit.log, "wb")
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "running work of an older release waits while a newer one cannot read its machine",
    run: (kit) =>
      Effect.gen(function* () {
        let runs = 0
        yield* kit.register(
          {
            work: Effect.andThen(
              Effect.sync(() => runs++),
              kit.pause,
            ),
          },
          one,
        )
        yield* kit.start
        yield* kit.entered
        const newer = yield* kit.register({}, two)
        yield* kit.go
        yield* Effect.sleep("400 millis")
        const sent = yield* Effect.exit(kit.send(Note.make({ text: "1" })))
        expect(sent).toEqual(Exit.fail(expect.objectContaining({ _tag: "CheckpointIncompatible" })))
        expect(yield* kit.parked).toBe(0)
        yield* newer.close
        // The browser engine does not look again until something happens.
        yield* kit.send(Note.make({ text: "" }))
        yield* kit.until(kit.log, "w")
        // Its result could not be saved, as if another server had taken over.
        expect(runs).toBe(2)
      }),
  },
  {
    title: "handlers stay open while work uses them, and close when nothing does",
    run: (kit) =>
      Effect.gen(function* () {
        const open: string[] = []
        const seen = Effect.sync(() => open.join())
        const register = (name: string, handlers: Handlers = {}) =>
          desk.register(
            Effect.acquireRelease(
              Effect.sync(() => (open.push(name), kit.bindings(handlers))),
              () => Effect.sync(() => void open.splice(open.indexOf(name), 1)),
            ),
          )
        const note = kit.send(Note.make({ text: "." }))
        // The Activity still has its client after a newer registration arrived.
        yield* register("0", { work: Effect.andThen(kit.pause, Effect.orDie(kit.until(seen, "0,1"))) })
        yield* kit.start
        yield* kit.entered
        yield* register("1")
        yield* note
        yield* kit.go
        yield* kit.until(kit.log, ".w")
        yield* kit.until(seen, "1")
        // Let the emit of that step end, because its end is a step too.
        yield* Effect.sleep("300 millis")
        for (const name of ["2", "3", "4"]) {
          yield* register(name)
          yield* kit.until(seen, "")
          yield* note
          expect(open).toEqual([name])
        }
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "an event is read with the newest open registration",
    run: (kit) =>
      Effect.gen(function* () {
        const register = (name: string) => kit.inScope(Effect.provideService(page.register(), Reader, name))
        const send = kit.engine.send(page.name, "one", { _tag: "Read", text: "." })
        yield* register("a")
        yield* kit.engine.start(page.name, "one")
        const { close } = yield* register("b")
        yield* send
        yield* close
        yield* send
        expect(yield* kit.pageLog).toBe("b.a.")
      }),
  },
  {
    title: "a Resource and the policy for it come from the same registration",
    run: (kit) =>
      Effect.gen(function* () {
        const calls: string[] = []
        const register = (name: string, allowed: boolean) =>
          provider({
            allow: Effect.sync(() => (calls.push(name + " allow"), allowed)),
            acquire: Effect.sync(() => (calls.push(name + " acquire"), "a")),
          })
        yield* register("old", false)
        yield* kit.engine.start(inn.name, "one")
        yield* register("new", true)
        yield* guest.register({ activities: { Sit: () => Effect.void } }, inRoom)
        yield* kit.engine.start(guest.name, "one")
        yield* kit.until(kit.guestLog, "g")
        expect(calls).toEqual(["new allow", "new acquire"])
      }),
  },
  {
    title: "a defect counts even if a newer registration came and went meanwhile",
    run: (kit) =>
      Effect.gen(function* () {
        const calls: string[] = []
        const register = (name: string) =>
          provider({
            acquire: Effect.sync(() => calls.push(name)).pipe(
              Effect.andThen(kit.pause),
              Effect.andThen(Effect.die(new Error("a bug"))),
            ),
          })
        yield* register("old")
        yield* kit.engine.start(inn.name, "one")
        yield* guest.register({ activities: { Sit: () => Effect.void } }, inRoom)
        yield* kit.engine.start(guest.name, "one")
        yield* kit.entered
        const { close } = yield* kit.inScope(register("new"))
        // Another machine uses the newer one, and the first one takes a step.
        yield* kit.engine.start(inn.name, "two")
        yield* close
        yield* kit.go
        yield* kit.until(Effect.map(kit.parked, String), "1")
        expect(calls).toEqual(["old"])
      }),
  },
  {
    title: "a timer waits if its step asks a chart whose registration has closed",
    run: (kit) =>
      Effect.gen(function* () {
        const { close } = yield* kit.inScope(
          provider({ allow: Effect.andThen(kit.pause, Effect.die("the pool is closed")) }),
        )
        yield* late.register(
          { timers: { Bell: () => Effect.succeed(20) }, activities: { Sit: () => Effect.void } },
          inRoom,
        )
        yield* kit.engine.start(inn.name, "one")
        yield* kit.engine.start(late.name, "one")
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(kit.lateLog, "")
        yield* provider({})
        yield* kit.until(kit.lateLog, "s")
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "an Activity that waits for a slot does not start once its registration has closed",
    run: (kit) =>
      Effect.gen(function* () {
        const calls: string[] = []
        yield* provider({})
        const register = (name: string) =>
          kit.inScope(
            guest.register(
              {
                activities: {
                  Sit: () =>
                    Effect.gen(function* () {
                      calls.push(name)
                      if (calls.length > 1) return
                      // The first machine still cleans up after its slot was given away.
                      yield* Effect.addFinalizer(() => kit.pause)
                      return yield* Effect.never
                    }),
                },
              },
              inRoom,
            ),
          )
        const { close } = yield* register("old")
        yield* kit.engine.start(inn.name, "one")
        yield* kit.engine.start(guest.name, "first")
        yield* kit.until(
          Effect.sync(() => calls.join()),
          "old",
        )
        yield* kit.engine.start(guest.name, "one")
        yield* Effect.forkScoped(kit.engine.interrupt(guest.name, "first"))
        yield* kit.entered
        yield* Effect.sleep("200 millis")
        yield* close
        yield* register("new")
        yield* kit.go
        yield* kit.until(kit.guestLog, "g")
        expect(calls).toEqual(["old", "new"])
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "handlers that cannot be built are built again when the machine needs them",
    run: (kit) =>
      Effect.gen(function* () {
        let [built, bell] = [0, 0]
        const { close } = yield* kit.register({})
        yield* kit.start
        yield* kit.until(kit.log, "w")
        yield* close
        const handlers = kit.bindings({ bell: Effect.sync(() => (bell++, hour)) })
        yield* desk.register(
          Effect.suspend(() => (++built === 1 ? Effect.die("not ready") : Effect.succeed(handlers))),
        )
        yield* kit.send(Flip.make({})).pipe(
          Effect.retry({
            times: 100,
            while: ({ _tag }) => _tag === "InvalidRegistrable",
            schedule: Schedule.spaced("50 millis"),
          }),
        )
        expect(bell).toBe(1)
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "the scope that installs a registration does not end it",
    run: (kit) =>
      Effect.gen(function* () {
        const made = yield* desk.registration(kit.bindings({ work: Effect.fail("declined") }))
        const { close } = yield* kit.inScope(kit.engine.register(made))
        yield* close
        yield* kit.start
        yield* kit.until(kit.log, "x")
      }),
  },
  {
    title: "a child whose parent's registration closed still records its failure",
    run: (kit) =>
      Effect.gen(function* () {
        yield* kid.register({
          activities: { Work: () => Effect.andThen(kit.pause, Effect.fail("declined")) },
        })
        const { close } = yield* kit.inScope(
          club.register({ retries: { Again: () => Effect.succeed(never) } }),
        )
        yield* kit.engine.start(club.name, "one")
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(kit.clubLog, "")
        yield* club.register({ retries: { Again: () => Effect.succeed(never) } })
        yield* kit.until(kit.clubLog, "k")
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "the retry policy of a child that fails after the close does not count",
    run: (kit) =>
      Effect.gen(function* () {
        yield* kid.register({ activities: { Work: () => Effect.fail("declined") } })
        const policy = Effect.andThen(kit.pause, Effect.die("the pool is closed"))
        const { close } = yield* kit.inScope(club.register({ retries: { Again: () => policy } }))
        yield* kit.engine.start(club.name, "one")
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(kit.clubLog, "")
        yield* club.register({ retries: { Again: () => Effect.succeed(never) } })
        yield* kit.until(kit.clubLog, "k")
        expect(yield* kit.parked).toBe(0)
      }),
  },
  {
    title: "a new Activity waits for the registration of the chart that provides its Resource",
    run: (kit) =>
      Effect.gen(function* () {
        let acquired = ""
        const named = (name: string) => provider({ acquire: Effect.sync(() => (acquired += name)) })
        const { close } = yield* kit.inScope(named("old"))
        yield* guest.register({ activities: { Sit: () => Effect.void } }, inRoom)
        yield* kit.engine.start(inn.name, "one")
        yield* close
        yield* kit.engine.start(guest.name, "one")
        const seq = Effect.map(kit.engine.snapshot(guest.name, "one"), (frame) => frame.seq)
        const before = yield* seq
        // It saves nothing while it waits, however often it looks.
        yield* Effect.sleep("600 millis")
        yield* kit.rests(kit.guestLog, "")
        expect(yield* seq).toBe(before)
        yield* named("new")
        yield* kit.until(kit.guestLog, "g")
        expect(acquired).toBe("new")
      }),
  },
  {
    title: "an Activity whose registration closes while it acquires a Resource does not run",
    run: (kit) =>
      Effect.gen(function* () {
        const calls: string[] = []
        yield* provider({
          acquire: Effect.as(kit.pause, "a"),
          release: Effect.sync(() => void calls.push("release")),
        })
        const register = (name: string) =>
          guest.register({ activities: { Sit: () => Effect.sync(() => void calls.push(name)) } }, inRoom)
        const { close } = yield* kit.inScope(register("old"))
        yield* kit.engine.start(inn.name, "one")
        yield* kit.engine.start(guest.name, "one")
        yield* kit.entered
        yield* close
        yield* kit.go
        yield* kit.rests(kit.guestLog, "")
        expect(calls).toEqual(["release"])
        yield* register("new")
        yield* kit.until(kit.guestLog, "g")
        expect(calls).toEqual(["release", "new", "release"])
      }),
  },
]
/** The in-process engine saves nothing, so no later registration can take its
 * machines over. What runs goes on. */
export const inProcess: Case = {
  title: "the in-process engine refuses a new start or send, and finishes what runs",
  run: (kit) =>
    Effect.gen(function* () {
      const { close } = yield* kit.register({
        work: Effect.andThen(kit.pause, Effect.fail("declined")),
        bell: Effect.succeed(200),
      })
      yield* kit.start
      yield* kit.entered
      yield* kit.send(Flip.make({}))
      yield* close
      yield* stopped(kit.send(Note.make({ text: "1" })))
      yield* stopped(kit.accept(Note.make({ text: "2" })))
      yield* stopped(kit.engine.start(desk.name, "two"))
      yield* kit.go
      yield* kit.until(kit.log, "xb")
    }),
}
export const ownProvider: Case = {
  title: "",
  run: (kit) =>
    Effect.gen(function* () {
      const calls: string[] = []
      const register = (name: string) =>
        provider({
          allow: Effect.sync(() => (calls.push(name + " allow"), true)),
          acquire: Effect.sync(() => (calls.push(name + " acquire"), "a")),
        })
      yield* register("old")
      yield* kit.engine.start(inn.name, "one")
      yield* register("new")
      yield* guest.register({ activities: { Sit: () => Effect.void } }, inRoom)
      yield* kit.engine.start(guest.name, "one")
      yield* kit.until(kit.guestLog, "g")
      expect(calls).toEqual(["old allow", "old acquire"])
    }),
}
/** Cluster accepts a send before it runs the step. The send stays in the queue
 * of its machine, and holds up neither running work nor its order. */
const inOrder: Case = {
  title: "accepted sends wait for the next registration in order",
  run: (kit) =>
    Effect.gen(function* () {
      const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const { close } = yield* kit.register({
        work: Effect.andThen(Deferred.succeed(working, undefined), Deferred.await(finish)),
        bell: Effect.andThen(kit.pause, Effect.die("the pool is closed")),
      })
      yield* kit.start
      // It must be running already, because nothing new starts after the close.
      yield* Deferred.await(working)
      yield* kit.accept(Flip.make({}))
      yield* kit.entered
      const more: Fiber.Fiber<unknown, Engine.Fault>[] = []
      for (const text of ["1", "2"]) {
        const sent = yield* Effect.forkScoped(kit.accept(Note.make({ text })))
        more.push(sent)
        // PostgreSQL stores it now. SQLite cannot before the step ends, but it
        // keeps the order in which the sends arrived.
        yield* Effect.timeoutOption(Fiber.join(sent), "1 second")
      }
      yield* close
      yield* kit.go
      yield* Fiber.joinAll(more)
      yield* Deferred.succeed(finish, undefined)
      yield* kit.until(kit.log, "w")
      yield* kit.rests(kit.log, "w")
      // The next registration closes during the step of the first held event.
      const [entered, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const next = yield* kit.register({
        bell: Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(go)),
          Effect.andThen(Effect.interrupt),
        ),
      })
      yield* Deferred.await(entered)
      yield* next.close
      yield* Deferred.succeed(go, undefined)
      yield* kit.rests(kit.log, "w")
      yield* kit.register({ bell: Effect.succeed(hour) })
      yield* kit.until(kit.log, "w12")
      // The first one was not lost either.
      const frame = yield* kit.engine.snapshot(desk.name, "one")
      expect(Option.isSome(frame.at(Loud))).toBe(true)
      expect(yield* kit.parked).toBe(0)
    }),
}
const coded = (when: "decode" | "encode"): Case => ({
  title: `an accepted send stays if the registration closes before its step can ${when} it`,
  run: (kit) =>
    Effect.gen(function* () {
      codec = {}
      const { close } = yield* kit.inScope(book.register())
      yield* kit.engine.start(book.name, "one")
      const put = (text: string) => kit.engine.send(book.name, "one", Put.make({ text }), { discard: true })
      // The caller decodes the event too, before the send is accepted.
      let calls = when === "decode" ? 0 : 1
      codec = {
        [when]: (text: string) =>
          text === "1" && calls++ === 1
            ? Effect.andThen(kit.pause, Effect.die("the client is closed"))
            : Effect.void,
      }
      yield* put("1")
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("300 millis")
      yield* book.register()
      yield* put("2")
      yield* kit.until(kit.bookLog, "12")
      expect(yield* kit.parked).toBe(0)
    }).pipe(Effect.ensuring(Effect.sync(() => (codec = {})))),
})
const unborn: Case = {
  title: "an accepted send that starts its machine keeps its place",
  run: (kit) =>
    Effect.gen(function* () {
      const { close } = yield* kit.inScope(book.register())
      const put = (text: string) => kit.engine.send(book.name, "one", Put.make({ text }), { discard: true })
      let calls = 0
      codec = {
        decode: (text) =>
          text === "1" && ++calls === 2
            ? Effect.andThen(kit.pause, Effect.die("the client is closed"))
            : Effect.void,
      }
      yield* put("1")
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("300 millis")
      yield* book.register()
      yield* put("2")
      yield* kit.until(
        Effect.catchTag(kit.bookLog, "InstanceNotStarted", () => Effect.succeed("")),
        "12",
      )
      expect(yield* kit.parked).toBe(0)
    }).pipe(Effect.ensuring(Effect.sync(() => (codec = {})))),
}
const provided: Case = {
  title: "an accepted send waits for a chart that provides a Resource, and so do later ones",
  run: (kit) =>
    Effect.gen(function* () {
      const { close } = yield* kit.inScope(
        provider({ allow: Effect.andThen(kit.pause, Effect.die("the pool is closed")) }),
      )
      yield* caller.register({ activities: { Sit: () => Effect.void } }, inRoom)
      yield* kit.engine.start(inn.name, "one")
      yield* kit.engine.start(caller.name, "one")
      const accept = (event: typeof Note.Type | typeof Flip.Type) =>
        kit.engine.send(caller.name, "one", event, { discard: true })
      yield* accept(Flip.make({}))
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("300 millis")
      yield* accept(Note.make({ text: "1" }))
      yield* kit.rests(kit.callerLog, "")
      yield* provider({})
      yield* kit.until(
        Effect.map(kit.callerLog, (log) => log.split("").sort().join("")),
        "1s",
      )
    }),
}
/** Three events wait in line. While the first one is applied, a newer registration
 * comes. The earlier one stays open. */
const replaced = (whose: "the machine" | "a provider"): Case => ({
  title: `each event in line uses the newest registration of ${whose}`,
  run: (kit) =>
    Effect.gen(function* () {
      const [entered, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const register = (name: string) =>
        rota
          .register({ activities: { Sit: () => Effect.void } }, inRoom)
          .pipe(Effect.provideService(Reader, name))
      const { close } = yield* kit.inScope(
        provider({ allow: Effect.andThen(kit.pause, Effect.die("the pool is closed")) }),
      )
      yield* register("a")
      yield* kit.engine.start(inn.name, "one")
      yield* kit.engine.start(rota.name, "one")
      const post = (text: string) =>
        kit.engine.send(rota.name, "one", { _tag: "Read", text }, { discard: true })
      yield* post("1")
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("300 millis")
      yield* post("2")
      yield* post("3")
      const asked: string[] = []
      yield* provider({
        allow: Effect.gen(function* () {
          asked.push("old")
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(gate)
          return true
        }),
      })
      yield* Deferred.await(entered)
      if (whose === "the machine") yield* register("b")
      else yield* provider({ allow: Effect.sync(() => !!asked.push("new")) })
      yield* Deferred.succeed(gate, undefined)
      yield* kit.until(
        Effect.map(kit.engine.snapshot(rota.name, "one"), (f) => Option.getOrThrow(f.at(Rota)).log),
        whose === "the machine" ? "a1b2b3" : "a1a2a3",
      )
      expect(asked).toEqual(whose === "the machine" ? ["old", "old", "old"] : ["old", "new", "new"])
      expect(yield* kit.parked).toBe(0)
    }),
})
export const accepted: readonly Case[] = [
  inOrder,
  coded("decode"),
  coded("encode"),
  unborn,
  provided,
  replaced("the machine"),
  replaced("a provider"),
]
/** What fails after a close is saved nowhere, so the log has to tell it, once. */
const told = (
  title: string,
  fail: (kit: Kit, bug: Effect.Effect<never>) => Handlers,
  accept = false,
): Case => ({
  title: "the log tells once why " + title,
  run: (kit) =>
    Effect.gen(function* () {
      const { close } = yield* kit.register(fail(kit, Effect.die(new Error("a bug"))))
      yield* kit.start
      if (accept) {
        yield* kit.until(kit.log, "w")
        yield* Effect.exit(kit.accept(Flip.make({}))).pipe(Effect.forkScoped)
      }
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("700 millis")
      expect(yield* kit.parked).toBe(0)
    }),
})
export const logs: readonly Case[] = [
  told("an Activity failed", ({ pause }, bug) => ({ work: Effect.andThen(pause, bug) })),
  told("a cleanup failed", ({ pause }, bug) => ({
    work: Effect.andThen(
      Effect.addFinalizer(() => Effect.andThen(pause, bug)),
      Effect.fail("declined"),
    ),
  })),
  told("an emit failed", ({ pause }, bug) => ({ rang: Effect.andThen(pause, bug) })),
  told("the step of an event failed", ({ pause }, bug) => ({ bell: Effect.andThen(pause, bug) }), true),
]
/** The queue tries this event again and again while the provider is closed. */
export const queuedLog: Case = {
  title: "the log tells once why a queued event failed",
  run: (kit) =>
    Effect.gen(function* () {
      const { close } = yield* kit.inScope(
        provider({ allow: Effect.andThen(kit.pause, Effect.die(new Error("a bug"))) }),
      )
      yield* caller.register({ activities: { Sit: () => Effect.void } }, inRoom)
      yield* kit.engine.start(inn.name, "one")
      yield* kit.engine.start(caller.name, "one")
      yield* kit.engine.send(caller.name, "one", Flip.make({}), { discard: true })
      yield* kit.entered
      yield* close
      yield* kit.go
      yield* Effect.sleep("1500 millis")
      expect(yield* kit.parked).toBe(0)
    }),
}
/** Run one of `logs`, and check what the log has. */
export function tells<E, R>(
  { run }: Case,
  engine: Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E, R>,
) {
  const { about, logger } = journal()
  return Effect.gen(function* () {
    yield* Effect.flatMap(setup, run).pipe(Effect.provide(engine))
    expect(about("a bug")).toEqual([expect.objectContaining({ level: "WARN" })])
  }).pipe(Effect.provide(logger))
}
export const lives = ({ run }: Case) => Effect.flatMap(setup, run)

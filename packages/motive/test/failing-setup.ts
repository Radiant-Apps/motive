import { expect } from "vitest"
import {
  type Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
  Semaphore,
} from "effect"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"
import { desk } from "./lifetime.js"
import { one, two, version } from "./message-release.js"

export const Add = Schema.TaggedStruct("Add", { text: Schema.String })
const Wait = Activity.make("Wait", { success: Schema.Void })
class Kid extends State.Compound<Kid>()("Kid") {
  static states = States.make(() => [Out, Back])
}
class Out extends State.Atomic<Out>()("Out") {
  static rules = Rules.of<typeof Kid>()(this, ({ invoke, on }) => [invoke(Wait), on(Wait.Done, Back)])
}
class Back extends State.Done<Back>()("Back") {}
export const kid = Statechart.make(Kid)

const Ring = Timer.relative("Ring")
export class Shop extends State.Atomic<Shop>()("Shop", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Shop>()(this, ({ arm, on, spawn }) => [
    spawn(kid),
    arm(Ring),
    on(kid.Done).update(Shop, ({ state }) => ({ log: state.log + "k" })),
    on(Ring.Done).update(Shop, ({ state }) => ({ log: state.log + "r" })),
    on(Add).update(Shop, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
export const shop = Statechart.make(Shop, { accepts: [Add] })

const Echo = Timer.relative("Echo")
const towerRules = Rules.of<typeof Tower>()
class Tower extends State.Compound<Tower>()("Tower") {
  static states = States.make(() => [Quiet, Loud])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = towerRules(this, ({ arm, on, spawn }) => [
    spawn(kid),
    arm(Ring),
    on(Ring.Done, Loud),
    on(kid.Done, Loud),
  ])
}
/** Entering it needs a handler. */
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = towerRules(this, ({ arm, on }) => [arm(Echo), on(Echo.Done)])
}
const tower = Statechart.make(Tower)

const Room = Resource.make("Room", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Room.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
class Inn extends State.Atomic<Inn>()("Inn") {
  static rules = Rules.of<typeof Inn>()(this, ({ provide }) => [provide(Room, { exclusive: true })])
}
export const inn = Statechart.make(Inn)
const room = inn.resource(Room)
const Shared = Room.slot("Shared")
class Guest extends State.Atomic<Guest>()("Guest", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("a") })).using(Shared),
    on(Sit.Done).update(Guest, ({ state }) => ({ log: state.log + "g" })),
    on(Sit.Error).update(Guest, ({ state }) => ({ log: state.log + "?" })),
  ])
}
export const guest = Statechart.make(Guest)

/** The parent of a booth uses the same name for an event as the engine does for a step. */
const Cancel = Schema.TaggedStruct("Cancel", {})
const Sold = Schema.TaggedStruct("Sold", {})
const Closed = Schema.TaggedStruct("Closed", {})
class Booth extends State.Atomic<Booth>()("Booth") {
  static rules = Rules.of<typeof Booth>()(this, ({ exit, invoke, on }) => [
    invoke(Wait),
    on(Wait.Done),
    on(Cancel).emit(Sold),
    exit().emit(Closed),
  ])
}
const booth = Statechart.make(Booth, { accepts: [Cancel] })
const fairRules = Rules.of<typeof Fair>()
class Fair extends State.Compound<Fair>()("Fair") {
  static states = States.make(() => [Lively, Empty])
}
class Lively extends State.Atomic<Lively>()("Lively") {
  static rules = fairRules(this, ({ on, spawn }) => [spawn(booth), on(Cancel, Empty)])
}
class Empty extends State.Atomic<Empty>()("Empty") {}
const fair = Statechart.make(Fair, { accepts: [Cancel] })

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
class Vault extends State.Atomic<Vault>()("Vault") {
  static rules = Rules.of<typeof Vault>()(this, ({ exit, invoke, on, provide }) => [
    provide(File),
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
    exit().emit(Closed),
  ])
}
const vault = Statechart.make(Vault)
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ invoke, on, provide }) => [
    provide(File),
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
  ])
}
const shelf = Statechart.make(Shelf)

export type Fault = "fails" | "hangs"
type Services = Engine.StatechartEngine | Engine.StatechartOps
type Problem = Engine.Fault | Cause.TimeoutError
/** Makes an engine on the state that an earlier one saved. */
export type Open = () => Layer.Layer<Services>
const hour = 3_600_000
/** Part of the author's error. Only the log of its own server may have it. */
export const secret = "the password is wrong"

/** A call that must end although some setup does not. */
const soon = <A, E, R>(what: string, call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.timeoutOption(call, "5 seconds"), (done) => {
    expect(what + (Option.isSome(done) ? " ends" : " hangs")).toBe(what + " ends")
  })
/** A few machines, and the saved state that one engine leaves to the next. The
 * setup code of a chart runs for each machine, and `breaks` names a machine, or a
 * chart, for which it fails or hangs. */
const makeWorld = (open: Open) =>
  Effect.gen(function* () {
    const faults = new Map<string, { readonly fault: Fault; readonly mended: Deferred.Deferred<void> }>()
    const builds: string[] = []
    /** What hangs now, by the name that `breaks` got. */
    const hanging: string[] = []
    /** What the setup of a machine does first. */
    const before = new Map<string, Effect.Effect<void>>()
    const calls: string[] = []
    const gate = yield* Deferred.make<void>()
    const bell = { after: hour, echoes: true }
    const work = { breaks: false }
    const mail = { handled: true, stuck: false }
    const ready = Effect.gen(function* () {
      const { chartName, instanceId } = yield* Statechart.CurrentInstance
      builds.push(instanceId)
      yield* before.get(instanceId) ?? Effect.void
      const name = faults.has(instanceId) ? instanceId : chartName
      const found = faults.get(name)
      if (found?.fault === "fails") return yield* Effect.die(new Error(secret))
      if (!found) return
      hanging.push(name)
      const ends = Effect.sync(() => void hanging.splice(hanging.indexOf(name), 1))
      yield* Effect.ensuring(Deferred.await(found.mended), ends)
    })
    /** Runs until the gate opens. Notes when it is stopped. */
    const wait = (name: string) =>
      Effect.sync(() => calls.push(name + " runs")).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            work.breaks ? Effect.die(new Error("a mistake in an Activity")) : Deferred.await(gate),
          ),
        ),
        Effect.onInterrupt(() => Effect.sync(() => void calls.push(name + " stopped"))),
      )
    const openShop = shop.register(Effect.as(ready, { timers: { Ring: () => Effect.succeed(bell.after) } }))
    const openTower = tower.register(
      Effect.as(ready, {
        timers: {
          Ring: () => Effect.succeed(bell.after),
          Echo: () => (bell.echoes ? Effect.succeed(hour) : Effect.die(new Error("a mistake in a timer"))),
        },
      }),
    )
    const openInn = inn.register(undefined, { access: [room.authorize({ input: () => true })] }).pipe(
      Effect.provide(
        Room.toLayer(
          Effect.as(
            ready,
            Room.of({
              acquire: () => Effect.succeed("a"),
              release: () => Effect.void,
              releaseGrant: () => Effect.sync(() => void calls.push("room is given back")),
            }),
          ),
        ),
      ),
    )
    const openGuest = guest.register(Effect.as(ready, { activities: { Sit: () => wait("guest") } }), {
      slots: { Shared: room.instance(Statechart.id("one")) },
    })
    const openBooth = booth.register(
      Effect.map(ready, () => ({
        activities: { Wait: () => wait("booth") },
        ...(mail.handled && {
          emits: {
            Sold: () => (mail.stuck ? Effect.never : Effect.sync(() => void calls.push("booth sold"))),
            Closed: () => Effect.sync(() => void calls.push("booth closed")),
          },
        }),
      })),
    )
    const engine = <A>(
      use: (engine: Engine.StatechartEngine["Service"]) => Effect.Effect<A, Engine.Fault>,
    ) => Effect.flatMap(Engine.StatechartEngine, use)
    const log = (id: string) =>
      engine((driver) => driver.snapshot(shop.name, id)).pipe(
        Effect.map((frame) =>
          frame._tag === "Running" ? Option.getOrThrow(frame.at(Shop)).log : frame._tag,
        ),
        Effect.catch((error) => Effect.succeed(error._tag)),
      )
    const until = <R>(read: Effect.Effect<string, never, R>, expected: string) =>
      Effect.gen(function* () {
        yield* read.pipe(
          Effect.repeat({ until: (seen) => seen === expected, schedule: Schedule.spaced("20 millis") }),
          Effect.timeoutOption("10 seconds"),
        )
        expect(yield* read).toBe(expected)
      })
    let others = 0
    return {
      builds,
      before,
      bell,
      work,
      mail,
      log,
      until,
      engine,
      openShop,
      openInn,
      openGuest,
      gate: Deferred.succeed(gate, undefined),
      /** Wait until the setup hangs. */
      hangs: (name: string) =>
        until(
          Effect.sync(() => String(hanging.includes(name))),
          "true",
        ),
      /** How often the setup of a machine has begun. */
      tries: (id: string) => builds.filter((built) => built === id).length,
      /** What has happened to the kids, the guests or the room. */
      seen: (whose: string) =>
        Effect.sync(() =>
          calls
            .filter((call) => call.startsWith(whose))
            .join()
            .replaceAll(whose + " ", ""),
        ),
      breaks: (name: string, fault: Fault) =>
        Effect.sync(() => faults.set(name, { fault, mended: Deferred.makeUnsafe<void>() })),
      /** The next try works, and one that hangs goes on. */
      mend: (name: string) =>
        Effect.suspend(() => {
          const found = faults.get(name)
          faults.delete(name)
          return found ? Deferred.succeed(found.mended, undefined) : Effect.void
        }),
      /** The next try works, but one that hangs still hangs. */
      forget: (name: string) => Effect.sync(() => faults.delete(name)),
      start: (id: string) => engine((driver) => driver.start(shop.name, id)),
      add: (id: string, text: string) => engine((driver) => driver.send(shop.name, id, Add.make({ text }))),
      accept: (id: string, text: string) =>
        engine((driver) => driver.send(shop.name, id, Add.make({ text }), { discard: true })),
      interrupt: (id: string) => engine((driver) => driver.interrupt(shop.name, id)),
      /** Another machine of the same chart starts and handles an event. */
      others: Effect.gen(function* () {
        const id = "other-" + others++
        const calls = engine((driver) =>
          Effect.andThen(driver.start(shop.name, id), driver.send(shop.name, id, Add.make({ text: "o" }))),
        )
        yield* soon("a call to another machine", calls)
      }),
      parked: Effect.flatMap(Engine.StatechartOps, (ops) =>
        Effect.forEach([shop, tower, kid, inn, guest, booth], ({ name }) => ops.listParked(name)),
      ).pipe(Effect.map((all) => all.flat().length)),
      /** Run an engine on what the last one has saved, and close it. */
      life: <A, E>(body: Effect.Effect<A, E, Services | Scope.Scope>) =>
        Effect.gen(function* () {
          const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
          const context = yield* Layer.buildWithScope(open(), scope)
          const run = Effect.gen(function* () {
            yield* kid.register(Effect.as(ready, { activities: { Wait: () => wait("kid") } }))
            yield* openShop
            yield* openTower
            yield* openInn
            yield* openGuest
            yield* openBooth
            yield* fair.register()
            return yield* body
          })
          const result = yield* run.pipe(Scope.provide(scope), Effect.provideContext(context))
          yield* soon("closing the engine", Scope.close(scope, Exit.void))
          return result
        }),
    }
  })
type World = Effect.Success<ReturnType<typeof makeWorld>>

/** A call that needs the handlers of machine "one". It fails while they cannot be
 * made, and waits while they are being made. Returns how it ends later. */
const refused = <A, R>(world: World, fault: Fault, call: Effect.Effect<A, Engine.Fault, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(Effect.exit(call))
    if (fault === "hangs") {
      yield* world.hangs("one")
      yield* world.others
      expect(fiber.pollUnsafe()).toBeUndefined()
      return { later: Effect.flatten(Fiber.join(fiber)) }
    }
    const exit = yield* Effect.timeoutOption(Fiber.join(fiber), "5 seconds")
    expect(exit).toEqual(
      Option.some(
        Exit.fail(
          expect.objectContaining({
            _tag: "InvalidRegistrable",
            reason: "ActivationFailed",
            evidence: [{ kind: "Die", index: 0 }],
          }),
        ),
      ),
    )
    expect(JSON.stringify(exit)).not.toContain(secret)
    // A caller does not start a try of its own right after one that failed.
    const later = Effect.retry(call, {
      while: (error) => error._tag === "InvalidRegistrable",
      schedule: Schedule.spaced("50 millis"),
      times: 200,
    })
    return { later }
  })
/** What a guest has noted about its seat. */
const noted = (world: World, id: string) =>
  world
    .engine((engine) => engine.snapshot(guest.name, id))
    .pipe(
      Effect.map((frame) =>
        frame._tag === "Running" ? Option.getOrThrow(frame.at(Guest)).log : frame._tag,
      ),
      Effect.catch((error) => Effect.succeed(error._tag)),
    )
const sorted = (text: string) => text.split("").sort().join("")

export interface Case {
  readonly title: string
  readonly run: (world: World) => Effect.Effect<void, Problem, Scope.Scope>
}
/** Runs for setup that fails, and for setup that hangs. */
interface Pair {
  readonly title: (fault: Fault) => string
  readonly run: (world: World, fault: Fault) => Effect.Effect<void, Problem, Scope.Scope>
}
const both = ({ title, run }: Pair): readonly Case[] =>
  (["fails", "hangs"] as const).map((fault) => ({ title: title(fault), run: (world) => run(world, fault) }))

/** These need no saved state. */
const starting: readonly Pair[] = [
  {
    title: (fault) => `a machine whose setup ${fault} cannot start, and others can`,
    run: (world, fault) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks("one", fault)
          const { later } = yield* refused(world, fault, world.start("one"))
          yield* world.others
          expect(yield* world.log("one")).toBe("InstanceNotStarted")
          yield* world.mend("one")
          expect(yield* later).toMatchObject({ outcome: "Started" })
          yield* world.add("one", "1")
          expect(yield* world.log("one")).toBe("1")
          expect(yield* world.parked).toBe(0)
        }),
      ),
  },
]
export const starts: readonly Case[] = [
  ...starting.flatMap(both),
  {
    title: "the setup of a machine can wait for the answer of another machine",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          world.before.set("one", Effect.orDie(Effect.asVoid(engine.start(shop.name, "two"))))
          yield* soon("the start", world.start("one"))
          expect(yield* world.log("two")).toBe("")
        }),
      ),
  },
  {
    title: "a caller that leaves while the setup hangs starts nothing",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks("one", "hangs")
          const left = yield* Effect.timeoutOption(world.start("one"), "300 millis")
          expect(Option.isNone(left)).toBe(true)
          yield* world.mend("one")
          yield* Effect.sleep("400 millis")
          expect(yield* world.log("one")).toBe("InstanceNotStarted")
        }),
      ),
  },
]
/** The same for engines whose machines outlive them. */
const outliving: readonly Pair[] = [
  {
    title: (fault) => `after a restart, a send waits or fails while the setup ${fault}`,
    run: (world, fault) =>
      Effect.gen(function* () {
        yield* world.life(world.start("one"))
        yield* world.breaks("one", fault)
        yield* world.life(
          Effect.gen(function* () {
            const { later } = yield* refused(world, fault, world.add("one", "1"))
            const { later: again } = yield* refused(world, fault, world.start("one"))
            yield* world.others
            expect(yield* world.log("one")).toBe("")
            yield* world.mend("one")
            yield* later
            expect(yield* again).toMatchObject({ outcome: "AlreadyStarted" })
            expect(yield* world.log("one")).toBe("1")
            expect(yield* world.parked).toBe(0)
          }),
        )
      }),
  },
  {
    title: (fault) => `a timer and the result of a child wait while the setup of their machine ${fault}`,
    run: (world, fault) =>
      Effect.gen(function* () {
        // It rings only after the restart, also on a slow computer.
        world.bell.after = 2000
        yield* world.life(world.start("one"))
        world.bell.after = hour
        yield* world.breaks("one", fault)
        yield* world.life(
          Effect.gen(function* () {
            const last = Effect.map(world.seen("kid"), (seen) => seen.split(",").at(-1)!)
            yield* world.until(last, "runs")
            yield* world.gate
            yield* world.others
            yield* Effect.sleep("2500 millis")
            expect(yield* world.log("one")).toBe("")
            expect(yield* world.parked).toBe(0)
            yield* world.mend("one")
            yield* world.until(Effect.map(world.log("one"), sorted), "kr")
            yield* Effect.sleep("300 millis")
            expect(sorted(yield* world.log("one"))).toBe("kr")
            expect(yield* world.parked).toBe(0)
          }),
        )
      }),
  },
  {
    title: (fault) => `a child whose setup ${fault} starts later, and its parent goes on`,
    run: (world, fault) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks(kid.name, fault)
          yield* world.start("one")
          yield* world.add("one", "1")
          yield* Effect.sleep("1 second")
          yield* world.add("one", "2")
          expect(yield* world.log("one")).toBe("12")
          expect(yield* world.parked).toBe(0)
          yield* world.mend(kid.name)
          yield* world.gate
          yield* world.until(world.log("one"), "12k")
          expect(yield* world.parked).toBe(0)
        }),
      ),
  },
  {
    title: (fault) => `an interrupt reaches a machine whose setup ${fault}, and its child`,
    run: (world, fault) =>
      Effect.gen(function* () {
        yield* world.life(Effect.andThen(world.start("one"), world.until(world.seen("kid"), "runs")))
        yield* world.breaks("one", fault)
        yield* world.life(
          Effect.gen(function* () {
            yield* world.until(world.seen("kid"), "runs,stopped,runs")
            yield* soon("the interrupt", world.interrupt("one"))
            expect(yield* world.log("one")).toBe("Interrupted")
            yield* world.until(world.seen("kid"), "runs,stopped,runs,stopped")
            yield* world.others
            expect(yield* world.parked).toBe(0)
          }),
        )
      }),
  },
  {
    title: (fault) => `a machine stops a child whose setup ${fault}`,
    run: (world, fault) =>
      Effect.gen(function* () {
        yield* world.life(Effect.andThen(world.start("one"), world.until(world.seen("kid"), "runs")))
        yield* world.breaks(kid.name, fault)
        yield* world.life(
          Effect.gen(function* () {
            yield* world.interrupt("one")
            yield* Effect.sleep("500 millis")
            yield* world.mend(kid.name)
            yield* Effect.sleep("1 second")
            // It never ran again.
            expect(yield* world.seen("kid")).toBe("runs,stopped")
            expect(yield* world.parked).toBe(0)
          }),
        )
      }),
  },
  {
    title: (fault) => `an Activity waits for a Resource of a machine whose setup ${fault}`,
    run: (world, fault) =>
      Effect.gen(function* () {
        yield* world.life(world.engine((engine) => engine.start(inn.name, "one")))
        yield* world.breaks("one", fault)
        yield* world.gate
        yield* world.life(
          Effect.gen(function* () {
            yield* world.engine((engine) => engine.start(guest.name, "guest"))
            yield* world.others
            yield* Effect.sleep("1 second")
            expect(yield* world.seen("guest")).toBe("")
            expect(yield* world.parked).toBe(0)
            yield* world.mend("one")
            yield* world.until(noted(world, "guest"), "g")
            yield* world.until(world.seen("room"), "is given back")
            expect(yield* world.seen("guest")).toBe("runs")
            expect(yield* world.parked).toBe(0)
          }),
        )
      }),
  },
  {
    title: (fault) => `a machine in memory waits for the newest registration while its setup ${fault}`,
    run: (world, fault) =>
      world.life(
        Effect.gen(function* () {
          for (const id of ["one", "two"]) yield* world.start(id)
          yield* world.until(world.seen("kid"), "runs,runs")
          for (const id of ["one", "two"]) yield* world.breaks(id, fault)
          yield* world.openShop
          const { later } = yield* refused(world, fault, world.add("one", "1"))
          yield* world.others
          yield* soon("the interrupt", world.interrupt("two"))
          expect(yield* world.log("two")).toBe("Interrupted")
          expect(yield* world.log("one")).toBe("")
          yield* world.mend("one")
          yield* later
          yield* world.gate
          yield* world.until(world.log("one"), "1k")
          expect(yield* world.parked).toBe(0)
        }),
      ),
  },
  {
    title: (fault) =>
      `an interrupt ends an Activity whose result waits while the setup of its machine ${fault}`,
    run: (world, fault) =>
      world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(inn.name, "one"))
          yield* world.engine((engine) => engine.start(guest.name, "guest"))
          yield* world.until(world.seen("guest"), "runs")
          yield* world.breaks(guest.name, fault)
          yield* world.openGuest
          yield* world.gate
          yield* Effect.sleep("400 millis")
          expect(yield* noted(world, "guest")).toBe("")
          yield* soon(
            "the interrupt",
            world.engine((engine) => engine.interrupt(guest.name, "guest")),
          )
          yield* world.until(world.seen("room"), "is given back")
          expect(yield* world.parked).toBe(0)
        }),
      ),
  },
]
const returned = (name: string): Pair => ({
  title: (fault) =>
    `an interrupted machine gives its Resource back once the setup of the ${name} ${fault === "fails" ? "no longer fails" : "no longer hangs"}`,
  run: (world, fault) =>
    Effect.gen(function* () {
      yield* world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(inn.name, "one"))
          yield* world.engine((engine) => engine.start(guest.name, "guest"))
          yield* world.until(world.seen("guest"), "runs")
        }),
      )
      yield* world.breaks(name, fault)
      yield* world.life(
        Effect.gen(function* () {
          const end = world.engine((engine) => engine.interrupt(guest.name, "guest"))
          yield* soon("the interrupt", end)
          // Only the machine that provides the Room has code for this.
          if (name === inn.name) {
            yield* Effect.sleep("1 second")
            expect(yield* world.seen("room")).toBe("")
            expect(yield* world.parked).toBe(0)
            yield* world.mend(name)
          }
          yield* world.until(world.seen("room"), "is given back")
          yield* Effect.sleep("300 millis")
          expect(yield* world.seen("room")).toBe("is given back")
          expect(yield* world.parked).toBe(0)
        }),
      )
    }),
})
const resolved = (resolve: "redriveParked" | "interruptParked"): Pair => ({
  title: (fault) => `${resolve} works while the setup of the parked machine ${fault}`,
  run: (world, fault) =>
    Effect.gen(function* () {
      world.work.breaks = true
      yield* world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(inn.name, "one"))
          yield* world.engine((engine) => engine.start(guest.name, "guest"))
          yield* world.until(Effect.map(Effect.orDie(world.parked), String), "1")
        }),
      )
      world.work.breaks = false
      yield* world.breaks(guest.name, fault)
      yield* world.life(
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const [incident] = yield* ops.listParked(guest.name)
          const { target, incidentId: expectedIncidentId } = incident!
          const answer = ops[resolve]({ target, expectedIncidentId })
          yield* soon("the answer to the incident", answer)
          if (resolve === "interruptParked") {
            expect(yield* noted(world, "guest")).toBe("Interrupted")
            yield* world.until(world.seen("room"), "is given back")
          } else {
            yield* Effect.sleep("500 millis")
            expect(yield* world.seen("guest")).toBe("runs")
            yield* world.mend(guest.name)
            yield* world.gate
            yield* world.until(noted(world, "guest"), "g")
            expect(yield* world.seen("guest")).toBe("runs,runs")
          }
          expect(yield* world.parked).toBe(0)
        }),
      )
    }),
})
/** A step fails because of a missing handler, and a redrive repeats it. */
const repeated = (by: "timer" | "child"): Pair => ({
  title: (fault) =>
    `a redrive repeats the step of a ${by} once the setup of the machine no longer ${fault === "fails" ? "fails" : "hangs"}`,
  run: (world, fault) =>
    Effect.gen(function* () {
      world.bell.echoes = false
      if (by === "timer") world.bell.after = 0
      else yield* world.gate
      yield* world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(tower.name, "one"))
          yield* world.until(Effect.map(Effect.orDie(world.parked), String), "1")
        }),
      )
      world.bell.echoes = true
      yield* world.breaks("one", fault)
      yield* world.life(
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const [incident] = yield* ops.listParked(tower.name)
          const { target, incidentId: expectedIncidentId } = incident!
          // In the browser the call itself waits or fails, if a child's result comes again.
          const answer = yield* Effect.forkScoped(
            Effect.retry(ops.redriveParked({ target, expectedIncidentId }), {
              while: (error) => error._tag === "InvalidRegistrable",
              schedule: Schedule.spaced("50 millis"),
            }),
          )
          yield* Effect.sleep("500 millis")
          expect(yield* world.parked).toBe(1)
          yield* world.mend("one")
          yield* soon("the redrive", Fiber.join(answer))
          const place = world
            .engine((engine) => engine.snapshot(tower.name, "one"))
            .pipe(
              Effect.map((frame) => (Option.isSome(frame.at(Loud)) ? "loud" : "quiet")),
              Effect.catch((error) => Effect.succeed(error._tag)),
            )
          yield* world.until(place, "loud")
          expect(yield* world.parked).toBe(0)
        }),
      )
    }),
})
/** Nobody knows which events have a handler while the handlers are not made. */
const leaving = (end: "interrupt" | "interruptParked" | "parent", handled: boolean): Pair => ({
  title: (fault) => {
    const by = { interrupt: "an interrupt", interruptParked: "interruptParked", parent: "its parent" }[end]
    return `a machine whose setup ${fault} is ended by ${by}, and its last event ${handled ? "is delivered later" : "has no handler"}`
  },
  run: (world, fault) =>
    Effect.gen(function* () {
      const log = journal()
      const dropped = Effect.sync(
        () => log.about("has no handler").filter(({ level }) => level === "INFO").length,
      )
      const closed = Effect.map(world.seen("booth"), (seen) => String(seen.split("closed").length - 1))
      const root = end === "parent" ? fair : booth
      world.work.breaks = end === "interruptParked"
      yield* world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(root.name, "one"))
          yield* world.until(world.seen("booth"), "runs")
          if (world.work.breaks) yield* world.until(Effect.map(Effect.orDie(world.parked), String), "1")
        }),
      )
      world.mail.handled = handled
      yield* world.breaks(booth.name, fault)
      yield* world.life(
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const [incident] = yield* ops.listParked(booth.name)
          const call = world.engine((engine): Effect.Effect<unknown, Engine.Fault> => {
            if (end === "parent") return engine.send(fair.name, "one", Cancel.make({}))
            if (!incident) return engine.interrupt(booth.name, "one")
            const { target, incidentId: expectedIncidentId } = incident
            return ops.interruptParked({ target, expectedIncidentId })
          })
          yield* soon("the end of the machine", call)
          yield* Effect.sleep("500 millis")
          expect(yield* world.parked).toBe(0)
        }),
      )
      // What decides about the event is saved, so another engine can go on.
      yield* world
        .life(
          Effect.gen(function* () {
            yield* Effect.sleep("300 millis")
            expect(yield* closed).toBe("0")
            yield* world.mend(booth.name)
            yield* world.until(handled ? closed : Effect.map(dropped, String), "1")
            yield* Effect.sleep("300 millis")
            expect(yield* closed).toBe(handled ? "1" : "0")
            expect(yield* dropped).toBe(handled ? 0 : 1)
            expect(yield* world.parked).toBe(0)
          }),
        )
        .pipe(Effect.provide(log.logger))
    }),
})
/** A step that had a handler for its event has promised to deliver it. */
const promised: Pair = {
  title: (fault) => `an interrupt while the setup ${fault} drops no event of an earlier step`,
  run: (world, fault) =>
    Effect.gen(function* () {
      world.mail.stuck = true
      yield* world.life(
        Effect.gen(function* () {
          yield* world.engine((engine) => engine.start(booth.name, "one"))
          yield* world.engine((engine) => engine.send(booth.name, "one", Cancel.make({})))
        }),
      )
      world.mail.handled = false
      yield* world.breaks(booth.name, fault)
      yield* world.life(
        Effect.gen(function* () {
          yield* soon(
            "the interrupt",
            world.engine((engine) => engine.interrupt(booth.name, "one")),
          )
          yield* world.mend(booth.name)
          yield* Effect.sleep(250)
          expect(yield* world.parked).toBe(0)
        }),
      )
      world.mail.handled = true
      world.mail.stuck = false
      yield* world.life(
        world.until(
          Effect.map(world.seen("booth"), (log) =>
            log
              .split(",")
              .filter((call) => call === "sold")
              .join(),
          ),
          "sold",
        ),
      )
    }),
}
/** An expiry is a step too, and it can follow the end of a machine. */
const expired: Case = {
  title: "a key can expire before anybody knows that the last event of its machine has no handler",
  run: (world) =>
    Effect.gen(function* () {
      const log = journal()
      const files = File.of({
        acquire: () => Effect.succeed("text"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed("same"),
        abandon: () => Effect.void,
        settle: () => Effect.void,
      })
      const openVault = vault
        .register({
          activities: { Save: () => Effect.succeed({ key: "text" }) },
          timers: { Ttl: () => 1500 },
        })
        .pipe(Effect.provide(File.toLayer(files)))
      const seq = world
        .engine((engine) => engine.snapshot(vault.name, "one"))
        .pipe(
          Effect.map((frame) => String(frame.seq)),
          Effect.catch((error) => Effect.succeed(error._tag)),
        )
      yield* world
        .life(
          Effect.gen(function* () {
            yield* openVault
            yield* world.engine((engine) => engine.start(vault.name, "one"))
            yield* world.until(seq, "3")
            yield* vault.register(Effect.die(new Error(secret))).pipe(Effect.provide(File.toLayer(files)))
            yield* soon(
              "the interrupt",
              world.engine((engine) => engine.interrupt(vault.name, "one")),
            )
            // A server lets the key expire now. The browser does that once the setup works.
            yield* Effect.sleep("2 seconds")
            yield* openVault
            yield* world.until(
              Effect.sync(() => String(log.about("has no handler").length)),
              "1",
            )
            yield* world.until(seq, "5")
            expect(
              yield* Effect.flatMap(Engine.StatechartOps, (ops) => ops.listParked(vault.name)),
            ).toEqual([])
          }),
        )
        .pipe(Effect.provide(log.logger))
    }),
}
/** Setup that takes the only connection of a pool. */
const freed = (name: string, started: boolean): Case => ({
  title: `an interrupt gives back what the setup holds of a ${name} that ${started ? "runs" : "has not started"}`,
  run: (world) =>
    world.life(
      Effect.gen(function* () {
        const start = (id: string) => world.engine((engine) => engine.start(name, id))
        if (started) yield* start("one")
        const pool = yield* Semaphore.make(1)
        const taken = yield* Deferred.make<void>()
        const hangs = Effect.andThen(Deferred.succeed(taken, undefined), Effect.never)
        world.before.set("one", pool.withPermits(1)(hangs))
        world.before.set("two", pool.withPermits(1)(Effect.void))
        if (started) yield* name === inn.name ? world.openInn : world.openShop
        const call = yield* Effect.forkScoped(Effect.exit(start("one")))
        yield* Deferred.await(taken)
        yield* soon(
          "the interrupt",
          world.engine((engine) => engine.interrupt(name, "one")),
        )
        yield* soon("the call that waited", Fiber.join(call))
        yield* soon("the start of another machine", start("two"))
        expect(world.tries("one")).toBe(started ? 2 : 1)
        expect(yield* world.parked).toBe(0)
      }),
    ),
})
/** A guest gives its room back, and waits for the setup of the inn. */
const shared: Case = {
  title: "work of another machine still gets the handlers that it waits for when their machine ends",
  run: (world) =>
    world.life(
      Effect.gen(function* () {
        yield* world.engine((engine) => engine.start(inn.name, "one"))
        yield* world.engine((engine) => engine.start(guest.name, "guest"))
        yield* world.until(world.seen("guest"), "runs")
        yield* world.breaks("one", "hangs")
        yield* world.openInn
        yield* world.engine((engine) => engine.interrupt(guest.name, "guest"))
        yield* world.hangs("one")
        const tries = world.tries("one")
        yield* soon(
          "the interrupt",
          world.engine((engine) => engine.interrupt(inn.name, "one")),
        )
        yield* world.others
        yield* world.mend("one")
        yield* world.until(world.seen("room"), "is given back")
        expect(world.tries("one")).toBe(tries)
        expect(yield* world.parked).toBe(0)
      }),
    ),
}
/** The machine ends while a value is being published. Only a redrive of that needs
 * its handlers. */
const published = (interruptible: boolean): Case => ({
  title: interruptible
    ? "a machine that ends stops its setup, and a retry of what it still owes starts it again"
    : "a retry goes on although the setup from before the end cannot be interrupted",
  run: (world) =>
    Effect.gen(function* () {
      const [settles, fails, mended] = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ]
      let broken = true
      const delivered = yield* Deferred.make<void>()
      const files = File.of({
        acquire: () => Effect.succeed("text"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed("same"),
        abandon: () => Effect.void,
        settle: () =>
          broken
            ? Deferred.succeed(settles, undefined).pipe(
                Effect.andThen(Deferred.await(fails)),
                Effect.andThen(Effect.die(new Error("a mistake in a Resource"))),
              )
            : Effect.asVoid(Deferred.succeed(delivered, undefined)),
      })
      const handlers = {
        activities: { Save: () => Effect.succeed({ key: "text" }) },
        timers: { Ttl: () => hour },
      }
      const setup = { tries: 0, hangs: 0 }
      const tried = Effect.sync(() => [setup.tries, setup.hangs].join())
      const slow = Effect.suspend(() => {
        setup.tries++
        setup.hangs++
        const waits = Effect.ensuring(
          Deferred.await(mended),
          Effect.sync(() => setup.hangs--),
        )
        return Effect.as(interruptible ? waits : Effect.uninterruptible(waits), handlers)
      })
      yield* world.life(
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const start = world.engine((engine) => engine.start(shelf.name, "one"))
          yield* Effect.addFinalizer(() => Deferred.succeed(mended, undefined))
          yield* shelf.register(handlers).pipe(Effect.provide(File.toLayer(files)))
          yield* start
          yield* soon("the publication", Deferred.await(settles))
          yield* shelf.register(slow).pipe(Effect.provide(File.toLayer(files)))
          yield* Effect.forkScoped(Effect.exit(start))
          yield* world.until(tried, "1,1")
          yield* soon(
            "the interrupt",
            world.engine((engine) => engine.interrupt(shelf.name, "one")),
          )
          yield* world.until(tried, interruptible ? "1,0" : "1,1")
          broken = false
          yield* Deferred.succeed(fails, undefined)
          const incidents = ops.listParked(shelf.name)
          if (interruptible) yield* world.until(tried, "2,1")
          // The browser leaves the work alone while the old setup runs. Its scan needs a
          // moment to see that.
          else yield* Effect.sleep("300 millis")
          yield* Deferred.succeed(mended, undefined)
          yield* soon("the retried publication", Deferred.await(delivered))
          yield* world.until(
            Effect.map(Effect.orDie(incidents), ({ length }) => String(length)),
            "0",
          )
        }),
      )
    }),
})
export const outlives: readonly Case[] = [
  ...outliving.flatMap(both),
  ...[shop.name, inn.name].flatMap((name) => [true, false].map((started) => freed(name, started))),
  shared,
  ...[true, false].map(published),
  ...[inn.name, guest.name].map(returned).flatMap(both),
  ...(["redriveParked", "interruptParked"] as const).map(resolved).flatMap(both),
  ...(["timer", "child"] as const).map(repeated).flatMap(both),
  ...(["interrupt", "interruptParked", "parent"] as const).flatMap((end) =>
    [true, false].flatMap((handled) => both(leaving(end, handled))),
  ),
  ...both(promised),
  expired,
  {
    title: "a newer registration ends the wait for setup that hangs",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks("one", "hangs")
          const { later } = yield* refused(world, "hangs", world.start("one"))
          yield* world.forget("one")
          yield* world.openShop
          expect(yield* Effect.timeout(later, "5 seconds")).toMatchObject({ outcome: "Started" })
          yield* world.add("one", "1")
          expect(yield* world.log("one")).toBe("1")
        }),
      ),
  },
  {
    title: "an interrupt answers the calls that wait while the setup of their machine hangs",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.start("one")
          yield* world.breaks("one", "hangs")
          yield* world.openShop
          const calls = [
            yield* refused(world, "hangs", world.add("one", "1")),
            yield* refused(world, "hangs", world.add("one", "2")),
          ]
          yield* soon("the interrupt", world.interrupt("one"))
          for (const { later } of calls)
            expect(yield* Effect.orDie(Effect.timeout(Effect.flip(later), "5 seconds"))).toMatchObject({
              _tag: "InstanceEnded",
              status: "interrupted",
            })
        }),
      ),
  },
  {
    title: "callers that come together share one try, and get its failure at once",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks("one", "fails")
          const from = performance.now()
          for (let i = 0; i < 5; i++) {
            const all = yield* Effect.forEach(Array(20).fill("one"), (id) => Effect.exit(world.start(id)), {
              concurrency: "unbounded",
            }).pipe(Effect.timeout("5 seconds"))
            expect(all.every(Exit.isFailure)).toBe(true)
          }
          // The pauses between two tries are 250 ms, then twice as long each time.
          let most = 1
          for (let time = 0, wait = 250; time <= performance.now() - from; wait *= 2, most++) time += wait
          const tries = world.tries("one")
          expect(tries).toBeGreaterThan(0)
          expect(tries).toBeLessThanOrEqual(most)
        }),
      ),
  },
]
/** The in-process engine saves nothing that it could try again. */
export const inProcess: readonly Case[] = [
  {
    title: "a child whose setup fails parks its parent, and a redrive gives the same failure again",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks(kid.name, "fails")
          yield* world.start("one")
          yield* world.until(Effect.map(Effect.orDie(world.parked), String), "1")
          const ops = yield* Engine.StatechartOps
          const [incident] = yield* ops.listParked(shop.name)
          const { target, incidentId: expectedIncidentId } = incident!
          expect(target).toEqual({ chartName: shop.name, instanceId: "one" })
          yield* world.mend(kid.name)
          const tries = world.builds.length
          expect(yield* ops.redriveParked({ target, expectedIncidentId })).toMatchObject({
            outcome: "StillParked",
          })
          expect(world.builds).toHaveLength(tries)
        }),
      ),
  },
  {
    title: "a parent goes on while the setup of its child hangs",
    run: (world) =>
      world.life(
        Effect.gen(function* () {
          yield* world.breaks(kid.name, "hangs")
          yield* world.start("one")
          yield* Effect.timeout(world.add("one", "1"), "5 seconds")
          yield* world.mend(kid.name)
          yield* world.gate
          yield* world.until(world.log("one"), "1k")
          expect(yield* world.parked).toBe(0)
        }),
      ),
  },
]
const waiting = (started: boolean): Pair => ({
  title: (fault) =>
    `accepted events wait in order while the setup of their machine ${fault}, which ${started ? "has" : "has not"} started`,
  run: (world, fault) =>
    Effect.gen(function* () {
      if (started) yield* world.life(world.start("one"))
      yield* world.breaks("one", fault)
      yield* world.life(
        Effect.gen(function* () {
          for (const text of ["1", "2", "3"]) {
            yield* soon("sending " + text, world.accept("one", text))
          }
          yield* world.others
          expect(yield* world.log("one")).toBe(started ? "" : "InstanceNotStarted")
          yield* world.mend("one")
          yield* world.until(world.log("one"), "123")
          yield* world.add("one", "4")
          yield* Effect.sleep("300 millis")
          expect(yield* world.log("one")).toBe("1234")
          expect(yield* world.parked).toBe(0)
        }),
      )
    }),
})
const passed: Pair = {
  title: (fault) => `an interrupt passes the accepted events that wait for setup, which ${fault}`,
  run: (world, fault) =>
    Effect.gen(function* () {
      yield* world.life(world.start("one"))
      yield* world.breaks("one", fault)
      yield* world.life(
        Effect.gen(function* () {
          for (const text of ["1", "2"]) yield* soon("sending " + text, world.accept("one", text))
          yield* soon("the interrupt", world.interrupt("one"))
          expect(yield* world.log("one")).toBe("Interrupted")
          yield* world.mend("one")
          yield* world.others
          expect(yield* world.log("one")).toBe("Interrupted")
          expect(yield* world.parked).toBe(0)
        }),
      )
    }),
}
/** For engines that save an accepted event before its machine takes it. */
export const accepted: readonly Case[] = [waiting(true), waiting(false), passed].flatMap(both)
/** Two releases of a chart. The setup of the newer one fails or hangs. */
export const releases = (fault: Fault) =>
  Effect.gen(function* () {
    const mended = yield* Deferred.make<void>()
    let broken = true
    const handlers = (work: Effect.Effect<void>) => ({
      activities: { Work: () => work },
      retries: { Again: () => Effect.succeed({ times: 0 }) },
      timers: { Bell: () => Effect.succeed(hour) },
      emits: { Rang: () => Effect.void },
    })
    const setup = Effect.suspend(() => {
      if (!broken) return Effect.void
      return fault === "fails" ? Effect.die(new Error(secret)) : Deferred.await(mended)
    })
    return {
      old: yield* desk.registration(handlers(Effect.never), version(one)),
      next: yield* desk.registration(Effect.as(setup, handlers(Effect.void)), version(two)),
      start: Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(desk.name, "one")),
      /** The machine does its work once the setup works. */
      goesOn: Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const states = Effect.map(engine.snapshot(desk.name, "one"), (frame) =>
          JSON.stringify(frame.states),
        )
        expect(yield* states).toContain('"log":""')
        broken = false
        yield* Deferred.succeed(mended, undefined)
        yield* states.pipe(
          Effect.repeat({
            until: (seen) => seen.includes('"log":"w"'),
            schedule: Schedule.spaced("20 millis"),
          }),
          Effect.timeout("10 seconds"),
        )
        expect(yield* ops.listParked(desk.name)).toEqual([])
      }),
    }
  })
export const runs = ({ run }: Case, open: Open) => Effect.scoped(Effect.flatMap(makeWorld(open), run))

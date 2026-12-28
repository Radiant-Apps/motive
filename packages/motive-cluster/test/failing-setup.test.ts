import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  flow,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { MixedScheduler, Scheduler } from "effect/Scheduler"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Registry as Shared } from "@radiantops/motive/internal"
import {
  Purge,
  StatechartMigration,
  StatechartStorage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import {
  accepted,
  Add,
  type Case,
  guest,
  inn,
  kid,
  outlives,
  releases,
  runs,
  secret,
  Shop,
  shop,
  starts,
} from "../../motive/test/failing-setup.js"
import { moveDesk } from "../../motive/test/lifetime.js"
import { givesBack, heldUp, providerHeldUp, startsAgain } from "../../motive/test/replaced-setup.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { Registry } from "../src/Runtime.js"

/** Each call makes an engine on the same saved state. */
const engine = (prefix: string, options: Options = {}, stored: Parameters<typeof database>[0] = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), "motive-setup-")), "db.sqlite")
  return () =>
    layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 100, ...options }).pipe(
      Layer.provideMerge(database({ ...stored, prefix }, file)),
      Layer.orDie,
    )
}
for (const [i, one] of [...starts, ...outlives, ...accepted].entries())
  it.live(one.title, () => runs(one, engine("setup_" + i)), 40000)

for (const [i, { title, run }] of [
  startsAgain,
  heldUp,
  providerHeldUp,
  ...[true, false].map(givesBack),
].entries())
  it.live(
    title,
    () => run(true).pipe(Effect.scoped, Effect.provide(engine("setup_replaced_" + i)())),
    20000,
  )

/** The setup runs twice, because the only one that waited for the first run has left.
 * The first run cannot be interrupted, and ends while the second one goes on. */
const seldom: Case = {
  title: "a caller asks seldom while the setup of its machine hangs, although an earlier run of it ends",
  run: (world) =>
    Effect.gen(function* () {
      const make = Deferred.make<void>()
      const [first, second] = [yield* make, yield* make]
      const [end, never, ended] = [yield* make, yield* make, yield* make]
      const runs = [
        [first, end, ended],
        [second, never, never],
      ] as const
      let builds = 0
      yield* world.life(world.engine((engine) => engine.start(inn.name, "one")))
      yield* world.life(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.andThen(Deferred.succeed(end, undefined), Deferred.succeed(never, undefined)),
          )
          world.before.set(
            "one",
            Effect.suspend(() => {
              const [entered, gate, left] = runs[builds++]!
              return Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate)).pipe(
                Effect.ensuring(Deferred.succeed(left, undefined)),
                Effect.uninterruptible,
              )
            }),
          )
          yield* world.engine((engine) => engine.start(guest.name, "guest"))
          yield* Effect.timeout(Deferred.await(first), "10 seconds")
          yield* world.engine((engine) => engine.interrupt(guest.name, "guest"))
          yield* Effect.forkScoped(world.engine((engine) => engine.start(inn.name, "one")))
          yield* Effect.timeout(Deferred.await(second), "10 seconds")
          yield* Deferred.succeed(end, undefined)
          yield* Deferred.await(ended)
          const { db } = storageDriver(Option.getOrThrow(yield* Effect.serviceOption(StatechartStorage)).db)
          const messages = Effect.orDie(
            db.sql`SELECT 1 FROM ${db.sql("setup_seldom_c_messages")} WHERE tag='Apply'`,
          )
          const before = (yield* messages).length
          yield* Effect.sleep("1 second")
          expect((yield* messages).length - before).toBeLessThan(20)
        }),
      )
    }),
}
it.live(seldom.title, () => runs(seldom, engine("setup_seldom")), 40000)

for (const fault of ["fails", "hangs"] as const)
  it.live(
    `a machine can move to a new release whose setup ${fault}`,
    () =>
      Effect.gen(function* () {
        const { old, next, start, goesOn } = yield* releases(fault)
        const open = engine("setup_move_" + fault, { migrationSources: [old] })
        const register = (reg: typeof old) =>
          Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(reg))
        yield* Effect.andThen(register(old), start).pipe(Effect.provide(open(), { local: true }))
        yield* Effect.gen(function* () {
          yield* register(next)
          // The server can take the machine at the same moment.
          const move = StatechartMigration.migrate({ declaration: moveDesk, instanceId: "one" }).pipe(
            Effect.retry({
              while: (error) => error._tag === "MigrationSourceChanged",
              schedule: Schedule.spaced("20 millis"),
            }),
          )
          expect((yield* Effect.timeout(move, "5 seconds"))._tag).toBe("Migrated")
          yield* goesOn
        }).pipe(Effect.provide(open(), { local: true }))
      }),
    30000,
  )

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
const hour = 3_600_000
const handlers = { timers: { Ring: () => Effect.succeed(hour) } }
const registerKid = kid.register({ activities: { Wait: () => Effect.never } })

it.live("what a server saves about setup that fails leaves out the author's error", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* registerKid
    yield* shop.register(Effect.die(new Error(secret)))
    const { _tag } = yield* Effect.flip(engine.start(shop.name, "one"))
    expect(_tag).toBe("InvalidRegistrable")
    const { db } = yield* driverStorage
    const saved = JSON.stringify(yield* db.sql`SELECT payload FROM ${db.sql("setup_secret_c_replies")}`)
    expect(saved).toContain("ActivationFailed")
    expect(saved).not.toContain(secret)
  }).pipe(Effect.provide(engine("setup_secret")())),
)

for (const started of [false, true])
  it.live(
    `an interrupt also ends the events that wait for the setup of a machine that has ${started ? "" : "not "}started`,
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { db, duties } = yield* driverStorage
        const target = { chartName: shop.name, instanceId: "one" }
        yield* registerKid
        if (started) yield* Effect.andThen(shop.register(handlers), engine.start(shop.name, "one"))
        yield* shop.register(Effect.never)
        for (const text of ["1", "2", "3"])
          yield* engine.send(shop.name, "one", Add.make({ text }), { discard: true })
        yield* until(
          duties.list(target),
          (rows) => rows.filter((row) => row.source === "Held").length === 3,
        )
        expect(yield* engine.interrupt(shop.name, "one")).toMatchObject({ _tag: "Interrupted" })
        yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
        expect(yield* Purge.purgeEndedTree(db, target)).toMatchObject({ purgedInstances: started ? 2 : 1 })
      }).pipe(Effect.provide(engine("setup_end_" + started)())),
  )

/** How the setup of a purged machine ends. */
const purges = {
  "can be interrupted": "while the setup of the old one hangs",
  "goes on": "while the setup of the old one hangs and cannot be interrupted",
  "ends before the new start": "after the setup of the old one has ended late",
}
for (const [i, [how, when]] of Object.entries(purges).entries())
  it.live(`a new machine takes the ID of a purged one and has a setup of its own, ${when}`, () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      const target = { chartName: shop.name, instanceId: "one" }
      const [entered, gate, stopped] = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ]
      let [builds, releases] = [0, 0]
      yield* Effect.addFinalizer(() => Deferred.succeed(gate, undefined))
      yield* registerKid
      yield* shop.register(
        Effect.gen(function* () {
          if (++builds > 1) return handlers
          const waits = Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate))
          yield* Effect.acquireRelease(
            waits,
            () =>
              Effect.andThen(
                Effect.sync(() => releases++),
                Deferred.succeed(stopped, undefined),
              ),
            { interruptible: how === "can be interrupted" },
          )
          return handlers
        }),
      )
      const first = yield* Effect.forkScoped(engine.start(shop.name, "one"))
      yield* Deferred.await(entered)
      yield* engine.interrupt(shop.name, "one")
      yield* Fiber.await(first)
      yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
      expect(yield* Purge.purgeEndedTree(db, target)).toMatchObject({ purgedInstances: 1 })
      if (how === "ends before the new start") {
        yield* Deferred.succeed(gate, undefined)
        yield* Deferred.await(stopped)
      }
      const again = yield* Effect.timeout(engine.start(shop.name, "one"), "10 seconds")
      expect(again).toMatchObject({ outcome: "Started" })
      yield* engine.send(shop.name, "one", Add.make({ text: "1" }))
      expect(builds).toBe(2)
      yield* Deferred.succeed(gate, undefined)
      // What the old setup has acquired goes back, and the new machine keeps its own.
      if (how !== "can be interrupted") yield* Deferred.await(stopped)
      yield* engine.send(shop.name, "one", Add.make({ text: "2" }))
      const frame = yield* engine.snapshot(shop.name, "one")
      expect(Option.getOrThrow(frame.at(Shop)).log).toBe("12")
      expect([builds, releases]).toEqual([2, how === "can be interrupted" ? 0 : 1])
    }).pipe(Effect.scoped, Effect.provide(engine("setup_purge_" + i)()), Effect.timeout("20 seconds")),
  )

it.live("a new machine with the ID of a purged one gets nothing that the old setup has made", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    const target = { chartName: shop.name, instanceId: "one" }
    let [builds, closes] = [0, 0]
    // The setups whose handlers the steps of the running machine have used.
    const used = new Set<number>()
    yield* registerKid
    yield* shop.register(
      Effect.gen(function* () {
        const mine = ++builds
        yield* Effect.addFinalizer(() => Effect.sync(() => closes++))
        return { timers: { Ring: () => Effect.sync(() => (used.add(mine), hour)) } }
      }),
    )
    // The server still has the old machine in memory when the next one starts.
    for (const lives of [1, 2, 3]) {
      used.clear()
      expect(yield* engine.start(shop.name, "one")).toMatchObject({ outcome: "Started" })
      // The old handlers close with the step that took the ID.
      yield* until(
        Effect.sync(() => closes),
        (count) => count === lives - 1,
      )
      yield* engine.send(shop.name, "one", Add.make({ text: "1" }))
      expect(builds).toBe(lives)
      expect([...used]).toEqual([lives])
      yield* engine.interrupt(shop.name, "one")
      yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
      expect(yield* Purge.purgeEndedTree(db, target)).toMatchObject({ purgedInstances: 2 })
    }
  }).pipe(Effect.provide(engine("setup_purged")()), Effect.timeout("20 seconds")),
)

const [Bell, Late] = [Timer.relative("Bell"), Timer.relative("Late")]
const Table = Resource.make("Table", { key: Schema.String, resource: Schema.String })
const cafeRules = Rules.of<typeof Cafe>()
class Cafe extends State.Compound<Cafe>()("Cafe") {
  static states = States.make(() => [Day, Night])
  static rules = cafeRules(this, ({ provide }) => [provide(Table)])
}
class Day extends State.Atomic<Day>()("Day") {
  static rules = cafeRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done), on(Add, Night)])
}
class Night extends State.Atomic<Night>()("Night") {
  static rules = cafeRules(this, ({ arm, on }) => [arm(Late), on(Late.Done), on(Add, Day)])
}
const cafe = Statechart.make(Cafe, { accepts: [Add] })
const table = cafe.resource(Table)
const Reserved = Table.slot("Reserved")
const Eat = Activity.make("Eat", { input: Schema.Struct({ table: Table.Input }), success: Schema.Void })
const regularRules = Rules.of<typeof Regular>()
/** Uses a table of the cafe once, and again after each `Add`. */
class Regular extends State.Compound<Regular>()("Regular") {
  static states = States.make(() => [Hungry, Full])
}
class Hungry extends State.Atomic<Hungry>()("Hungry") {
  static rules = regularRules(this, ({ invoke, on }) => [
    invoke(Eat, () => ({ table: Table.acquire("a") })).using(Reserved),
    on(Eat.Done, Full),
    on(Eat.Error),
  ])
}
class Full extends State.Atomic<Full>()("Full") {
  static rules = regularRules(this, ({ on }) => [on(Add, Hungry)])
}
const regular = Statechart.make(Regular, { accepts: [Add] })

/** What the handlers of the cafe do, with the number of the setup that made them. */
const town = (log: string[], cafeId: string, server = "") =>
  Effect.gen(function* () {
    const note = (text: string) => Effect.sync(() => void log.push(text))
    let [setups, clients] = [0, 0]
    const tables = Effect.sync(() => {
      const mine = server + ++clients
      return Table.of({
        acquire: ({ key }) => Effect.as(note("table " + mine), key),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      })
    })
    const setup = Effect.gen(function* () {
      const mine = server + ++setups
      yield* Effect.addFinalizer(() => note("closed " + mine))
      const bell = () => Effect.as(note("bell " + mine), hour)
      return { timers: { Bell: bell, Late: bell } }
    })
    yield* cafe
      .register(setup, { access: [table.authorize({ input: () => true })] })
      .pipe(Effect.provide(Table.toLayer(tables)))
    yield* regular.register(
      { activities: { Eat: () => Effect.void } },
      { slots: { Reserved: table.instance(Statechart.id(cafeId)) } },
    )
  })
const seen = (log: readonly string[], what: string) => log.filter((text) => text.startsWith(what + " "))
/** Ends when a machine owes nothing. */
const settled = (chartName: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    yield* until(
      db.sql`SELECT 1 FROM ${db.table("duties")} WHERE chart_name=${chartName}`,
      (rows) => !rows.length,
    )
  })
const comes = (log: readonly string[], text: string) =>
  until(
    Effect.sync(() => log.includes(text)),
    Boolean,
  )

for (const [i, how] of ["is still in memory", "has left memory"].entries())
  it.live(
    `a new machine gets no handlers of a purged one, which ${how}, from another that keeps them`,
    () => {
      const log: string[] = []
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { db } = yield* driverStorage
        const loaded = (yield* Sharding.Sharding).activeEntityCount
        yield* town(log, "one")
        yield* engine.start(cafe.name, "one")
        yield* engine.start(regular.name, "guest")
        yield* comes(log, "table 1")
        yield* settled(regular.name)
        yield* engine.interrupt(cafe.name, "one")
        yield* settled(cafe.name)
        yield* Purge.purgeEndedTree(db, { chartName: cafe.name, instanceId: "one" })
        // The regular keeps the handlers of the cafe in either case.
        yield* until(loaded, (count) => count === (i ? 1 : 2))
        expect(log).toEqual(["bell 1", "table 1"])
        yield* engine.start(cafe.name, "one")
        yield* comes(log, "closed 1")
        yield* engine.send(regular.name, "guest", Add.make({ text: "" }))
        // Both machines use what the second setup has made.
        yield* comes(log, "table 2")
        expect(seen(log, "bell")).toEqual(["bell 1", "bell 2"])
        expect(seen(log, "closed")).toEqual(["closed 1"])
      }).pipe(
        Effect.provide(
          engine("setup_kept_" + i, {
            shardingConfig: { entityMaxIdleTime: i ? "250 millis" : "2 minutes" },
          })(),
        ),
        Effect.timeout("25 seconds"),
      )
    },
    30000,
  )

for (const [i, setup] of [handlers, Effect.as(Effect.yieldNow, handlers)].entries())
  it.live(
    `an event that nobody waits for starts a new machine after a purge, without a scan, when its setup ${i ? "waits for a moment" : "needs no time"}`,
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { db } = yield* driverStorage
        yield* registerKid
        yield* shop.register(setup)
        yield* engine.start(shop.name, "one")
        yield* engine.interrupt(shop.name, "one")
        yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
        // The registration has asked for a scan, which could find the event.
        yield* (yield* RecoveryReadiness).awaitReady
        // The server still has the old machine in memory.
        yield* Purge.purgeEndedTree(db, { chartName: shop.name, instanceId: "one" })
        yield* engine.send(shop.name, "one", Add.make({ text: "1" }), { discard: true })
        const log = Effect.map(Effect.option(engine.snapshot(shop.name, "one")), (frame) =>
          Option.map(
            Option.flatMap(frame, (frame) => frame.at(Shop)),
            ({ log }) => log,
          ),
        )
        expect(yield* until(log, (text) => Option.contains(text, "1"))).toEqual(Option.some("1"))
      }).pipe(
        Effect.provide(engine("setup_anew_" + i, { recoveryIntervalMillis: 60_000 })()),
        Effect.timeout("20 seconds"),
      ),
  )

it.live("a machine that has ended keeps no setup when a call loads it again", () =>
  Effect.gen(function* () {
    const open = engine("setup_ended")
    const life = <A, E>(body: Effect.Effect<A, E, Engine.StatechartEngine | Scope.Scope>) =>
      Effect.scoped(body).pipe(Effect.provide(open(), { local: true }))
    yield* life(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* Effect.andThen(registerKid, shop.register(handlers))
        yield* engine.start(shop.name, "one")
        yield* engine.interrupt(shop.name, "one")
      }),
    )
    yield* life(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const stopped = yield* Deferred.make<void>()
        yield* registerKid
        yield* shop.register(Effect.onInterrupt(Effect.never, () => Deferred.succeed(stopped, undefined)))
        const { _tag } = yield* Effect.flip(engine.send(shop.name, "one", Add.make({ text: "1" })))
        expect(_tag).toBe("InstanceEnded")
        yield* Effect.timeout(Deferred.await(stopped), "10 seconds")
      }),
    )
  }),
)

it.live("the server looks only at the first of the events that wait for setup", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { duties } = yield* driverStorage
    const send = (text: string) => engine.send(shop.name, "one", Add.make({ text }), { discard: true })
    yield* registerKid
    yield* shop.register(Effect.never)
    for (const text of ["1", "2", "3"]) yield* send(text)
    yield* until(duties.list({ chartName: shop.name, instanceId: "one" }), (rows) => rows.length === 3)
    const claim = vi.spyOn(duties, "claim")
    yield* send("4")
    const seen = Effect.sync(() => claim.mock.calls.map(([, , , held]) => held?.length))
    expect(new Set(yield* until(seen, (calls) => calls.length > 0))).toEqual(new Set([1]))
  }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())), Effect.provide(engine("setup_line")())),
)

/** A caller tries again while the setup fails. */
const patient = <A, R>(send: Effect.Effect<A, Engine.SendError, R>) =>
  Effect.retry(send, {
    while: (error) => error._tag === "InvalidRegistrable",
    schedule: Schedule.spaced("50 millis"),
    times: 200,
  })

/** Lets the fiber of a setup pause once after the registry has noted its result, and
 * before Effect's cache has it. */
class Pauses extends MixedScheduler {
  made = () => false
  setup: Fiber.Fiber<unknown, unknown> | undefined
  paused = false
  override shouldYield(fiber: Fiber.Fiber<unknown, unknown>) {
    if (fiber !== this.setup || this.paused || !this.made()) return super.shouldYield(fiber)
    this.paused = true
    return true
  }
}

/** The only one that waits for a setup leaves right as the setup ends. For that, a newer
 * registration comes between the choice of the one before it and the choice of its handlers. */
it.live("a setup whose result nobody has taken does not run again inside a turn", () => {
  const who = { chartName: shop.name, instanceId: "one" }
  const scheduler = new Pauses()
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const send = engine.send(shop.name, "one", Add.make({ text: "1" }), { messageId: "first" })
    yield* Effect.andThen(registerKid, shop.register(handlers))
    yield* engine.start(shop.name, "one")
    yield* send
    let builds = 0
    const newest = yield* shop.registration(
      Effect.withFiber((fiber) => {
        if (++builds > 1) return Effect.never
        scheduler.setup = fiber
        return Effect.succeed(handlers)
      }),
    )
    yield* shop.register(Effect.never)
    const fork = Effect.runForkWith(yield* Effect.context())
    const chooses: { cell: (one: typeof who) => unknown } = Object(Shared.prototype)
    const { cell } = chooses
    vi.spyOn(chooses, "cell").mockImplementationOnce(function (this: Shared, one) {
      scheduler.made = () => this.ready(who)
      fork(engine.register(newest))
      return cell.call(this, one)
    })
    // The repeats need no handlers.
    expect(yield* patient(send)).toMatchObject({ key: "first" })
    yield* until(
      Effect.sync(() => scheduler.paused),
      (done) => done,
    )
    expect(yield* Effect.timeout(send, "5 seconds")).toMatchObject({ key: "first" })
    yield* shop.register(handlers)
    yield* patient(engine.send(shop.name, "one", Add.make({ text: "2" })))
    const frame = yield* engine.snapshot(shop.name, "one")
    expect(Option.getOrThrow(frame.at(Shop)).log).toBe("12")
  }).pipe(
    Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
    Effect.provide(engine("setup_lost", {}, { receiptTtlMs: hour })()),
    Effect.provideService(Scheduler, scheduler),
  )
})

it.live("a turn that takes new handlers does not wait for a child of their setup to stop", () => {
  const who = { chartName: shop.name, instanceId: "one" }
  const scheduler = new Pauses()
  const [closing, finish] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const send = (text: string) =>
      Effect.timeout(engine.send(shop.name, "one", Add.make({ text }), { messageId: text }), "5 seconds")
    yield* Effect.andThen(registerKid, shop.register(handlers))
    yield* engine.start(shop.name, "one")
    yield* send("1")
    const close = Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(finish))
    yield* shop.register(
      Effect.gen(function* () {
        scheduler.setup = Fiber.getCurrent()
        yield* Effect.forkChild(Effect.ensuring(Effect.never, close), { startImmediately: true })
        return handlers
      }),
    )
    const make: Shared["make"] = Reflect.get(Shared.prototype, "make")
    vi.spyOn(Shared.prototype, "make").mockImplementationOnce(function (this: Shared, ...args) {
      scheduler.made = () => this.ready(who)
      return make.apply(this, args)
    })
    // The turn that this starts makes the handlers and takes them.
    yield* (yield* Mailbox).wake(who)
    yield* Effect.timeout(Deferred.await(closing), "5 seconds")
    expect(scheduler.paused).toBe(true)
    expect(yield* send("1")).toMatchObject({ key: "1" })
    yield* send("2")
    const frame = yield* engine.snapshot(shop.name, "one")
    expect(Option.getOrThrow(frame.at(Shop)).log).toBe("12")
  }).pipe(
    Effect.ensuring(Deferred.succeed(finish, undefined)),
    Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
    Effect.provide(engine("setup_child", { recoveryIntervalMillis: 60_000 })()),
    Effect.provideService(Scheduler, scheduler),
  )
})

const waits = [
  { why: "the setup of its machine fails", setup: Effect.die(new Error(secret)), restarts: true },
  { why: "the setup of its machine hangs", setup: Effect.never, restarts: true },
  { why: "the setup of a newer registration hangs", setup: Effect.never, restarts: false },
]
/** What a second event with the key of the first one can be. */
const seconds = {
  repeat: "a repeated event is not applied again if its receipt goes",
  call: "a caller that repeats an event gets its receipt, and it is not applied again if that goes",
  conflict: "another event with a used key cannot run even if the receipt is removed",
  expired: "an expired event cannot run even if the receipt is removed",
}
for (const [i, { why, setup, restarts }] of waits.entries())
  for (const [kind, title] of Object.entries(seconds))
    it.live(
      `${title} while ${why}`,
      () => {
        const prefix = `setup_${kind}_${i}`
        const open = engine(prefix, {}, { receiptTtlMs: hour })
        const once = Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* Effect.andThen(registerKid, shop.register(handlers))
          yield* engine.start(shop.name, "one")
          yield* engine.send(shop.name, "one", Add.make({ text: "1" }), { messageId: "first" })
        })
        const again = Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const { db, duties } = yield* driverStorage
          const table = db.table("receipts")
          if (kind === "expired") yield* db.sql`UPDATE ${table} SET expires_at=1`
          const receipts = db.sql`SELECT * FROM ${table}`
          const before = yield* receipts
          expect(before).toHaveLength(1)
          yield* Effect.andThen(registerKid, shop.register(setup))
          const messages = db.sql(prefix + "_c_messages")
          const sends = db.sql<{ processed: unknown }>`SELECT processed FROM ${messages}
            WHERE tag='Apply' AND CAST(payload AS TEXT) LIKE '%kind%Send%'`
          const stored = (yield* sends).length
          const second = Add.make({ text: kind === "conflict" ? "x" : "1" })
          const send = engine.send(shop.name, "one", second, { messageId: "first" })
          const caller = kind === "call" ? yield* Effect.forkScoped(patient(send)) : undefined
          if (!caller) yield* engine.send(shop.name, "one", second, { messageId: "first", discard: true })
          // The event has reached its machine.
          yield* until(sends, (rows) => rows.length > stored && rows.every((row) => row.processed))
          const held = yield* duties.list({ chartName: shop.name, instanceId: "one" })
          expect(held.filter((job) => job.kind === "Send")).toHaveLength(0)
          expect(yield* receipts).toEqual(before)
          // Two hours pass, and somebody removes the receipts that have expired.
          const beforeMs = Date.now() + 2 * hour
          expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs })).toBe(1)
          yield* shop.register(handlers)
          const answer = caller && (yield* Effect.timeout(Fiber.join(caller), "10 seconds"))
          yield* patient(engine.send(shop.name, "one", Add.make({ text: "2" }), { messageId: "second" }))
          const frame = yield* engine.snapshot(shop.name, "one")
          expect(Option.getOrThrow(frame.at(Shop)).log).toBe("12")
          if (caller) expect(answer).toMatchObject({ key: "first" })
        })
        const life = <A, E>(
          body: Effect.Effect<A, E, Engine.StatechartEngine | StatechartStorage | Scope.Scope>,
        ) => Effect.scoped(body).pipe(Effect.provide(open(), { local: true }))
        return restarts ? Effect.andThen(life(once), life(again)) : life(Effect.andThen(once, again))
      },
      30000,
    )

it.live("a try that fails before its caller has an answer still ends the wait of the caller", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const fails = yield* Deferred.make<void>()
    yield* registerKid
    yield* shop.register(Effect.andThen(Deferred.await(fails), Effect.die(new Error(secret))))
    // The setup fails once the machine has decided that the caller has to wait.
    const refusal = vi.spyOn(Registry.prototype, "refusal")
    refusal.mockImplementationOnce(() => {
      Deferred.doneUnsafe(fails, Effect.void)
      return undefined
    })
    const waits: string[] = []
    vi.spyOn(Registry.prototype, "tried").mockImplementation(function (this: Registry, who) {
      const signal = Shared.prototype.tried.call(this, who)
      return Effect.suspend(() => {
        const failed = this.rests(who) > 0
        return Effect.onExit(signal, (exit) =>
          Effect.sync(() => void waits.push(failed ? exit._tag : "too early")),
        )
      })
    })
    const { _tag } = yield* Effect.flip(engine.start(shop.name, "one"))
    expect(_tag).toBe("InvalidRegistrable")
    expect(waits).toEqual(["Success"])
  }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())), Effect.provide(engine("setup_wake")())),
)

/** Two servers on one database, and the IDs of a machine on each of them. */
const servers = (prefix: string, port: number) =>
  Effect.gen(function* () {
    const server = (port: number) =>
      Effect.gen(function* () {
        const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
        const context = yield* layerSingle({
          clusterPrefix: prefix + "_c",
          runnerStorage: "sql",
          recoveryIntervalMillis: 200,
          shardingConfig: {
            runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
            refreshAssignmentsInterval: "100 millis",
            entityTerminationTimeout: Duration.seconds(30),
          },
        }).pipe(Layer.provideMerge(database({ prefix })), Layer.buildWithScope(scope))
        const sharding = Context.get(context, Sharding.Sharding)
        return {
          engine: Context.get(context, Engine.StatechartEngine),
          run: flow(Scope.provide(scope), Effect.provideContext(context)),
          owns: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
          stop: Scope.close(scope, Exit.void),
        }
      })
    const [first, second] = [yield* server(port), yield* server(port + 1)]
    const ids = Array.from({ length: 25 }, (_, i) => "row-" + i)
    const [id, other] = yield* until(
      Effect.sync(() => [
        ids.find((id) => first.owns(id) && !second.owns(id)),
        ids.find((id) => second.owns(id) && !first.owns(id)),
      ]),
      (found) => found.every((id) => id !== undefined),
    )
    return { first, second, id: id ?? "none", other: other ?? "none" }
  })
/** The same, with a shop whose setup on the first server is this one. */
const shops = (prefix: string, port: number, setup: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const both = yield* servers(prefix, port)
    for (const [server, ready] of [
      [both.first, setup],
      [both.second, Effect.void],
    ] as const)
      yield* server.run(Effect.andThen(registerKid, shop.register(Effect.as(ready, handlers))))
    return both
  })

it.runIf(postgres)(
  "a machine whose setup hangs goes on when it moves to another server",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const building = yield* Deferred.make<void>()
        const hangs = Effect.andThen(Deferred.succeed(building, undefined), Effect.never)
        const { first, second, id } = yield* shops("setup_two", 35491, hangs)
        const started = yield* Effect.forkScoped(second.engine.start(shop.name, id))
        yield* Deferred.await(building)
        // The server does not wait for the setup until it closes.
        yield* Effect.timeout(first.stop, "10 seconds")
        expect(yield* Effect.timeout(Fiber.join(started), "15 seconds")).toMatchObject({
          outcome: "Started",
        })
        yield* second.engine.send(shop.name, id, Add.make({ text: "1" }))
      }).pipe(Effect.scoped),
    ),
  60000,
)

it.runIf(postgres)(
  "a call from another server fails when the setup of the machine fails",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        let broken = true
        const setup = Effect.suspend(() => (broken ? Effect.die(new Error(secret)) : Effect.void))
        const { second, id } = yield* shops("setup_far", 35493, setup)
        const start = second.engine.start(shop.name, id)
        const error = yield* Effect.timeout(Effect.flip(start), "10 seconds")
        expect(error).toMatchObject({ _tag: "InvalidRegistrable", reason: "ActivationFailed" })
        expect(JSON.stringify(error) + String(error)).not.toContain(secret)
        broken = false
        const later = Effect.retry(start, { schedule: Schedule.spaced("100 millis"), times: 50 })
        expect(yield* later).toMatchObject({ outcome: "Started" })
      }).pipe(Effect.scoped),
    ),
  60000,
)

for (const [i, uses] of [true, false].entries())
  it.runIf(postgres)(
    `a new machine gets no handlers that another server made for a purged one, when ${uses ? "a machine there uses its Resource and then it moves" : "it moves"} there`,
    () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const log: string[] = []
          const { first, second, id, other } = yield* servers("setup_there_" + i, 35496 + 2 * i)
          yield* first.run(town(log, other, "A"))
          yield* second.run(town(log, other, "B"))
          yield* second.engine.start(cafe.name, other)
          yield* first.engine.start(regular.name, id)
          yield* comes(log, "table A1")
          yield* first.run(settled(regular.name))
          yield* second.engine.interrupt(cafe.name, other)
          yield* second.run(
            Effect.gen(function* () {
              yield* settled(cafe.name)
              const { db } = yield* driverStorage
              yield* Purge.purgeEndedTree(db, { chartName: cafe.name, instanceId: other })
            }),
          )
          yield* second.engine.start(cafe.name, other)
          yield* comes(log, "bell B2")
          expect(seen(log, "closed")).toEqual(["closed B1"])
          if (uses) {
            yield* first.engine.send(regular.name, id, Add.make({ text: "" }))
            yield* comes(log, "table A2")
            yield* comes(log, "closed A1")
            yield* first.run(settled(regular.name))
          }
          yield* second.stop
          yield* Effect.timeout(first.engine.send(cafe.name, other, Add.make({ text: "" })), "20 seconds")
          yield* comes(log, "closed A1")
          expect(seen(log, "bell")).toEqual(["bell B1", "bell B2", "bell A2"])
          expect(seen(log, "table")).toEqual(uses ? ["table A1", "table A2"] : ["table A1"])
          expect(log).not.toContain("closed A2")
        }).pipe(Effect.scoped),
      ),
    60000,
  )

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const Note = Resource.make("Note", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
class Board extends State.Atomic<Board>()("Board") {
  static rules = Rules.of<typeof Board>()(this, ({ provide }) => [provide(Note)])
}
const board = Statechart.make(Board)
const note = board.resource(Note)
const Pinned = Note.slot("Pinned")
const Write = Activity.make("Write", { success: Schema.Struct({ note: Note.Output }) })
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Write).using(Pinned),
    on(Write.Done),
    on(Write.Error),
  ])
}
const writer = Statechart.make(Writer)

it.runIf(postgres)(
  "a result waits for the newest handlers of a machine on another server",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const deadlines: string[] = []
        const { first, second, id, other } = yield* servers("setup_newer", 35500)
        const boards = (name: string) => {
          const Ttl = () => Effect.sync(() => (deadlines.push(name), 60_000))
          return board
            .register(Effect.as(Effect.yieldNow, { timers: { Ttl } }), {
              access: [note.authorize({ output: () => true })],
            })
            .pipe(
              Effect.provide(
                Note.toLayer(
                  Note.of({
                    prepare: () => Effect.succeed("a"),
                    abandon: () => Effect.void,
                    settle: () => Effect.void,
                  }),
                ),
              ),
            )
        }
        const [writes, written] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const work = Effect.andThen(Deferred.succeed(writes, undefined), Deferred.await(written))
        for (const server of [first, second]) {
          yield* server.run(boards("old"))
          yield* server.run(
            writer.register(
              { activities: { Write: () => Effect.as(work, { note: "a" }) } },
              { slots: { Pinned: note.instance(Statechart.id(other)) } },
            ),
          )
        }
        yield* second.engine.start(board.name, other)
        yield* first.engine.start(writer.name, id)
        yield* Effect.timeout(Deferred.await(writes), "10 seconds")
        yield* first.run(boards("new"))
        yield* Deferred.succeed(written, undefined)
        // The step is saved with this deadline.
        const saved = Effect.gen(function* () {
          const { db } = yield* driverStorage
          return yield* db.sql`SELECT 1 FROM ${db.table("duties")} WHERE kind='Expiry'`
        })
        yield* first.run(until(saved, (rows) => rows.length === 1))
        expect(new Set(deadlines)).toEqual(new Set(["new"]))
      }).pipe(Effect.scoped),
    ),
  60000,
)

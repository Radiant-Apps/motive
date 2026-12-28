import { DatabaseSync, type StatementSync } from "node:sqlite"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Hash,
  Layer,
  Logger,
  Option,
  PrimaryKey,
  References,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import { RunnerAddress, Sharding } from "effect/cluster"
import { Activity, Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  StatechartInspect,
  StatechartMigration as SM,
  StatechartStorage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { deliver } from "./other-release.js"

const Visit = Schema.TaggedStruct("Visit", { n: Schema.Int })
const Refuel = Schema.TaggedStruct("Refuel", { n: Schema.Int })
/** Its key is part of its data. */
class Retire extends Schema.TaggedClass<Retire, { readonly brand: unique symbol }>()("Retire", {
  reason: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.reason
  }
}
const Bell = Timer.relative("Bell")
const log = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))
/** Both releases know this event, but the earlier one not all of its data. */
const paint = <const C extends readonly string[]>(...colors: C) =>
  Schema.TaggedStruct("Paint", { color: Schema.Literals(colors) })
const [OldPaint, NewPaint] = [paint("red"), paint("red", "green")]
/** The earlier release throws instead of refusing the data. */
const Weigh = (limit: number) =>
  Schema.TaggedStruct("Weigh", {
    n: Schema.Int.pipe(
      Schema.decodeTo(Schema.Int, {
        decode: SchemaGetter.transform((n: number) => {
          if (n > limit)
            throw Object.defineProperty(new Error("too heavy"), Hash.symbol, {
              value: () => {
                throw new Error("the runner compared the error")
              },
            })
          return n
        }),
        encode: SchemaGetter.transform((n: number) => n),
      }),
    ),
  })
const [OldWeigh, NewWeigh] = [Weigh(10), Weigh(100)]

const oldRules = Rules.of<typeof OldVan>()
class OldVan extends State.Compound<OldVan>()("Van", { log }) {
  static states = States.make(() => [OldRoad, OldYard])
  static rules = oldRules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done).update(OldVan, ({ state }) => ({ log: [...state.log, "bell"] })),
    on(Visit).update(OldVan, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
    on(OldPaint).update(OldVan, ({ state, event }) => ({ log: [...state.log, event.color] })),
    on(OldWeigh).update(OldVan, ({ state, event }) => ({ log: [...state.log, "w" + event.n] })),
  ])
}
class OldRoad extends State.Atomic<OldRoad>()("Road") {
  static rules = oldRules(this, ({ on }) => [on(Retire, OldYard)])
}
class OldYard extends State.Done<OldYard>()("Yard") {}
const oldVan = Statechart.make(OldVan, { accepts: [Visit, OldPaint, OldWeigh, Retire] })

/** The earlier release again, with a rule that takes the new event and does nothing. */
const backRules = Rules.of<typeof BackVan>()
class BackVan extends State.Compound<BackVan>()("Van", { log }) {
  static states = States.make(() => [BackRoad])
  static rules = backRules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done).update(BackVan, ({ state }) => ({ log: [...state.log, "bell"] })),
    on(Visit).update(BackVan, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
    on(Refuel),
  ])
}
class BackRoad extends State.Atomic<BackRoad>()("Road") {}
const backVan = Statechart.make(BackVan, { accepts: [Visit, Refuel] })

const newRules = Rules.of<typeof NewVan>()
const release = Schema.Literal("two").pipe(Schema.withConstructorDefault(Effect.succeed("two" as const)))
class NewVan extends State.Compound<NewVan>()("Van", { log, release }) {
  static states = States.make(() => [NewRoad, NewYard])
  static rules = newRules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done).update(NewVan, ({ state }) => ({ log: [...state.log, "bell"] })),
    on(Visit).update(NewVan, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
    on(NewPaint).update(NewVan, ({ state, event }) => ({ log: [...state.log, event.color] })),
    on(NewWeigh).update(NewVan, ({ state, event }) => ({ log: [...state.log, "w" + event.n] })),
    on(Refuel).update(NewVan, ({ state, event }) => ({ log: [...state.log, "r" + event.n] })),
  ])
}
class NewRoad extends State.Atomic<NewRoad>()("Road") {
  static rules = newRules(this, ({ on }) => [on(Retire, NewYard)])
}
class NewYard extends State.Done<NewYard>()("Yard") {}
const newVan = Statechart.make(NewVan, { accepts: [Visit, NewPaint, NewWeigh, Retire, Refuel] })

const upgrade = Migration.make({
  from: oldVan,
  to: newVan,
  migrationId: "van-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newVan.restore({
      _tag: "Running",
      configuration: [new NewVan({ log: Option.getOrThrow(s.snapshot.at(OldVan)).log }), new NewRoad()],
      dispositions: [Migration.retain(Option.getOrThrow(s.timer(Bell)), Bell)],
    }),
})
const goBack = Migration.make({
  from: oldVan,
  to: backVan,
  migrationId: "van-back",
  rejection: Schema.Never,
  migrate: (s) =>
    backVan.restore({
      _tag: "Running",
      configuration: [new BackVan({ log: Option.getOrThrow(s.snapshot.at(OldVan)).log }), new BackRoad()],
      dispositions: [Migration.retain(Option.getOrThrow(s.timer(Bell)), Bell)],
    }),
})
const three = { release: "3", build: "app-3" }
/** The releases. The bell of the old one rings after so many milliseconds, also
 * once a migration has kept it. A machine that a later one starts has an hour. */
const releases = (bell: number) => {
  const later = { timers: { Bell: () => Effect.succeed(3_600_000) } }
  return Effect.all({
    old: oldVan.registration({ timers: { Bell: () => Effect.succeed(bell) } }, version(one)),
    current: newVan.registration(later, version(two, one)),
    back: backVan.registration(later, version(three, one)),
  })
}

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("20 seconds"),
  )
interface Entry {
  readonly level: string
  readonly text: string
  readonly about: Readonly<Record<string, unknown>>
}
const journal = (entries: Entry[]) =>
  Logger.layer([
    Logger.make(({ cause, fiber, logLevel, message }) => {
      if (logLevel === "Warn" || logLevel === "Error")
        entries.push({
          level: logLevel,
          text: message + " " + Cause.pretty(cause),
          about: fiber.getRef(References.CurrentLogAnnotations),
        })
    }),
  ])
const waits = (instanceId: string, event: string): Entry => ({
  level: "Warn",
  text: expect.stringContaining("Cannot read an accepted event"),
  about: { chartName: "Van", instanceId, event },
})
const told = (entries: readonly Entry[]) =>
  entries.filter(({ text }) => /Cannot read|Dropped|pending work/.test(text))

/** What a test does with one server. */
const tools = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const mailbox = yield* Mailbox
  const store = yield* driverStorage
  const { db } = store
  const inspect = yield* StatechartInspect
  const ops = yield* Engine.StatechartOps
  const services = yield* Effect.context<StatechartStorage | SM.MigrationParticipant | Sharding.Sharding>()
  const who = (instanceId: string) => ({ chartName: "Van", instanceId })
  return {
    engine,
    ops,
    mailbox,
    post: (id: string, raw: object, key?: string) =>
      Effect.provideContext(deliver(who(id), raw, key ? { key } : {}), services),
    /** What the events in line are stored as. */
    saved: (id: string) =>
      Effect.map(store.duties.list(who(id)), (rows) =>
        rows.filter((row) => row.source === "Held").map((row) => row.payload_json),
      ),
    line: (instanceId: string, chartName = "Van") =>
      Effect.map(inspect.outboxPending({ chartName, instanceId }), (rows) =>
        rows.filter((row) => row.source === "Held").map((row) => row.kind),
      ),
    seq: (id: string) => Effect.map(store.head(who(id)), (row) => row?.seq ?? 0),
    ask: (id: string, n: number) => engine.send("Van", id, Visit.make({ n })),
    log: (id: string) =>
      Effect.map(engine.snapshot("Van", id), ({ states }) => (states[0] as { log: readonly string[] }).log),
    /** Its server can still be starting, which moves the machine as well. */
    move: <A, E extends { readonly _tag: string }>(
      migration: Effect.Effect<A, E, StatechartStorage | SM.MigrationParticipant>,
    ) =>
      migration.pipe(
        Effect.retry({
          while: (error) => error._tag === "MigrationSourceChanged",
          schedule: Schedule.spaced("50 millis"),
          times: 20,
        }),
        Effect.provideContext(services),
      ),
    idle: until(
      db.sql`SELECT 1 FROM ${db.sql(db.clusterPrefix + "_messages")} WHERE processed=false AND tag='Apply'`,
      (rows) => !rows.length,
    ),
  }
})
type Tools = Effect.Success<typeof tools>
/** One server after another on the same database. */
const servers =
  (prefix: string, sources: readonly Registration[], entries: Entry[], options: Options = {}) =>
  <A, E>(chart: Registration, body: (tools: Tools) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).register(chart)
      return yield* Effect.flatMap(tools, body)
    }).pipe(
      Effect.provide(
        layerSingle({
          clusterPrefix: prefix + "_c",
          migrationSources: sources,
          recoveryIntervalMillis: 20,
          ...options,
        }).pipe(Layer.provideMerge(journal(entries))),
        { local: true },
      ),
    )
const incompatible = {
  _tag: "CheckpointIncompatible",
  artifact: "Event",
  phase: "BeforeCommit",
  evidence: [],
}

it.live("an event that a server cannot read waits in its place for a release that can", () => {
  const prefix = "unknown_wait"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old, current } = yield* releases(3000)
    // On a slow database, a scan each 20 ms stores wake-ups faster than a machine
    // reads them, and everything else waits behind them.
    const run = servers(prefix, [old], entries, { recoveryIntervalMillis: 250 })
    yield* run(old, ({ ask, engine, idle, line, log, post, seq }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "started")
        yield* ask("started", 1)
        for (const id of ["started", "new"]) {
          yield* post(id, Refuel.make({ n: 2 }))
          yield* post(id, Visit.make({ n: 3 }))
        }
        // The timer fires meanwhile, and goes behind them.
        yield* until(line("started"), (kinds) => kinds.length === 3)
        yield* idle
        expect(yield* line("started")).toEqual(["Send", "Send", "Timer"])
        expect(yield* log("started")).toEqual(["v1"])
        // Nothing has started the other machine.
        expect(yield* line("new")).toEqual(["Send", "Send"])
        expect(yield* seq("new")).toBe(0)
        // A caller that waits for its answer gets one.
        for (const id of ["started", "new"])
          expect(yield* Effect.flip(ask(id, 4))).toMatchObject({ ...incompatible, instanceId: id })
        yield* until(
          Effect.sync(() => told(entries)),
          (list) => list.length === 2,
        )
        yield* Effect.sleep("600 millis")
        expect(told(entries)).toHaveLength(2)
        expect(told(entries)).toEqual(
          expect.arrayContaining([waits("started", "Refuel"), waits("new", "Refuel")]),
        )
      }),
    )
    entries.length = 0
    yield* run(current, ({ ask, line, log, move }) =>
      Effect.gen(function* () {
        yield* until(line("new"), (kinds) => !kinds.length)
        yield* ask("new", 5)
        expect(yield* log("new")).toEqual(["r2", "v3", "v5"])
        yield* move(SM.migrate({ declaration: upgrade, instanceId: "started" }))
        yield* ask("started", 5)
        expect(yield* log("started")).toEqual(["v1", "r2", "v3", "bell", "v5"])
        expect(told(entries).filter(({ text }) => !text.includes("pending work"))).toEqual([])
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("data that a server cannot read waits as well", () => {
  const prefix = "unknown_data"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old, current } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    const events = {
      changed: NewPaint.make({ color: "green" }),
      throws: { _tag: "Weigh", n: 50 },
    }
    const ids = ["changed", "throws"] as const
    /** The log has what a schema threw, but not why it refused data. */
    const logged = () => {
      // A caller that reaches this event must not report the codec again.
      expect(entries.filter(({ level }) => level === "Error")).toEqual([])
      const all = told(entries)
      expect(all).toHaveLength(2)
      expect(all).toEqual(expect.arrayContaining([waits("changed", "Paint"), waits("throws", "Weigh")]))
      const [refused, thrown] = ids.map((id) => all.find(({ about }) => about.instanceId === id)!.text)
      expect(refused!.trim()).toBe(
        "Cannot read an accepted event. It stays saved and waits for a release that can.",
      )
      expect(thrown).toMatch(/release that can\. Error: too heavy\n\s+at /)
    }
    yield* run(old, ({ engine, idle, line, log, post }) =>
      Effect.gen(function* () {
        for (const id of ids) {
          yield* engine.start("Van", id)
          yield* post(id, events[id])
        }
        yield* idle
        for (const id of ids) {
          expect(yield* line(id)).toEqual(["Send"])
          expect(yield* log(id)).toEqual([])
        }
        logged()
      }),
    )
    entries.length = 0
    // Another server finds the events in line, and says it once as well.
    yield* run(old, ({ ask, idle }) =>
      Effect.gen(function* () {
        yield* until(
          Effect.sync(() => told(entries)),
          (list) => list.length === 2,
        )
        for (const id of ids)
          expect(yield* Effect.flip(ask(id, 0))).toMatchObject({ ...incompatible, instanceId: id })
        yield* idle
        yield* Effect.sleep("300 millis")
        logged()
      }),
    )
    yield* run(current, ({ ask, log, move }) =>
      Effect.gen(function* () {
        for (const id of ids) {
          yield* move(SM.migrate({ declaration: upgrade, instanceId: id }))
          yield* ask(id, 1)
        }
        expect([yield* log("changed"), yield* log("throws")]).toEqual([
          ["green", "v1"],
          ["w50", "v1"],
        ])
      }),
    )
    expect(entries.filter(({ text }) => text.includes("Dropped"))).toEqual([])
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("a send that reaches an unreadable event before the worker does says why the event waits", () => {
  const prefix = "unknown_first"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine, idle, line, post }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "one")
        yield* post("one", { _tag: "Weigh", n: 50 })
        yield* idle
        expect(yield* line("one")).toEqual(["Send"])
      }),
    )
    entries.length = 0
    // The worker of the next server gets nothing to do until the send has its answer.
    const { duties } = yield* driverStorage
    const claim = duties.claim.bind(duties)
    const looked = yield* Deferred.make<void>()
    let first = true
    duties.claim = (...args) =>
      first ? Effect.succeed([]) : Effect.ensuring(claim(...args), Deferred.succeed(looked, undefined))
    const logged = () => {
      expect(told(entries)).toEqual([waits("one", "Weigh")])
      expect(told(entries)[0]!.text).toMatch(/Error: too heavy\n\s+at /)
      expect(entries.filter(({ level }) => level === "Error")).toEqual([])
    }
    yield* run(old, ({ ask, idle, line }) =>
      Effect.gen(function* () {
        expect(yield* Effect.flip(ask("one", 1))).toMatchObject({ ...incompatible, instanceId: "one" })
        logged()
        first = false
        yield* Deferred.await(looked)
        yield* idle
        // The worker has met the same event by now, and does not repeat it.
        logged()
        expect(yield* line("one")).toEqual(["Send"])
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("after going back, a release that lists the event frees its machines", () => {
  const prefix = "unknown_back"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old, current, back } = yield* releases(3000)
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine }) => engine.start("Van", "started"))
    // The new release has the machine, but nobody migrates it.
    yield* run(current, ({ idle, line, post }) =>
      Effect.gen(function* () {
        yield* post("started", Refuel.make({ n: 1 }))
        yield* post("started", Visit.make({ n: 2 }))
        yield* idle
        expect((yield* line("started")).slice(0, 2)).toEqual(["Send", "Send"])
      }),
    )
    entries.length = 0
    // Now a held event has its turn on a server that cannot read it.
    yield* run(old, ({ ask, idle, line, log, post, seq }) =>
      Effect.gen(function* () {
        yield* until(line("started"), (kinds) => kinds.length === 3)
        yield* post("new", Refuel.make({ n: 1 }))
        yield* post("new", Visit.make({ n: 2 }))
        yield* idle
        yield* until(
          Effect.sync(() => told(entries)),
          (list) => list.length === 2,
        )
        expect(told(entries)).toEqual(
          expect.arrayContaining([waits("started", "Refuel"), waits("new", "Refuel")]),
        )
        expect(yield* log("started")).toEqual([])
        expect(yield* Effect.flip(ask("started", 3))).toMatchObject(incompatible)
        expect(yield* seq("new")).toBe(0)
      }),
    )
    yield* run(back, ({ ask, line, log, move }) =>
      Effect.gen(function* () {
        yield* until(line("new"), (kinds) => !kinds.length)
        yield* ask("new", 3)
        expect(yield* log("new")).toEqual(["v2", "v3"])
        yield* move(SM.migrate({ declaration: goBack, instanceId: "started" }))
        yield* ask("started", 3)
        expect(yield* log("started")).toEqual(["v2", "bell", "v3"])
      }),
    )
    expect(entries.filter(({ text }) => text.includes("Dropped"))).toEqual([])
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("a known submission that this release cannot read does not hold up its machine", () => {
  const prefix = "unknown_repeat"
  const entries: Entry[] = []
  const red = OldPaint.make({ color: "red" })
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { old, back } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine }) =>
      Effect.forEach(["repeat", "conflict", "late"], (id) =>
        engine.send("Van", id, red, { messageId: "a" }),
      ),
    )
    // The next release has dropped the event.
    yield* run(back, ({ ask, idle, line, log, move, post }) =>
      Effect.gen(function* () {
        for (const instanceId of ["repeat", "conflict", "late"])
          yield* move(SM.migrate({ declaration: goBack, instanceId }))
        yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1 WHERE instance_id='late'`
        yield* post("repeat", red, "a")
        yield* post("conflict", { ...red, color: "blue" }, "a")
        yield* post("late", red, "a")
        yield* idle
        yield* ask("repeat", 1)
        expect(yield* log("repeat")).toEqual(["red", "v1"])
        for (const id of ["conflict", "late"]) {
          expect(yield* line(id)).toEqual([])
          yield* ask(id, 1)
          expect(yield* log(id)).toEqual(["red", "v1"])
        }
        // The look at an expired receipt leaves its row as it is.
        expect(
          yield* db.sql`SELECT 1 FROM ${db.table("receipts")} WHERE content_digest IS NOT NULL`,
        ).toHaveLength(3)
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("an unreadable event goes with its machine", () => {
  const prefix = "unknown_ended"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old } = yield* releases(3_600_000)
    // Without the recovery scan, so that the machine has to wake by itself.
    yield* servers(prefix, [], entries, { recoveryIntervalMillis: 60_000 })(
      old,
      ({ engine, idle, line, post, seq }) =>
        Effect.gen(function* () {
          yield* engine.start("Van", "retired")
          yield* engine.send("Van", "retired", { _tag: "Retire", reason: "old" })
          yield* post("retired", Refuel.make({ n: 1 }))
          yield* idle
          expect(yield* line("retired")).toEqual([])
          expect(told(entries)).toEqual([])
          // An event that waits does not stand in the way of the start.
          yield* post("stopped", Refuel.make({ n: 1 }), "first")
          yield* idle
          expect(yield* seq("stopped")).toBe(0)
          yield* engine.start("Van", "stopped")
          yield* post("stopped", Refuel.make({ n: 1 }), "unsure")
          yield* post("stopped", Visit.make({ n: 1 }), "third")
          yield* post("stopped", { _tag: "Retire", reason: "private" }, "private")
          for (let n = 0; n < 21; n++) yield* post("stopped", Visit.make({ n }))
          yield* idle
          expect(yield* line("stopped")).toHaveLength(25)
          yield* engine.interrupt("Van", "stopped")
          yield* until(line("stopped"), (kinds) => !kinds.length)
          yield* engine.interrupt("Van", "stopped")
          // Their senders were told that they are saved, so the log names them.
          expect(told(entries)).toEqual([
            waits("stopped", "Refuel"),
            waits("stopped", "Refuel"),
            {
              level: "Warn",
              text: expect.stringContaining("Dropped accepted events with their interrupted machine"),
              about: {
                chartName: "Van",
                instanceId: "stopped",
                count: 25,
                events: [
                  "Refuel",
                  "Refuel",
                  "Visit",
                  "Retire",
                  ...Array.from({ length: 16 }, () => "Visit"),
                ],
              },
            },
          ])
        }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

const Note = Schema.TaggedStruct("Note", {})
const Told = Schema.TaggedStruct("Told", {})
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = Rules.of<typeof Clerk>()(this, ({ on }) => [on(Note).emit(Told)])
}
const clerk = Statechart.make(Clerk, { accepts: [Note] })
const Pack = Activity.make("Pack", { success: Schema.Void })
const Ship = Activity.make("Ship", { success: Schema.Void })
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Compound<Shop>()("Shop", { log }) {
  static states = States.make(() => [Packing, Shipping, Shipped])
  static rules = shopRules(this, ({ on, spawn }) => [
    spawn(clerk),
    on(clerk.emits.Told).update(Shop, ({ state }) => ({ log: [...state.log, "told"] })),
  ])
}
class Packing extends State.Atomic<Packing>()("Packing") {
  static rules = shopRules(this, ({ invoke, on }) => [
    invoke(Pack),
    on(Pack.Done, Shipping).update(Shop, ({ target }) => ({ log: [...target.log, "packed"] })),
    on(Pack.Error),
  ])
}
class Shipping extends State.Atomic<Shipping>()("Shipping") {
  static rules = shopRules(this, ({ invoke, on }) => [
    invoke(Ship),
    on(Ship.Done, Shipped).update(Shop, ({ target }) => ({ log: [...target.log, "shipped"] })),
    on(Ship.Error),
  ])
}
class Shipped extends State.Atomic<Shipped>()("Shipped") {}
const shop = Statechart.make(Shop)

/** A shop with its clerk. An event for each can arrive that this release does not know. */
const openShop = <A, E>(
  prefix: string,
  entries: Entry[],
  body: (
    packed: Deferred.Deferred<void>,
    tools: Tools,
    ship: { run: Effect.Effect<void> },
  ) => Effect.Effect<A, E, Mailbox | Engine.StatechartEngine | Sharding.Sharding | StatechartStorage>,
) =>
  Effect.gen(function* () {
    const packed = yield* Deferred.make<void>()
    const ship = { run: Effect.void }
    yield* clerk.register()
    yield* shop.register({
      activities: { Pack: () => Deferred.await(packed), Ship: () => Effect.suspend(() => ship.run) },
    })
    return yield* body(packed, yield* tools, ship)
  }).pipe(
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 20 }).pipe(
        Layer.provideMerge(database({ prefix })),
        Layer.provideMerge(journal(entries)),
      ),
    ),
  )
const clerkOf = Effect.flatMap(driverStorage, ({ db }) =>
  until(
    db.sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
      WHERE chart_name='Clerk' AND seq>0`,
    (rows) => rows.length > 0,
  ),
).pipe(Effect.map(([row]) => ({ chartName: clerk.name, instanceId: row!.instance_id })))

it.live("Activities go on behind an unreadable event, and messages from a child wait", () => {
  const entries: Entry[] = []
  return openShop("unknown_goes_on", entries, (packed) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { duties } = yield* driverStorage
      const who = { chartName: shop.name, instanceId: "one" }
      yield* engine.start(shop.name, "one")
      const kid = yield* clerkOf
      yield* deliver(who, Refuel.make({ n: 1 }))
      const line = Effect.map(duties.list(who), (rows) =>
        rows.filter((row) => row.source === "Held").map((row) => row.kind),
      )
      yield* until(line, (kinds) => kinds.length === 1)
      yield* engine.send(kid.chartName, kid.instanceId, Note.make({}))
      yield* until(line, (kinds) => kinds.length === 2)
      expect(yield* line).toEqual(["Send", "ChildEmit"])
      yield* Deferred.succeed(packed, undefined)
      const { states } = yield* until(engine.snapshot(shop.name, "one"), ({ states }) =>
        states.some((state) => state instanceof Shipped),
      )
      expect(states[0]).toMatchObject({ log: ["packed", "shipped"] })
      expect(yield* line).toEqual(["Send", "ChildEmit"])
      expect(told(entries)).toHaveLength(1)
    }),
  )
})

it.live("a parked machine keeps an unreadable event through a redrive", () => {
  const entries: Entry[] = []
  return openShop("unknown_redrive", entries, (packed, { engine, idle, line, ops }, ship) =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const who = { chartName: shop.name, instanceId: "one" }
      yield* engine.start(shop.name, "one")
      yield* deliver(who, Refuel.make({ n: 1 }))
      yield* idle
      ship.run = Effect.die("no van")
      yield* Deferred.succeed(packed, undefined)
      const parked = yield* until(store.head(who), (row) => !!row?.incident_id)
      ship.run = Effect.void
      const requestId = "again"
      yield* ops.redriveParked({ target: who, expectedIncidentId: parked!.incident_id!, requestId })
      yield* until(ops.disposition(who, requestId), (found) => found?.outcome === "ReplayCommitted")
      const row = yield* store.head(who)
      expect(row).toMatchObject({ incident_id: null, resolving: null, status: "running" })
      const { states } = yield* engine.snapshot(shop.name, "one")
      expect(states[0]).toMatchObject({ log: ["packed", "shipped"] })
      expect(yield* line("one", shop.name)).toEqual(["Send"])
      expect(told(entries)).toHaveLength(1)
    }),
  )
})

it.live("an event for a child that nobody has started is dropped, and another child starts", () =>
  Effect.gen(function* () {
    const entries: Entry[] = []
    const early = (prefix: string, kid?: { readonly chartName: string; readonly instanceId: string }) =>
      openShop(prefix, entries, (_, { idle, line }) =>
        Effect.gen(function* () {
          if (kid) {
            yield* deliver(kid, Refuel.make({ n: 1 }))
            yield* idle
            expect(yield* line(kid.instanceId, kid.chartName)).toEqual([])
          }
          yield* (yield* Engine.StatechartEngine).start(shop.name, "one")
          return yield* clerkOf
        }),
      )
    // The address of a child belongs to one start of its parent.
    const kid = yield* early("unknown_child_a")
    expect(yield* early("unknown_child_b", kid)).not.toEqual(kid)
    expect(entries.filter(({ text }) => text.includes("Cannot read"))).toEqual([])
  }),
)

it.live("an event for a child that is recorded but has not started is dropped as well", () => {
  const entries: Entry[] = []
  return openShop("unknown_recorded", entries, (_, { engine, idle, line }) =>
    Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      // The shop keeps the order to start its clerk to itself for now.
      const claim = duties.claim.bind(duties)
      let held = true
      duties.claim = (grant, ...args) =>
        Effect.suspend(() =>
          held && grant.chartName === shop.name ? Effect.succeed([]) : claim(grant, ...args),
        )
      yield* engine.start(shop.name, "one")
      const [birth] = yield* db.sql<{ child_instance: string }>`SELECT child_instance
        FROM ${db.table("births")} WHERE child_chart=${clerk.name}`
      const kid = { chartName: clerk.name, instanceId: birth!.child_instance }
      yield* deliver(kid, Refuel.make({ n: 1 }))
      yield* idle
      expect(yield* line(kid.instanceId, kid.chartName)).toEqual([])
      expect(entries.filter(({ text }) => text.includes("Dropped"))).toMatchObject([
        { level: "Error", about: kid },
      ])
      expect(entries.filter(({ text }) => text.includes("Cannot read"))).toEqual([])
      held = false
      yield* (yield* Mailbox).wake({ chartName: shop.name, instanceId: "one" })
      expect(yield* clerkOf).toEqual(kid)
      yield* engine.send(kid.chartName, kid.instanceId, Note.make({}))
    }),
  )
})

class OldTrip extends State.Atomic<OldTrip>()("Van", { log }) {
  static rules = Rules.of<typeof OldTrip>()(this, ({ on }) => [
    on(Visit).update(OldTrip, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
  ])
}
class NewTrip extends State.Atomic<NewTrip>()("Van", { log }) {
  static rules = Rules.of<typeof NewTrip>()(this, ({ on }) => [
    on(Visit).update(NewTrip, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
    on(Refuel).update(NewTrip, ({ state, event }) => ({ log: [...state.log, "r" + event.n] })),
  ])
}
const input = Schema.String
const oldTrip = Statechart.make(OldTrip, {
  accepts: [Visit],
  input,
  init: ({ input }) => [new OldTrip({ log: [input] })],
})
const newTrip = Statechart.make(NewTrip, {
  accepts: [Visit, Refuel],
  input,
  init: ({ input }) => [new NewTrip({ log: [input] })],
})
const upgradeTrip = Migration.make({
  from: oldTrip,
  to: newTrip,
  migrationId: "trip-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newTrip.restore({
      _tag: "Running",
      configuration: [new NewTrip({ log: Option.getOrThrow(s.snapshot.at(OldTrip)).log })],
      dispositions: [],
    }),
})
it.live("an unreadable event waits for a machine that needs an input", () => {
  const prefix = "unknown_input"
  const entries: Entry[] = []
  const lost = () => entries.filter(({ text }) => text.includes("Dropped"))
  return Effect.gen(function* () {
    const old = yield* oldTrip.registration(undefined, version(one))
    const current = yield* newTrip.registration(undefined, version(two, one))
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine, idle, line, log, post, seq }) =>
      Effect.gen(function* () {
        for (const id of ["given", "never"]) yield* post(id, Refuel.make({ n: 1 }))
        yield* idle
        for (const id of ["given", "never"]) {
          expect(yield* line(id)).toEqual(["Send"])
          expect(yield* seq(id)).toBe(0)
        }
        yield* engine.start("Van", "given", { _tag: "Input", input: "go" })
        expect(yield* log("given")).toEqual(["go"])
        expect(yield* line("given")).toEqual(["Send"])
        expect(lost()).toEqual([])
      }),
    )
    yield* run(current, ({ ask, engine, line, log, move, seq }) =>
      Effect.gen(function* () {
        // The event cannot start this one, so it goes like one that can be read.
        yield* until(line("never"), (kinds) => !kinds.length)
        expect(yield* seq("never")).toBe(0)
        expect(lost()).toMatchObject([{ level: "Error", about: { chartName: "Van", instanceId: "never" } }])
        yield* engine.start("Van", "never", { _tag: "Input", input: "late" })
        expect(yield* log("never")).toEqual(["late"])
        yield* move(SM.migrate({ declaration: upgradeTrip, instanceId: "given" }))
        yield* ask("given", 2)
        expect(yield* log("given")).toEqual(["go", "r1", "v2"])
        expect(lost()).toHaveLength(1)
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

// Only SQLite prepares these statements one by one.
for (const [which, nth] of [
  ["its step", 1],
  ["its place", 2],
] as const)
  it.skipIf(postgres)(`an unreadable event and the next one stay if ${which} cannot be rolled back`, () => {
    const prefix = "unknown_rollback_" + nth
    const entries: Entry[] = []
    let rollbacks = 0
    return Effect.runPromise(
      Effect.gen(function* () {
        const { old } = yield* releases(3_600_000)
        yield* servers(
          prefix,
          [],
          entries,
        )(old, ({ ask, engine, idle, line, log, post }) =>
          Effect.gen(function* () {
            yield* engine.start("Van", "one")
            yield* post("one", Refuel.make({ n: 1 }))
            yield* idle
            const prepare: (this: DatabaseSync, sql: string) => StatementSync = Reflect.get(
              DatabaseSync.prototype,
              "prepare",
            )
            vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
              this: DatabaseSync,
              text,
            ) {
              if (text.startsWith("ROLLBACK TO SAVEPOINT") && ++rollbacks === nth)
                throw Object.assign(new Error("out of memory"), { code: "ERR_SQLITE_ERROR", errcode: 7 })
              return prepare.call(this, text)
            })
            yield* post("one", Visit.make({ n: 2 }))
            yield* until(line("one"), (kinds) => kinds.length === 2)
            yield* idle
            expect(rollbacks).toBeGreaterThan(nth)
            expect(yield* line("one")).toEqual(["Send", "Send"])
            expect(yield* log("one")).toEqual([])
            // A caller still hears why it cannot go on.
            const answer = Effect.timeout(Effect.flip(ask("one", 3)), "5 seconds")
            expect(yield* answer).toMatchObject(incompatible)
          }),
        )
      }).pipe(
        Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
        Effect.provide(database({ prefix })),
        Effect.scoped,
      ),
    )
  })

it.skipIf(postgres)("a step that the database cannot undo is not reported as dropped", () => {
  const prefix = "unknown_last_try"
  const entries: Entry[] = []
  let rollbacks = 0
  return Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { old } = yield* releases(3_600_000)
      const run = servers(prefix, [], entries)
      yield* run(old, ({ engine }) => engine.start("Van", "one"))
      yield* fill(Visit.make({ n: 1 }), 1, "one-visit")
      // Its state is written before its receipt. This error has 100 tries.
      yield* db.sql`CREATE TRIGGER unknown_receipts BEFORE INSERT ON ${db.table("receipts")}
        BEGIN SELECT json('{'); END`
      const prepare: (this: DatabaseSync, sql: string) => StatementSync = Reflect.get(
        DatabaseSync.prototype,
        "prepare",
      )
      vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (this: DatabaseSync, text) {
        if (text.startsWith("ROLLBACK TO SAVEPOINT") && ++rollbacks === 100)
          throw Object.assign(new Error("out of memory"), { code: "ERR_SQLITE_ERROR", errcode: 7 })
        return prepare.call(this, text)
      })
      yield* run(old, ({ engine, line, log }) =>
        Effect.gen(function* () {
          yield* until(line("one"), (kinds) => !kinds.length)
          expect(rollbacks).toBeGreaterThan(100)
          expect(told(entries)).toMatchObject([
            { level: "Error", text: expect.stringContaining("Dropped") },
          ])
          expect(yield* log("one")).toEqual([])
          yield* db.sql`DROP TRIGGER unknown_receipts`
          yield* engine.send("Van", "one", Visit.make({ n: 1 }), { messageId: "one-visit" })
          expect(yield* log("one")).toEqual(["v1"])
        }),
      )
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
      Effect.provide(database({ prefix })),
      Effect.scoped,
    ),
  )
})

/** Its key is part of its data. The old release knows the event without a key. */
class KeyedVisit extends Schema.TaggedClass<KeyedVisit, { readonly brand: unique symbol }>()("Visit", {
  n: Schema.Int,
  phone: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.phone
  }
}
class KeyedVan extends State.Atomic<KeyedVan>()("Van") {
  static rules = Rules.of<typeof KeyedVan>()(this, ({ on }) => [on(KeyedVisit), on(Refuel)])
}
const keyedVan = Statechart.make(KeyedVan, { accepts: [KeyedVisit, Refuel] })
it.live("an interrupt logs the names of the events that it drops, and no message IDs", () => {
  const prefix = "unknown_keys"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine }) => engine.start("Van", "one"))
    yield* run(yield* keyedVan.registration(undefined, version(two, one)), ({ engine, idle, line }) =>
      Effect.gen(function* () {
        const chosen = { discard: true, messageId: "chosen" } as const
        yield* engine.send("Van", "one", Refuel.make({ n: 1 }), chosen)
        const client = yield* Effect.provideService(keyedVan.client, Engine.StatechartEngine, engine)
        yield* client(Statechart.id("one")).send.Visit({ n: 1, phone: "555-1" }, { discard: true })
        yield* idle
        expect(yield* line("one")).toEqual(["Send", "Send"])
      }),
    )
    yield* run(old, ({ engine, line }) =>
      Effect.gen(function* () {
        yield* engine.interrupt("Van", "one")
        yield* until(line("one"), (kinds) => !kinds.length)
        expect(told(entries).find(({ text }) => text.includes("Dropped"))?.about).toMatchObject({
          count: 2,
          events: ["Refuel", "Visit"],
        })
        expect(JSON.stringify(entries)).not.toMatch(/555|chosen/)
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

/** A later release gives the event a key, which can be the ID that callers chose before. */
class OrderVisit extends Schema.TaggedClass<OrderVisit, { readonly brand: unique symbol }>()("Visit", {
  n: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return "order-" + this.n
  }
}
class OrderVan extends State.Atomic<OrderVan>()("Van", { log }) {
  static rules = Rules.of<typeof OrderVan>()(this, ({ on }) => [
    on(OrderVisit).update(OrderVan, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
    on(Refuel),
  ])
}
const orderVan = Statechart.make(OrderVan, { accepts: [OrderVisit, Refuel] })
it.live("an accepted event keeps the ID of its sender when a release gives it a primary key", () => {
  const prefix = "unknown_rekeyed"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    const visit = (engine: Engine.Driver, n: number, messageId: string) =>
      engine.send("Van", "one", Visit.make({ n }), { discard: true, messageId })
    yield* run(old, ({ engine, idle, line, post }) =>
      Effect.gen(function* () {
        yield* post("one", Refuel.make({ n: 0 }))
        yield* visit(engine, 1, "order-1")
        yield* visit(engine, 2, "mine")
        yield* idle
        expect(yield* line("one")).toEqual(["Send", "Send", "Send"])
      }),
    )
    entries.length = 0
    yield* run(yield* orderVan.registration(undefined, version(two, one)), ({ engine, idle, line, log }) =>
      Effect.gen(function* () {
        yield* until(line("one"), (kinds) => !kinds.length)
        expect(yield* log("one")).toEqual(["v1", "v2"])
        // The key of the new release finds the receipt of the first.
        yield* visit(engine, 1, "order-1")
        yield* idle
        expect(yield* log("one")).toEqual(["v1", "v2"])
        expect(told(entries)).toEqual([])
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("the mailbox refuses an ID that does not belong to the event, like the engine", () => {
  const prefix = "unknown_mailbox"
  return Effect.gen(function* () {
    yield* servers(
      prefix,
      [],
      [],
    )(yield* orderVan.registration(), ({ engine, idle, log, mailbox }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "one")
        const raw = Visit.make({ n: 5 })
        const post = (key: string) =>
          mailbox.request(
            { chartName: "Van", instanceId: "one" },
            { kind: "Send", raw, key, discard: true },
          )
        // Applied under this ID, a retry with the right one would apply it again.
        expect(yield* Effect.flip(post("wrong"))).toMatchObject({ _tag: "MalformedEvent" })
        yield* post("order-5")
        yield* idle
        yield* engine.send("Van", "one", raw, { messageId: "order-5" })
        expect(yield* log("one")).toEqual(["v5"])
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("an event that is sent again after an update of Motive is applied once", () => {
  const prefix = "unknown_again"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { old, current } = yield* releases(3_600_000)
    const run = servers(prefix, [old], entries)
    yield* run(old, ({ engine, idle, line, log, post, saved }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "started")
        yield* post("waiting", Refuel.make({ n: 0 }))
        for (const id of ["started", "waiting"]) {
          yield* post(id, Visit.make({ n: 1 }), "same")
          yield* engine.send("Van", id, Visit.make({ n: 1 }), { discard: true, messageId: "same" })
        }
        yield* idle
        yield* engine.send("Van", "started", Visit.make({ n: 1 }), { messageId: "same" })
        expect(yield* log("started")).toEqual(["v1"])
        expect(yield* line("waiting")).toEqual(["Send", "Send", "Send"])
        // An earlier version would take any other mark for a condition, and could
        // then drop an event that it knows.
        const [, before, now] = yield* saved("waiting")
        expect(now).toBe(before)
      }),
    )
    yield* run(current, ({ line, log }) =>
      Effect.gen(function* () {
        yield* until(line("waiting"), (kinds) => !kinds.length)
        expect(yield* log("waiting")).toEqual(["r0", "v1"])
      }),
    )
    expect(told(entries)).toEqual([waits("waiting", "Refuel")])
  }).pipe(Effect.provide(database({ prefix })))
})

const Maybe = Schema.TaggedStruct("Maybe", { value: Schema.UndefinedOr(Schema.String) })
class MaybeVan extends State.Atomic<MaybeVan>()("Van") {
  static rules = Rules.of<typeof MaybeVan>()(this, ({ on }) => [on(Maybe), on(Visit)])
}
const maybeVan = Statechart.make(MaybeVan, { accepts: [Maybe, Visit] })
it.live("refuses an event that JSON changes so that nobody could read it", () => {
  const prefix = "unknown_undefined"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    yield* servers(
      prefix,
      [],
      entries,
    )(yield* maybeVan.registration(), ({ ask, engine, idle, line }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "one")
        const send = (value: string | undefined) =>
          engine.send("Van", "one", Maybe.make({ value }), { discard: true })
        expect(yield* Effect.flip(send(undefined))).toMatchObject({ _tag: "MalformedEvent" })
        const awaited = engine.send("Van", "one", Maybe.make({ value: undefined }))
        expect(yield* Effect.flip(awaited)).toMatchObject({ _tag: "MalformedEvent" })
        yield* send("some")
        yield* idle
        expect(yield* line("one")).toEqual([])
        expect(yield* ask("one", 1)).toMatchObject({ outcome: "Handled" })
      }),
    )
  }).pipe(Effect.provide(database({ prefix })))
})

class Scale extends Context.Service<Scale, Effect.Effect<void>>()("test/Scale") {}
const Load = Schema.TaggedStruct("Load", {
  n: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int, {
      decode: SchemaGetter.transformEffect((n: number) =>
        Effect.flatMap(Scale, (weigh) => Effect.as(weigh, n)),
      ),
      encode: SchemaGetter.transform((n: number) => n),
    }),
  ),
})
const Lift = Activity.make("Lift", { success: Schema.Void })
class Lifter extends State.Atomic<Lifter>()("Van", { log }) {
  static rules = Rules.of<typeof Lifter>()(this, ({ invoke, on }) => [
    invoke(Lift),
    on(Lift.Done),
    on(Lift.Error),
    on(Load).update(Lifter, ({ state, event }) => ({ log: [...state.log, "l" + event.n] })),
    on(Visit).update(Lifter, ({ state, event }) => ({ log: [...state.log, "v" + event.n] })),
  ])
}
const lifter = Statechart.make(Lifter, { accepts: [Load, Visit] })
/** A machine whose Activity never ends, so each new server has to start it again. */
const lifting = (weigh: Effect.Effect<void>) =>
  Effect.gen(function* () {
    let lifts = 0
    const lift = Effect.andThen(
      Effect.sync(() => {
        lifts++
      }),
      Effect.never,
    )
    const reg = yield* lifter
      .registration({ activities: { Lift: () => lift } })
      .pipe(Effect.provideService(Scale, weigh))
    return { reg, seen: Effect.sync(() => lifts) }
  })
const load: { readonly _tag: string } = Load.make({ n: 1 })
/** Leave events in the line of a machine that no server runs. */
const fill = (event: { readonly _tag: string }, count: number, key?: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const jobs = db.table("duties")
    const payload = JSON.stringify({ kind: "Discard", raw: event, key })
    yield* db.sql`INSERT INTO ${jobs}(id,chart_name,instance_id,seq,action_index,kind,source,
        destination,lane,payload_json,status)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${count})
      SELECT ${event._tag}||i,'Van','one',1,
        i+(SELECT COALESCE(MAX(action_index),1000000000) FROM ${jobs} WHERE source='Held'),
        'Send','Held','one','deferred',${payload},'pending' FROM n`
  })

it.live(
  "a server starts an Activity again although a very long line waits behind an unreadable event",
  () => {
    const prefix = "unknown_long"
    const entries: Entry[] = []
    return Effect.gen(function* () {
      const { reg, seen } = yield* lifting(Effect.void)
      const run = servers(prefix, [], entries)
      yield* run(reg, ({ engine }) =>
        Effect.andThen(
          engine.start("Van", "one"),
          until(seen, (count) => count === 1),
        ),
      )
      yield* fill(Refuel.make({ n: 1 }), 1)
      yield* fill(Visit.make({ n: 2 }), 150_000)
      yield* run(reg, ({ log }) =>
        Effect.gen(function* () {
          yield* until(seen, (count) => count === 2)
          expect(yield* log("one")).toEqual([])
          expect(told(entries)).toEqual([waits("one", "Refuel")])
          expect(entries.filter(({ level }) => level === "Error" || level === "Fatal")).toEqual([])
        }),
      )
    }).pipe(Effect.provide(database({ prefix })))
  },
)

for (const [n, cleans, how, text] of [
  [1, "", Effect.interrupt, "Interrupted"],
  [2, " and fails to clean up", Effect.ensuring(Effect.interrupt, Effect.die("no brakes")), "no brakes"],
] as const)
  it.live(`a decoder that interrupts itself${cleans} does not keep an Activity from starting again`, () => {
    const prefix = "unknown_interrupts_" + n
    const entries: Entry[] = []
    return Effect.gen(function* () {
      const works = yield* lifting(Effect.void)
      const fails = yield* lifting(how)
      const run = servers(prefix, [], entries)
      yield* run(works.reg, ({ engine }) =>
        Effect.andThen(
          engine.start("Van", "one"),
          until(works.seen, (count) => count === 1),
        ),
      )
      yield* fill(load, 1)
      yield* fill(Visit.make({ n: 2 }), 1)
      yield* run(fails.reg, ({ line, log }) =>
        Effect.gen(function* () {
          yield* until(fails.seen, (count) => count === 1)
          yield* until(line("one"), (kinds) => !kinds.length)
          // Such an event is dropped, as if it had arrived just now.
          expect(told(entries)).toMatchObject([{ level: "Error", text: expect.stringContaining(text) }])
          expect(yield* log("one")).toEqual(["v2"])
        }),
      )
    }).pipe(Effect.provide(database({ prefix })))
  })

it.live("an event waits while the query of its schema fails, and Activities start again", () => {
  const prefix = "unknown_query"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    let missing = false
    // On PostgreSQL a query that fails spoils its whole transaction.
    const query = Effect.orDie(Effect.asVoid(db.sql`SELECT * FROM no_such_table`))
    const { reg, seen } = yield* lifting(Effect.suspend(() => (missing ? query : Effect.void)))
    const run = servers(prefix, [], entries)
    yield* run(reg, ({ engine, idle, line, post }) =>
      Effect.gen(function* () {
        yield* engine.start("Van", "one")
        yield* until(seen, (count) => count === 1)
        missing = true
        yield* post("one", load)
        yield* idle
        expect(yield* line("one")).toEqual(["Send"])
      }),
    )
    yield* run(reg, ({ line, log }) =>
      Effect.gen(function* () {
        yield* until(seen, (count) => count === 2)
        missing = false
        yield* until(line("one"), (kinds) => !kinds.length)
        expect(yield* log("one")).toEqual(["l1"])
      }),
    )
    expect(told(entries)).toEqual([waits("one", "Load"), waits("one", "Load")])
    expect(entries.filter(({ level }) => level === "Error" || level === "Fatal")).toEqual([])
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("a server that stops while it reads a held event leaves the event in line", () => {
  const prefix = "unknown_stops"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const reading = yield* Deferred.make<void>()
    const hangs = yield* lifting(Effect.andThen(Deferred.succeed(reading, undefined), Effect.never))
    const works = yield* lifting(Effect.void)
    const run = servers(prefix, [], entries, {
      shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
    })
    yield* run(works.reg, ({ engine }) => engine.start("Van", "one"))
    yield* fill(load, 1)
    yield* run(hangs.reg, () => Deferred.await(reading))
    yield* run(works.reg, ({ line, log }) =>
      Effect.gen(function* () {
        yield* until(line("one"), (kinds) => !kinds.length)
        expect(yield* log("one")).toEqual(["l1"])
      }),
    )
    expect(told(entries)).toEqual([])
  }).pipe(Effect.provide(database({ prefix })))
})

// Servers share a PostgreSQL database. SQLite is for one at a time.
for (const running of [false, true])
  it.runIf(postgres)(
    `loses no new event of ${running ? "running machines" : "machines that have not started"} while a release is rolled out`,
    () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const prefix = running ? "unknown_rolling" : "unknown_first"
            const entries: Entry[] = []
            const { old, current } = yield* releases(3_600_000)
            /** One server of the application. Closing its scope stops it. */
            const server = (port: number, chart: Registration) =>
              Effect.gen(function* () {
                const scope = yield* Effect.acquireRelease(Scope.make(), (scope) =>
                  Scope.close(scope, Exit.void),
                )
                const context = yield* layerSingle({
                  clusterPrefix: prefix + "_c",
                  runnerStorage: "sql",
                  migrationSources: [old],
                  recoveryIntervalMillis: 250,
                  shardingConfig: {
                    runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                    refreshAssignmentsInterval: "100 millis",
                    entityTerminationTimeout: Duration.millis(500),
                  },
                }).pipe(
                  Layer.provideMerge(database({ prefix })),
                  Layer.provideMerge(journal(entries)),
                  Layer.buildWithScope(scope),
                )
                yield* Context.get(context, Engine.StatechartEngine).register(chart)
                const all = yield* Effect.provideContext(tools, context)
                return { ...all, stop: Scope.close(scope, Exit.void) }
              })
            const ids = Array.from({ length: 24 }, (_, i) => "van-" + i)
            const port = running ? 34461 : 34451
            const before = yield* server(port, old)
            if (running) for (const id of ids) yield* before.engine.start("Van", id)
            const after = yield* server(port + 1, current)
            yield* Effect.sleep("1 second")
            const post = (from: Tools, id: string, event: object) =>
              from.engine.send("Van", id, event, { discard: true })
            for (const id of ids) {
              yield* post(after, id, Refuel.make({ n: 1 }))
              yield* post(before, id, Visit.make({ n: 2 }))
              yield* post(after, id, Refuel.make({ n: 3 }))
            }
            yield* after.idle
            // Otherwise the old server had none of the machines.
            const held = told(entries).filter(({ text }) => text.includes("Cannot read"))
            expect(held.length).toBeGreaterThan(0)
            yield* before.stop
            for (const id of ids) {
              if (running) yield* after.move(SM.migrate({ declaration: upgrade, instanceId: id }))
              yield* after.ask(id, 4)
              expect(yield* after.log(id)).toEqual(["r1", "v2", "r3", "v4"])
            }
            expect(entries.filter(({ level }) => level === "Error")).toEqual([])
          }).pipe(Effect.timeout("50 seconds")),
        ),
      ),
    55000,
  )

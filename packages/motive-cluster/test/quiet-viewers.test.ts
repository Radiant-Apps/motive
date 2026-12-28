import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import {
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Queue,
  Schedule,
  Scheduler,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
} from "effect"
import { Statement } from "effect/sql"
import { TestClock } from "effect/testing"
import {
  Activity,
  Migration,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  View,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration,
  StatechartStorage,
  driver as storageDriver,
  type Storage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { headOf, Watch, type Seen } from "../src/Watch.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Principal = Context.Reference<string>("test/principal", { defaultValue: () => "server" })
/** Ann cannot read who has a seat. */
const forAnn = (words: string) => Effect.map(Principal, (who) => (who === "Ann" ? "" : words))
const seat = (profile: string, decode: (words: string) => Effect.Effect<string> = forAnn) =>
  Resource.make("Seat", {
    key: Schema.String.pipe(
      Schema.decodeTo(Schema.NonEmptyString, {
        decode: SchemaGetter.transformEffect(decode),
        encode: SchemaGetter.transform((words: string) => words),
      }),
    ),
    resource: Schema.String,
    profile: Schema.Literal(profile),
  })
const Seat = seat("first")
const Guests = Seat.slot("Guests")
const Sit = Activity.make("Sit", { input: Schema.Struct({ seat: Seat.Input }), success: Schema.Void })
class Room extends State.Atomic<Room>()("Room", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Room>()(this, ({ on, provide }) => [
    provide(Seat, { capacity: 2, profile: "first" }),
    on(Note).update(Room, ({ event }) => ({ text: event.text })),
  ])
}
const room = Statechart.make(Room, { accepts: [Note] })
/** The same machine in a release whose pool the first one cannot read. */
const Bench = seat("second")
class Hall extends State.Atomic<Hall>()("Room") {
  static rules = Rules.of<typeof Hall>()(this, ({ provide }) => [
    provide(Bench, { capacity: 2, profile: "second" }),
  ])
}
const hall = Statechart.make(Hall)
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("guest") })).using(Guests),
    on(Sit.Done),
    on(Sit.Error),
  ])
}
const guest = Statechart.make(Guest)
const lobbyRules = Rules.of<typeof Lobby>()
/** It can come to need a seat, but not at first. */
class Lobby extends State.Compound<Lobby>()("Lobby") {
  static states = States.make(() => [Outside, Inside])
}
class Outside extends State.Atomic<Outside>()("Outside") {
  static rules = lobbyRules(this, ({ on }) => [on(Note, Inside)])
}
class Inside extends State.Atomic<Inside>()("Inside") {
  static rules = lobbyRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("lobby") })).using(Guests),
    on(Sit.Done),
    on(Sit.Error),
  ])
}
const lobby = Statechart.make(Lobby, { accepts: [Note] })
const text = room.select(
  Query.gen(function* () {
    return (yield* Room).text
  }),
)
const board = View.make(room).withView("text", text, { schema: Schema.String, error: Schema.Never })
const lend = {
  acquire: () => Effect.succeed("seat"),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
}
const id = Statechart.id("one")

const charts = Effect.gen(function* () {
  yield* room
    .register(undefined, { access: [room.resource(Seat).authorize({ input: () => true })] })
    .pipe(Effect.provide(Seat.toLayer(Seat.of(lend))))
  const sitting = { activities: { Sit: () => Effect.never } }
  const slots = { Guests: room.resource(Seat).instance(id) }
  yield* guest.register(sitting, { slots })
  yield* lobby.register(sitting, { slots })
})
const later = hall
  .register(undefined, { access: [hall.resource(Bench).authorize({ input: () => true })] })
  .pipe(Effect.provide(Bench.toLayer(Bench.of(lend))))
const server = (
  prefix: string,
  options: Options = {},
  release: Effect.Effect<void, Engine.Fault, Engine.StatechartEngine> = charts,
) =>
  Layer.effectDiscard(release).pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", ...options })),
  )
/** Such a server can show machines but runs none. */
const reader: Options = { shardingConfig: { runnerAddress: Option.none() } }
/** Another server on the database of this test. */
const open = (...args: Parameters<typeof server>) =>
  Effect.map(Layer.build(server(...args)), (context) => ({
    context,
    engine: Context.get(context, Engine.StatechartEngine),
  }))
/** Two servers. Neither tells the other what it saves, as if PostgreSQL's LISTEN
 * did not work. */
const servers = (prefix: string) =>
  Effect.gen(function* () {
    const folder = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-viewers-"))),
      (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
    )
    const build = (options?: Options) =>
      Layer.build(
        server(prefix, options).pipe(Layer.provideMerge(database({ prefix }, join(folder, "db.sqlite")))),
      )
    const one = yield* build()
    const here = Context.get(one, Engine.StatechartEngine)
    yield* here.start(room.name, id)
    const other = yield* build(reader)
    return {
      here,
      there: Context.get(other, Engine.StatechartEngine),
      store: storageDriver(Context.get(other, StatechartStorage).db),
    }
  })

/** One server with a database of its own. */
const alone = (prefix: string) => server(prefix).pipe(Layer.provideMerge(database({ prefix })))

const note = (engine: Engine.Driver, words: string, name: string = id) =>
  engine.send(room.name, name, Note.make({ text: words }))

it.effect("bounds unary reads at a future position while observations keep waiting", () => {
  const prefix = "view_after"
  return Effect.gen(function* () {
    const { engine } = yield* open(prefix, { readAfterTimeoutMillis: 100 })
    yield* engine.start(room.name, id)
    const options = { after: { chart: room.name, instance: id, seq: 2 } }
    const read = engine.readView(board, id, "text", options)
    const pending = yield* Effect.forkScoped(read, { startImmediately: true })
    const observer = yield* Effect.forkScoped(
      Stream.runHead(engine.observeView(board, id, "text", options)),
    )
    yield* TestClock.adjust(99)
    expect(pending.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(1)
    expect(yield* Effect.flip(Fiber.join(pending))).toMatchObject({ _tag: "PositionMismatch", floor: 2 })
    expect(observer.pollUnsafe()).toBeUndefined()
    const follower = yield* Effect.forkScoped(read, { startImmediately: true })
    yield* note(engine, "ready")
    const expected = { position: options.after, value: { _tag: "Some", value: "ready" } }
    expect(yield* Fiber.join(follower)).toEqual(expected)
    expect(Option.getOrThrow(yield* Fiber.join(observer))).toEqual(expected)
  }).pipe(Effect.scoped, Effect.provide(database({ prefix })))
})
it.effect("a slow refusal after reaching the requested position stays a View refusal", () => {
  const prefix = "view_slow_policy"
  return Effect.gen(function* () {
    const { engine } = yield* open(prefix, { readAfterTimeoutMillis: 100 })
    yield* engine.start(room.name, id)
    const checking = yield* Deferred.make<void>()
    const guarded = View.make(room).withView("text", text, {
      schema: Schema.String,
      error: Schema.String,
      authorize: () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(checking, undefined)
          yield* Effect.sleep(150)
          return yield* Effect.fail("denied")
        }),
    })
    const read = engine.readView(guarded, id, "text", {
      after: { chart: room.name, instance: id, seq: 1 },
    })
    const pending = yield* Effect.forkScoped(read)
    yield* Deferred.await(checking)
    yield* TestClock.adjust(150)
    expect(yield* Effect.flip(Fiber.join(pending))).toMatchObject({ _tag: "ViewRefused", reason: "denied" })
  }).pipe(Effect.scoped, Effect.provide(database({ prefix })))
})

/** Each way to follow a machine, by the step that it shows. */
const ways = (engine: Engine.Driver, name: string = id) => ({
  view: Stream.map(engine.observeView(board, name, "text"), (row) => row.position.seq),
  changes: Stream.map(engine.changes(room.name, name), (row) => row.cursor.seq),
  ledger: Stream.map(engine.observeLedger(room.name, name), (row) => row.snapshot.seq),
})
/** What a viewer hears, and the error that ends it. */
const follow = <A>(stream: Stream.Stream<A, Engine.Fault>) =>
  Stream.toQueue(stream, { capacity: "unbounded" })
const until = (done: () => boolean) => Effect.repeat(Effect.sleep(2), { until: done })
const purge = (db: Storage["db"], chartName: string, instanceId: string) =>
  Effect.retry(Purge.purgeEndedTree(db, { chartName, instanceId }), {
    schedule: Schedule.spaced("20 millis"),
    times: 100,
  })
/** Let 20 ms pass on the test clock, and again if nobody was waiting for them yet. */
const soon = <A, E>(heard: Queue.Dequeue<A, E>) =>
  Effect.gen(function* () {
    for (let i = 0; i < 2; i++) {
      yield* TestClock.adjust(20)
      const value = yield* TestClock.withLive(Effect.timeoutOption(Queue.take(heard), "2 seconds"))
      if (Option.isSome(value)) return value.value
    }
    return yield* Effect.die(new Error("Nobody heard of it within 40 ms"))
  })

/** Let another server follow. The IDs of its messages contain the time, so the
 * test clock must not stand still for both. */
const closeServer = (scope: Scope.Closeable) =>
  Effect.andThen(Scope.close(scope, Exit.void), TestClock.adjust(1))
/** Let time pass on the test clock until this has happened. */
const passing = <A, E, R>(event: Effect.Effect<A, E, R>, step = 200) =>
  Effect.raceFirst(
    TestClock.withLive(event),
    Effect.forever(Effect.andThen(TestClock.adjust(step), TestClock.withLive(Effect.sleep(5)))),
  )

/** What viewers ask, and what they read once something has changed. */
const looks = (query: string) => query.includes("CAST(seq AS TEXT)")
const reads = (query: string) => query.includes("SELECT chart_name,instance_id,seq,epoch,start_id")
const poolLooks = (query: string) => query.includes("CAST(p.revision AS TEXT)")
/** The warnings about the shared question. The logger fails for each of them. */
const journal = () => {
  const told: string[] = []
  const logger = Logger.make(({ message }) => {
    const words = String(Array.isArray(message) ? message[0] : message)
    if (!words.startsWith("Cannot ask which machines")) return
    told.push(words)
    throw new Error("This logger fails too")
  })
  return { logger: Logger.layer([logger]), warnings: () => told }
}
const statements = (each: (statement: Statement.Statement<unknown>, query: string) => typeof statement) =>
  Statement.CurrentTransformer.of((statement) => Effect.sync(() => each(statement, statement.compile()[0])))
const recorder = () => {
  const asked: string[] = []
  return {
    asked,
    counting: statements((statement, query) => {
      asked.push(query)
      return statement
    }),
    /** The next two looks at those who wait. Returns how often anybody has read a
     * machine meanwhile. */
    looked: Effect.suspend(() => {
      asked.length = 0
      return Effect.map(
        until(() => asked.filter(looks).length > 1),
        () => asked.filter(reads).length,
      )
    }),
  }
}

it.effect(
  "a viewer hears at once of a change on its own server, and within 20 ms of one on another server",
  () => {
    const { looked, counting } = recorder()
    return Effect.gen(function* () {
      const { here, there } = yield* servers("viewers_two")
      for (const way of ["view", "changes", "ledger"] as const)
        yield* Effect.gen(function* () {
          const own = yield* follow(ways(here)[way])
          const other = yield* follow(ways(there)[way])
          const { seq } = yield* here.snapshot(room.name, id)
          expect([yield* Queue.take(own), yield* Queue.take(other)]).toEqual([seq, seq])
          yield* note(here, way)
          // On SQLite the clock stands still, so no later look can have helped.
          expect(yield* Queue.take(own)).toBe(seq + 1)
          expect(yield* soon(other)).toBe(seq + 1)
        }).pipe(Effect.scoped)
      const ends = yield* Effect.forEach([here, there], (engine) =>
        Effect.forkScoped(engine.awaitTerminal(room.name, id)),
      )
      yield* TestClock.withLive(looked)
      yield* here.interrupt(room.name, id)
      expect((yield* Fiber.join(ends[0]!))._tag).toBe("Interrupted")
      yield* TestClock.adjust(40)
      expect((yield* Fiber.join(ends[1]!))._tag).toBe("Interrupted")
    }).pipe(Effect.scoped, Effect.provideService(Statement.CurrentTransformer, counting))
  },
  20_000,
)

it.effect(
  "a viewer of a pool hears of a change that another machine made",
  () =>
    Effect.gen(function* () {
      const { here, there } = yield* servers("viewers_pool")
      const held = (engine: Engine.Driver) =>
        follow(
          Stream.map(engine.observeLedger(room.name, id), ({ providers, snapshot }) => [
            snapshot.seq,
            providers[0]!.ledger.entries.length,
          ]),
        )
      const [own, other] = [yield* held(here), yield* held(there)]
      expect([yield* Queue.take(own), yield* Queue.take(other)]).toEqual([
        [1, 0],
        [1, 0],
      ])
      yield* here.start(guest.name, "guest")
      expect(yield* Queue.take(own)).toEqual([1, 1])
      expect(yield* soon(other)).toEqual([1, 1])
    }).pipe(Effect.scoped),
  20_000,
)

it.live(
  "a viewer of a pool hears of a pool that starts later",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(lobby.name, "waiting")
      const heard = yield* follow(
        Stream.map(engine.observeLedger(lobby.name, "waiting"), ({ revision, snapshot }) => [
          snapshot.seq,
          revision,
        ]),
      )
      expect(yield* Queue.take(heard)).toEqual([1, 0])
      yield* engine.start(room.name, id)
      expect(yield* Queue.take(heard)).toEqual([1, 1])
      // A read that has not found the pool must not say that it has seen it,
      // even if the pool is there by now.
      const { db } = yield* driverStorage
      const [saved] = yield* db.sql<{
        id: string
      }>`SELECT provider_id AS id FROM ${db.table("provider_ledgers")}`
      const watch = new Watch(db)
      const seen = yield* watch.pools([saved!.id], new Map())
      expect(Array.from(seen)).toEqual([[saved!.id, undefined]])
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_late"))),
  20_000,
)

it.effect(
  "a viewer hears of a change that was saved before it began to wait",
  () =>
    Effect.gen(function* () {
      const { here, there } = yield* servers("viewers_between")
      for (const engine of [here, there])
        for (const way of ["view", "changes", "ledger"] as const) {
          const pull = yield* Stream.toPull<number, Engine.Fault, never>(ways(engine)[way])
          const [seq] = yield* pull
          // It has read this step but does not wait yet.
          yield* note(here, way)
          expect(yield* pull).toEqual([seq! + 1])
        }
    }).pipe(Effect.scoped),
  20_000,
)

it.live(
  "a viewer gets every step in order, no equal value twice, and then the end",
  () =>
    Effect.gen(function* () {
      const { here, there } = yield* servers("viewers_order")
      const pulls = yield* Effect.forEach([ways(there).changes, ways(there).view], (way) =>
        Stream.toPull<number, Engine.Fault, never>(way),
      )
      for (const pull of pulls) expect(yield* pull).toEqual([1])
      // It looks again only after all of this.
      for (const words of ["a", "b", "b", "c"]) yield* note(here, words)
      yield* here.interrupt(room.name, id)
      const rest = yield* Effect.forEach(pulls, (pull) =>
        Stream.runCollect(Stream.fromPull(Effect.succeed(pull))),
      )
      // Step 4 has the same text as step 3, and step 6 the same as step 5.
      expect(rest).toEqual([
        [2, 3, 4, 5, 6],
        [2, 3, 5],
      ])
    }).pipe(Effect.scoped),
  20_000,
)

it.live(
  "viewers of machines that rest share one small question, and it stops with the last of them",
  () => {
    const { asked, looked, counting } = recorder()
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const names = Array.from({ length: 20 }, (_, i) => "room-" + i)
      yield* Effect.gen(function* () {
        for (const name of names) {
          yield* engine.start(room.name, name)
          yield* Effect.forkScoped(engine.awaitTerminal(room.name, name))
        }
        const all: readonly Stream.Stream<number, Engine.Fault>[] = [
          ...names.flatMap((name) => Object.values(ways(engine, name))),
          ...Array.from({ length: 200 }, () => ways(engine, names[0]).view),
        ]
        const heard = yield* follow(Stream.mergeAll(all, { concurrency: "unbounded" }))
        expect(new Set(yield* Queue.takeN(heard, all.length))).toEqual(new Set([1]))
        yield* Effect.repeat(looked, { until: (count) => !count })
        // Each look is one statement for all of them, and nobody reads a machine.
        for (let i = 0; i < 5; i++) expect(yield* looked).toBe(0)
        asked.length = 0
        yield* note(engine, "hello", names[0])
        expect(new Set(yield* Queue.takeN(heard, 203))).toEqual(new Set([2]))
        // The 204 viewers of this machine, the step itself, and nobody else.
        expect(asked.filter(reads).length).toBeLessThan(230)
      }).pipe(Effect.scoped)
      asked.length = 0
      yield* Effect.andThen(note(engine, "again", names[0]), Effect.sleep(300))
      expect(asked.filter(looks)).toEqual([])
    }).pipe(
      Effect.provide(alone("viewers_quiet")),
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
  },
  20_000,
)

it.live(
  "a viewer that leaves takes its unfinished read with it",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      yield* engine.start(room.name, id)
      const [reached, left] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      let stuck = false
      const never = Statement.CurrentTransformer.of((statement) =>
        stuck && reads(statement.compile()[0])
          ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never).pipe(
              Effect.ensuring(Deferred.succeed(left, undefined)),
            )
          : Effect.succeed(statement),
      )
      const heard = yield* Queue.unbounded<number>()
      const viewers = yield* Effect.forEach([1, 2], () =>
        Stream.runForEach(ways(engine).changes, (seq) => Queue.offer(heard, seq)).pipe(
          Effect.forkScoped,
          Effect.provideService(Statement.CurrentTransformer, never),
        ),
      )
      expect(yield* Queue.takeN(heard, 2)).toEqual([1, 1])
      stuck = true
      yield* note(engine, "hello")
      yield* Deferred.await(reached)
      for (const viewer of viewers) yield* Fiber.interrupt(viewer)
      expect(yield* Deferred.isDone(left)).toBe(true)
      // SQLite has only one connection.
      expect(yield* db.sql`SELECT 1 AS n`).toEqual([{ n: 1 }])
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_leave"))),
  20_000,
)

/** Text that each reader sees with their own name. */
const Personal = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((words: string) =>
      Effect.map(Principal, (who) => (who === "server" ? words : who + ": " + words)),
    ),
    encode: SchemaGetter.transform((words: string) => words),
  }),
  Schema.withConstructorDefault(Effect.succeed("")),
)
class Inbox extends State.Atomic<Inbox>()("Inbox", { text: Personal }) {
  static rules = Rules.of<typeof Inbox>()(this, ({ on }) => [
    on(Note).update(Inbox, ({ event }) => ({ text: event.text })),
  ])
}
const inbox = Statechart.make(Inbox, { accepts: [Note] })
const personal = View.make(inbox).withView(
  "text",
  inbox.select(
    Query.gen(function* () {
      return (yield* Inbox).text
    }),
  ),
  { schema: Schema.String, error: Schema.Never },
)

it.live(
  "viewers of one machine each read it in their own context",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* inbox.register()
      yield* engine.start(inbox.name, id)
      const heard = yield* Effect.forEach(["Ann", "Ben"], (who) =>
        follow(Stream.map(engine.observeView(personal, id, "text"), (row) => row.value)).pipe(
          Effect.provideService(Principal, who),
        ),
      )
      yield* Effect.forEach(heard, Queue.take)
      yield* engine.send(inbox.name, id, Note.make({ text: "hello" }))
      expect(yield* Effect.forEach(heard, Queue.take)).toMatchObject([
        { value: "Ann: hello" },
        { value: "Ben: hello" },
      ])
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_own"))),
  20_000,
)

it.live(
  "a viewer does not wait inside a transaction, not even for a later step",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      yield* engine.start(room.name, id)
      for (const way of Object.values(ways(engine))) {
        const pull = yield* Stream.toPull<number, Engine.Fault, never>(way)
        expect(yield* pull).toEqual([1])
        expect(yield* Effect.flip(db.transaction(pull))).toMatchObject({
          _tag: "RequestRoutingUnavailable",
        })
      }
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_inside"))),
  20_000,
)

it.live(
  "viewers go on while only their shared question fails, and wait again once it works",
  () => {
    let broken: ((statement: Statement.Statement<unknown>) => typeof statement) | undefined
    const { asked, looked } = recorder()
    const breaking = statements((statement, query) => {
      asked.push(query)
      return looks(query) && broken ? broken(statement) : statement
    })
    const { logger, warnings } = journal()
    return Effect.gen(function* () {
      const { here, there, store } = yield* servers("viewers_broken")
      const heard = yield* follow(ways(there).changes)
      yield* follow(ways(there).ledger)
      expect(yield* Queue.take(heard)).toBe(1)
      const failures = [
        () => store.db.sql`SELECT * FROM nowhere`,
        () => {
          throw new Error("A defect")
        },
      ]
      for (const [i, failure] of failures.entries()) {
        broken = failure
        yield* looked
        yield* note(here, "during " + i)
        expect(yield* Queue.take(heard)).toBe(2 * i + 2)
        broken = undefined
        // They wait again, and do not read for nothing.
        yield* Effect.repeat(looked, { until: (count) => !count })
        yield* note(here, "after " + i)
        expect(yield* Queue.take(heard)).toBe(2 * i + 3)
      }
      expect(warnings()).toHaveLength(1)
    }).pipe(
      Effect.scoped,
      Effect.provideService(Statement.CurrentTransformer, breaking),
      Effect.provide(logger),
    )
  },
  20_000,
)

it.live(
  "a damaged revision ends its own viewers, and the others go on waiting",
  () => {
    const { looked, counting } = recorder()
    const { logger, warnings } = journal()
    return Effect.gen(function* () {
      const { here, there, store } = yield* servers("viewers_damaged")
      const { sql, table } = { sql: store.db.sql, table: store.db.table("provider_ledgers") }
      yield* here.start(guest.name, "other")
      yield* here.start(room.name, "control")
      const other = yield* follow(ways(there, "control").changes)
      expect(yield* Queue.take(other)).toBe(1)
      for (const damage of ["9007199254740992", ...(postgres ? [] : ["damaged"])]) {
        const viewer = yield* follow(there.observeLedger(room.name, id))
        yield* Queue.take(viewer)
        yield* looked
        const [saved] = yield* sql<{
          revision: string
        }>`SELECT CAST(revision AS TEXT) AS revision FROM ${table} WHERE instance_id=${id}`
        yield* sql`UPDATE ${table} SET revision=${damage} WHERE instance_id=${id}`
        const { _tag } = yield* Effect.flip(there.resourceLedger(room.name, id))
        expect(yield* Effect.flip(Queue.take(viewer))).toMatchObject({ _tag })
        yield* sql`UPDATE ${table} SET revision=${Number(saved!.revision)} WHERE instance_id=${id}`
        expect(yield* looked).toBe(0)
      }
      yield* note(here, "hello", "control")
      expect(yield* Queue.take(other)).toBe(2)
      expect(warnings()).toEqual([])
    }).pipe(
      Effect.scoped,
      Effect.provideService(Statement.CurrentTransformer, counting),
      Effect.provide(logger),
    )
  },
  20_000,
)

/** Machines that rest, what a viewer has seen of each, and no server. */
const resting = (count: number) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { sql } = db
    const last = sql.literal(String(count))
    const numbers = db.pg
      ? sql`SELECT generate_series(1,${last}) AS i`
      : sql`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < ${last}) SELECT i FROM n`
    yield* sql`INSERT INTO ${db.table("heads")}
      (chart_name,instance_id,seq,epoch,start_id,status,head_json,updated_at)
      SELECT 'Room','room-'||i,1,1,'start','running','{}',0 FROM (${numbers}) AS numbers`
    const head = headOf({ seq: 1, status: "running", incident_id: null, start_id: "start" })
    const seen = Array.from({ length: count }, (_, i): Seen => ({
      who: { chartName: "Room", instanceId: "room-" + (i + 1) },
      head,
    }))
    return { watch: new Watch(db), seen }
  })
/** What happens to each shared question. */
const answering = (question: Statement.Transformer) =>
  Effect.provideService(Statement.CurrentTransformer, Statement.CurrentTransformer.of(question))
const wait = (watch: Watch, seen: readonly Seen[]) =>
  Effect.forEach(seen, (each) => Effect.forkScoped(watch.changed(each), { startImmediately: true }))
/** How many viewers a question covers. */
const size = (statement: Statement.Statement<unknown>) =>
  JSON.parse(String(statement.compile()[1][0])).length as number

it.effect(
  "a question that gets no answer does not hold up a viewer for ever",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(1)
      const asked = yield* Deferred.make<void>()
      yield* watch.run.pipe(
        answering(() => Effect.andThen(Deferred.succeed(asked, undefined), Effect.never)),
        Effect.forkScoped,
      )
      const [viewer] = yield* wait(watch, seen)
      yield* Deferred.await(asked)
      yield* TestClock.adjust("5 seconds")
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(viewer!)
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_hanging" }))),
  20_000,
)

it.effect(
  "many viewers who begin to wait ask together, and a step on their server still wakes them at once",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(32)
      let asked = 0
      yield* watch.run.pipe(
        answering(() =>
          Effect.andThen(
            Effect.sync(() => asked++),
            Effect.never,
          ),
        ),
        Effect.forkScoped,
      )
      const viewers = yield* wait(watch, seen)
      yield* passing(
        until(() => asked > 1),
        20,
      )
      yield* watch.touch(seen[0]!.who)
      // The clock stands still, so nothing else can have woken it.
      yield* Fiber.join(viewers[0]!)
      expect(viewers[1]!.pollUnsafe()).toBeUndefined()
      // One question for those who have just begun, and one for everybody.
      expect(asked).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_begin" }))),
  20_000,
)

it.live(
  "a question covers at most a thousand viewers, and nobody asks for viewers who have left",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(2500)
      const leaving = yield* Scope.make()
      yield* wait(watch, seen.slice(0, 1000))
      yield* Effect.provideService(wait(watch, seen.slice(1000)), Scope.Scope, leaving)
      const [asked, answer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const sizes: number[] = []
      const look = Effect.suspend(() => watch["look"](watch["all"]())).pipe(
        answering((statement) =>
          Effect.gen(function* () {
            if (sizes.push(size(statement)) === 4) {
              yield* Deferred.succeed(asked, undefined)
              yield* Deferred.await(answer)
            }
            return statement
          }),
        ),
      )
      yield* look
      expect(sizes).toEqual([1000, 1000, 500])
      // Nothing has changed, so all of them still wait.
      expect(watch["all"]()).toHaveLength(2500)
      const looking = yield* Effect.forkScoped(look)
      yield* Deferred.await(asked)
      yield* Scope.close(leaving, Exit.void)
      yield* Deferred.succeed(answer, undefined)
      yield* Fiber.join(looking)
      expect(sizes).toEqual([1000, 1000, 500, 1000])
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_thousands" }))),
  20_000,
)

it.effect(
  "if one of several questions fails, only the viewers without an answer read for themselves",
  () => {
    const { logger, warnings } = journal()
    return Effect.gen(function* () {
      const { watch, seen } = yield* resting(2500)
      const viewers = yield* wait(watch, seen)
      let asked = 0
      yield* watch["look"](watch["all"]()).pipe(
        answering((statement) =>
          ++asked === 2 ? Effect.die(new Error("Broken")) : Effect.succeed(statement),
        ),
        Effect.forkScoped,
      )
      yield* TestClock.withLive(until(() => warnings().length > 0))
      const left = () => viewers.filter((viewer) => viewer.pollUnsafe()).length
      yield* TestClock.adjust(900)
      expect(left()).toBe(0)
      yield* TestClock.adjust(100)
      yield* Effect.forEach(viewers.slice(1000), Fiber.join)
      expect([left(), asked]).toEqual([1500, 2])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(database({ prefix: "viewers_partly" }), logger)))
  },
  20_000,
)

it.effect(
  "while the shared question fails, a viewer reads about once a second, and the log says so once a minute",
  () => {
    const { logger, warnings } = journal()
    return Effect.gen(function* () {
      const { watch, seen } = yield* resting(1)
      const clock = yield* Clock.Clock
      let correction = 0
      const corrected = Object.create(clock, {
        currentTimeMillis: { value: Effect.map(clock.currentTimeMillis, (now) => now + correction) },
      }) as Clock.Clock
      yield* watch.run.pipe(
        answering(() => Effect.die(new Error("Broken"))),
        Effect.provideService(Clock.Clock, corrected),
        Effect.forkScoped,
      )
      let reads = 0
      yield* watch
        .changed(seen[0]!)
        .pipe(Effect.andThen(Effect.sync(() => reads++)), Effect.forever, Effect.forkScoped)
      yield* TestClock.withLive(until(() => warnings().length > 0))
      // Somebody sets the clock of the computer back by an hour.
      correction = -3_600_000
      for (let i = 0; i < 90; i++) yield* TestClock.adjust("1 second")
      expect(reads).toBeGreaterThan(80)
      expect(reads).toBeLessThan(100)
      expect(warnings()).toHaveLength(2)
      // The clock stands still, and a step on this server wakes the viewer all the same.
      const before = reads
      yield* watch.touch(seen[0]!.who)
      yield* TestClock.withLive(until(() => reads > before))
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(database({ prefix: "viewers_refused" }), logger)))
  },
  20_000,
)

it.effect(
  "a changed Resource wakes its viewers of steps a few at a time",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { watch, seen } = yield* resting(18)
      // No chart of this server provides it.
      yield* db.sql`INSERT INTO ${db.table("provider_ledgers")}
        (provider_id,chart_name,instance_id,ledger_json,revision) VALUES ('pool','Room','room-18','{}',1)`
      const viewers = yield* wait(
        watch,
        seen.map((each) => ({ ...each, pools: new Map([["pool", "before"]]) })),
      )
      const left = () => viewers.filter((viewer) => viewer.pollUnsafe()).length
      const already: number[] = []
      const wake = watch["wake"].bind(watch)
      watch["wake"] = (waits) => {
        already.push(left())
        wake(waits)
      }
      const checking = yield* Effect.forkScoped(watch["check"])
      yield* passing(Fiber.join(checking), 20)
      expect([...already, left()]).toEqual([0, 4, 8, 12, 16, 18])
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_gently" }))),
  20_000,
)

it.effect(
  "a stalled Resource check wakes its readers and the next batch still runs",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(1001)
      const viewers = yield* wait(
        watch,
        seen.map((each) => ({ ...each, pools: new Map([["missing", "before"]]) })),
      )
      let checks = 0
      const pass = yield* watch["check"].pipe(
        answering((statement) => (++checks === 1 ? Effect.never : Effect.succeed(statement))),
        Effect.forkScoped,
      )
      yield* TestClock.withLive(until(() => checks === 1))
      yield* TestClock.adjust(6001)
      expect(viewers[998]!.pollUnsafe()).toBeUndefined()
      yield* watch.touch(seen[999]!.who)
      yield* Fiber.join(viewers[999]!)
      yield* passing(Fiber.join(pass), 500)
      yield* Effect.forEach(viewers, Fiber.join)
      expect(checks).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_checked" }))),
  20_000,
)

it.live(
  "the server looks at everybody again 20 ms after it has an answer, and not sooner",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(1)
      const viewers = yield* wait(watch, seen)
      // Leave out the first look at those who have just begun to wait.
      watch["sooner"].clear()
      const times: number[] = []
      yield* watch.run.pipe(
        answering((statement) =>
          Effect.sync(() => {
            times.push(performance.now())
            return statement
          }),
        ),
        Effect.forkScoped,
      )
      yield* until(() => times.length > 5)
      // Node's timers can be early by a part of a millisecond.
      for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThan(19)
      expect(viewers[0]!.pollUnsafe()).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_pace" }))),
  20_000,
)

it.effect(
  "a step makes the server look at once at the viewers of a ledger, and at no other viewer",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(4)
      yield* wait(watch, [
        seen[0]!,
        { ...seen[1]!, pools: new Map([["pool", undefined]]) },
        { ...seen[2]!, pools: new Map([["pool", undefined]]), ledger: true },
        { ...seen[3]!, pools: new Map(), ledger: true },
      ])
      watch["sooner"].clear()
      yield* watch.touch({ chartName: "Room", instanceId: "another" })
      expect(Array.from(watch["sooner"], ({ seen: { who } }) => who.instanceId)).toEqual(["room-3"])
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_apart" }))),
  20_000,
)

it.live(
  "a viewer that is stopped at the moment when it begins to wait leaves nothing behind",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(1)
      // Effect lets others run after each 2,048 operations. Let that be the one
      // right after the viewer has been noted.
      const scheduler = new Scheduler.MixedScheduler()
      let paused = false
      scheduler.shouldYield = () => {
        if (paused || !watch["all"]().length) return false
        paused = true
        return true
      }
      const pools = new Map([["pool", undefined]])
      const viewer = yield* watch
        .changed({ ...seen[0]!, pools, ledger: true })
        .pipe(
          Effect.provideService(Scheduler.Scheduler, scheduler),
          Effect.forkChild({ startImmediately: true }),
        )
      yield* Fiber.interrupt(viewer)
      expect(paused).toBe(true)
      expect([watch["all"]().length, watch["pooled"].size, watch["sooner"].size]).toEqual([0, 0, 0])
    }).pipe(Effect.provide(database({ prefix: "viewers_stopped" }))),
  20_000,
)

it.live(
  "a viewer on another server hears that its machine is parked, although that is not a step",
  () => {
    const { looked, counting } = recorder()
    return Effect.gen(function* () {
      const { there, store } = yield* servers("viewers_parked")
      const { db } = store
      const viewer = yield* Effect.forkScoped(there.awaitTerminal(room.name, id))
      yield* looked
      yield* db.sql`UPDATE ${db.table("heads")} SET status='parked',incident_id='incident'`
      expect(yield* Effect.flip(Fiber.join(viewer))).toMatchObject({
        _tag: "InstanceParked",
        incidentId: "incident",
      })
    }).pipe(Effect.scoped, Effect.provideService(Statement.CurrentTransformer, counting))
  },
  20_000,
)

it.live(
  "a viewer goes on after its server has closed, and reads for itself",
  () => {
    const { asked, counting } = recorder()
    return Effect.gen(function* () {
      const scope = yield* Scope.make()
      const first = Context.get(
        yield* Layer.buildWithScope(server("viewers_closed"), scope),
        Engine.StatechartEngine,
      )
      yield* first.start(room.name, id)
      const heard = yield* follow(ways(first).changes)
      expect(yield* Queue.take(heard)).toBe(1)
      yield* Scope.close(scope, Exit.void)
      asked.length = 0
      yield* until(() => asked.filter(reads).length > 2)
      expect(asked.filter(looks)).toEqual([])
      const second = yield* open("viewers_closed")
      yield* note(second.engine, "hello")
      expect(yield* Queue.take(heard)).toBe(2)
    }).pipe(
      Effect.scoped,
      Effect.provide(database({ prefix: "viewers_closed" })),
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
  },
  20_000,
)

it.live(
  "a viewer also goes on after a server that has closed as soon as it was there",
  () =>
    Effect.gen(function* () {
      const { engine } = yield* open("viewers_brief")
      yield* engine.start(room.name, id)
      const scope = yield* Scope.make()
      const brief = yield* Effect.provideService(open("viewers_brief", reader), Scope.Scope, scope)
      yield* Scope.close(scope, Exit.void)
      const pull = yield* Stream.toPull(ways(brief.engine).changes)
      expect(yield* pull).toEqual([1])
      yield* note(engine, "hello")
      expect(yield* pull).toEqual([2])
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_brief" }))),
  20_000,
)

it.live(
  "a viewer ends with the error of a database that fails, and a new one works once it is back",
  () => {
    const { asked, looked, counting } = recorder()
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(room.name, id)
      asked.length = 0
      const viewers = yield* Effect.forEach(Object.values(ways(engine)), (way) =>
        Effect.forkScoped(Stream.runDrain<number, Engine.Fault, never>(way)),
      )
      yield* until(() => asked.filter(reads).length >= viewers.length)
      yield* looked
      const [heads, away] = [db.table("heads"), db.sql("viewers_away")]
      yield* db.sql`ALTER TABLE ${heads} RENAME TO ${away}`
      for (const viewer of viewers)
        expect(yield* Effect.flip(Fiber.join(viewer))).toMatchObject({ _tag: "StorageError" })
      yield* db.sql`ALTER TABLE ${away} RENAME TO ${heads}`
      const heard = yield* follow(ways(engine).changes)
      expect(yield* Queue.take(heard)).toBe(1)
      yield* note(engine, "hello")
      expect(yield* Queue.take(heard)).toBe(2)
    }).pipe(
      Effect.scoped,
      Effect.provide(alone("viewers_failed")),
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
  },
  20_000,
)

it.live(
  "a viewer notices that its machine was purged, or purged and started again",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      for (const again of [false, true]) {
        const name = "room-" + again
        yield* engine.start(room.name, name)
        for (let i = 0; i < 3; i++) yield* note(engine, "hello", name)
        const pull = yield* Stream.toPull(ways(engine, name).ledger)
        expect(yield* pull).toEqual([4])
        // It does not look before all of this has happened.
        yield* engine.interrupt(room.name, name)
        yield* purge(store.db, room.name, name)
        if (again) {
          yield* engine.start(room.name, name)
          expect(yield* pull).toEqual([1])
        } else expect(yield* Effect.flip(pull)).toMatchObject({ _tag: "InstanceNotStarted" })
      }
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_purged"))),
  20_000,
)

const Text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
class Page extends State.Atomic<Page>()("Page", { text: Text }) {}
class Sheet extends State.Atomic<Sheet>()("Page", { heading: Text }) {}
const page = Statechart.make(Page)
const sheet = Statechart.make(Sheet)

it.live(
  "a viewer on a server of the old release notices that its machine was migrated",
  () => {
    const prefix = "viewers_moved"
    return Effect.gen(function* () {
      const old = yield* open(prefix, reader, page.register())
      yield* Effect.scoped(
        Effect.flatMap(open(prefix, {}, page.register()), ({ engine }) => engine.start(page.name, id)),
      )
      const heard = yield* follow(old.engine.changes(page.name, id))
      expect(yield* Queue.take(heard)).toMatchObject({ cursor: { seq: 1 } })
      const next = yield* open(prefix, { migrationSources: [yield* page.registration()] }, sheet.register())
      const moved = yield* StatechartMigration.migrate({
        instanceId: id,
        declaration: Migration.make({
          from: page,
          to: sheet,
          migrationId: "text-to-heading",
          rejection: Schema.Never,
          migrate: () => sheet.restore({ _tag: "Running", configuration: [new Sheet({ heading: "" })] }),
        }),
      }).pipe(Effect.provideContext(next.context))
      expect(moved._tag).toBe("Migrated")
      expect(yield* Effect.flip(Queue.take(heard))).toMatchObject({ _tag: "CheckpointIncompatible" })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix })))
  },
  20_000,
)

it.live(
  "a viewer notices that its machine was started again by another release, although it is at the same step",
  () => {
    const prefix = "viewers_reborn"
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const old = yield* open(prefix, reader, page.register())
      const pull = yield* Stream.toPull(old.engine.changes(page.name, id))
      yield* Effect.gen(function* () {
        const { engine } = yield* open(prefix, {}, page.register())
        yield* engine.start(page.name, id)
        expect(yield* pull).toMatchObject([{ cursor: { seq: 1 } }])
        yield* engine.interrupt(page.name, id)
        yield* purge(db, page.name, id)
      }).pipe(Effect.scoped)
      yield* (yield* open(prefix, {}, sheet.register())).engine.start(sheet.name, id)
      expect(yield* Effect.flip(pull)).toMatchObject({ _tag: "CheckpointIncompatible" })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix })))
  },
  20_000,
)

/** Each way to follow a machine that uses a pool of another one. */
const screen = View.make(lobby).withView(
  "name",
  lobby.select(
    Query.gen(function* () {
      yield* Lobby
      return "lobby"
    }),
  ),
  { schema: Schema.String, error: Schema.Never },
)
const waiting = Statechart.id("waiting")
const afterwards = { after: { chart: lobby.name, instance: waiting, seq: 2 } }
const showSteps: Record<string, (engine: Engine.Driver) => Stream.Stream<unknown, Engine.Fault>> = {
  changes: (engine) => engine.changes(lobby.name, waiting),
  observeView: (engine) => engine.observeView(screen, waiting, "name"),
  awaitTerminal: (engine) => Stream.fromEffect(engine.awaitTerminal(lobby.name, waiting)),
  "readView for a later step": (engine) =>
    Stream.fromEffect(engine.readView(screen, waiting, "name", afterwards)),
}
const showAll = {
  ...showSteps,
  observeLedger: (engine: Engine.Driver) => engine.observeLedger(lobby.name, waiting),
}

for (const [number, [name, way]] of Object.entries(showAll).entries())
  it.effect(
    name + " notices that the machine of a pool was started again by another release",
    () => {
      const prefix = "viewers_" + number
      const { asked, counting } = recorder()
      return Effect.gen(function* () {
        const { db } = yield* driverStorage
        const old = yield* open(prefix, reader)
        const scope = yield* Scope.make()
        const { engine } = yield* Effect.provideService(open(prefix), Scope.Scope, scope)
        yield* engine.start(room.name, id)
        yield* engine.start(lobby.name, waiting)
        const viewer = yield* Effect.forkScoped(Stream.runDrain(way(old.engine)))
        yield* TestClock.withLive(until(() => asked.some(looks)))
        yield* engine.interrupt(room.name, id)
        yield* TestClock.withLive(purge(db, room.name, id))
        yield* closeServer(scope)
        yield* (yield* open(prefix, {}, later)).engine.start(hall.name, id)
        // The new pool has the same revision, and nothing else tells them apart.
        expect(
          yield* db.sql`SELECT CAST(revision AS TEXT) AS n FROM ${db.table("provider_ledgers")}`,
        ).toEqual([{ n: "1" }])
        expect(yield* passing(Effect.flip(Fiber.join(viewer)))).toMatchObject({
          _tag: "CheckpointIncompatible",
        })
      }).pipe(
        Effect.scoped,
        Effect.provide(database({ prefix })),
        Effect.provideService(Statement.CurrentTransformer, counting),
      )
    },
    20_000,
  )

/** A garden with a pool in summer only. */
const garden = (Chairs: typeof Seat, profile: string) => {
  const rules = Rules.of<typeof Garden>()
  class Garden extends State.Compound<Garden>()("Garden") {
    static states = States.make(() => [Summer, Winter])
  }
  class Summer extends State.Atomic<Summer>()("Summer") {
    static rules = rules(this, ({ on, provide }) => [
      provide(Chairs, { capacity: 2, profile }),
      on(Note, Winter),
    ])
  }
  class Winter extends State.Atomic<Winter>()("Winter") {}
  const chart = Statechart.make(Garden, { accepts: [Note] })
  const access = [chart.resource(Chairs).authorize({ input: () => true })]
  const registration = chart
    .registration(undefined, { access })
    .pipe(Effect.provide(Chairs.toLayer(Chairs.of(lend))))
  return { chart, Garden, Winter, registration }
}

it.effect(
  "a viewer of steps notices that another release migrated a pool, although its machine has the same start",
  () => {
    const prefix = "viewers_season"
    const { asked, counting } = recorder()
    const [first, second] = [garden(Seat, "first"), garden(Bench, "second")]
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const source = yield* first.registration
      const install = (registration: typeof source) =>
        Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(registration))
      const release = Effect.gen(function* () {
        yield* install(source)
        yield* lobby.register(
          { activities: { Sit: () => Effect.never } },
          { slots: { Guests: first.chart.resource(Seat).instance(id) } },
        )
      })
      const old = yield* open(prefix, reader, release)
      const scope = yield* Scope.make()
      const { engine } = yield* Effect.provideService(open(prefix, {}, release), Scope.Scope, scope)
      yield* engine.start(first.chart.name, id)
      yield* engine.send(first.chart.name, id, Note.make({ text: "" }))
      yield* engine.start(lobby.name, waiting)
      const viewer = yield* Effect.forkScoped(Stream.runDrain(old.engine.changes(lobby.name, waiting)))
      yield* TestClock.withLive(until(() => asked.some(looks)))
      yield* closeServer(scope)
      const starts = db.sql`SELECT start_id,manifest_digest FROM ${db.table("heads")} WHERE instance_id=${id}`
      const before = yield* starts
      expect(before).toEqual([{ start_id: expect.any(String), manifest_digest: expect.any(String) }])
      const next = yield* open(
        prefix,
        { migrationSources: [source] },
        Effect.flatMap(second.registration, install),
      )
      const moved = yield* StatechartMigration.migrate({
        instanceId: id,
        declaration: Migration.make({
          from: first.chart,
          to: second.chart,
          migrationId: "chairs",
          rejection: Schema.Never,
          migrate: () =>
            second.chart.restore({
              _tag: "Running",
              configuration: [new second.Garden(), new second.Winter()],
            }),
        }),
      }).pipe(Effect.provideContext(next.context))
      expect(moved._tag).toBe("Migrated")
      // The old pool profile is unreadable even though the state shapes
      // agree. Including the migration in the page must not move the fault.
      for (const limit of [2, 3]) {
        expect(
          yield* Effect.flip(next.engine.timeline(second.chart.name, id, { fromSeq: 1, limit })),
        ).toMatchObject({
          _tag: "CheckpointIncompatible",
          seq: 2,
          artifact: "HistoryBeforeMigration",
        })
      }
      // Without names, both releases save the machine alike.
      expect(yield* starts).toEqual(before)
      expect(yield* passing(Effect.flip(Fiber.join(viewer)))).toMatchObject({
        _tag: "CheckpointIncompatible",
      })
    }).pipe(
      Effect.scoped,
      Effect.provide(database({ prefix })),
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
  },
  20_000,
)

it.effect(
  "a viewer that has read the latest Resource cannot suppress another viewer's reread",
  () =>
    Effect.gen(function* () {
      const { watch, seen } = yield* resting(1)
      const [old, fresh] = yield* wait(watch, [
        { ...seen[0]!, pools: new Map([["missing", "before"]]) },
        { ...seen[0]!, pools: new Map([["missing", undefined]]) },
      ])
      const check = yield* Effect.forkScoped(watch["check"])
      yield* passing(Fiber.join(check), 20)
      yield* Fiber.join(old!)
      expect(fresh!.pollUnsafe()).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "viewers_shared" }))),
  20_000,
)

it.effect(
  "viewers of steps hear that they cannot read a key in a pool, although their server can",
  () => {
    const { asked, counting } = recorder()
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(room.name, id)
      yield* engine.start(lobby.name, waiting)
      const viewers = yield* Effect.forEach(Object.values(showSteps), (way) =>
        Effect.forkScoped(Stream.runDrain(way(engine))).pipe(
          Effect.provideService(Statement.CurrentTransformer, counting),
          Effect.provideService(Principal, "Ann"),
        ),
      )
      yield* TestClock.withLive(until(() => asked.filter(poolLooks).length >= viewers.length))
      yield* engine.start(guest.name, "other")
      expect(yield* engine.snapshot(lobby.name, waiting)).toMatchObject({ seq: 1 })
      expect(
        yield* passing(Effect.forEach(viewers, (viewer) => Effect.flip(Fiber.join(viewer)))),
      ).toMatchObject(viewers.map(() => ({ _tag: "CheckpointIncompatible" })))
    }).pipe(Effect.scoped, Effect.provide(alone("viewers_key")))
  },
  20_000,
)

it.effect(
  "a viewer hears that its own machine cannot keep a key as another release has saved it",
  () => {
    const prefix = "viewers_owner"
    const { asked, counting } = recorder()
    const old = garden(Seat, "first")
    const next = garden(
      seat("first", (words) => Effect.succeed(words.toUpperCase())),
      "first",
    )
    const install = (registration: typeof old.registration) =>
      Effect.flatMap(registration, (source) =>
        Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(source)),
      )
    const release = Effect.andThen(
      install(old.registration),
      guest.register(
        { activities: { Sit: () => Effect.never } },
        { slots: { Guests: old.chart.resource(Seat).instance(id) } },
      ),
    )
    return Effect.gen(function* () {
      const { engine } = yield* open(prefix, {}, release)
      const other = yield* open(prefix, reader, install(next.registration))
      yield* engine.start(old.chart.name, id)
      const viewer = yield* Effect.forkScoped(
        Stream.runDrain(other.engine.changes(next.chart.name, id)),
      ).pipe(Effect.provideService(Statement.CurrentTransformer, counting))
      yield* TestClock.withLive(until(() => asked.some(poolLooks)))
      // The machine of the viewer takes no step.
      yield* engine.start(guest.name, "other")
      expect(yield* passing(Effect.flip(Fiber.join(viewer)))).toMatchObject({
        _tag: "CheckpointIncompatible",
      })
    }).pipe(Effect.scoped, Effect.provide(database({ prefix })))
  },
  20_000,
)

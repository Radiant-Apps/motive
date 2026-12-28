import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import {
  Clock,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
  Result,
  Schedule,
  Schema,
  type Scope,
} from "effect"
import { Sharding, SqlMessageStorage } from "effect/cluster"
import { Digest } from "effect/crypto"
import { Migration, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration,
  StatechartStorage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Soon = Timer.relative("Soon")
const Later = Timer.relative("Later")
const rings = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
class Bell extends State.Atomic<Bell>()("Bell", { rings }) {
  static rules = Rules.of<typeof Bell>()(this, ({ arm, on }) => [
    arm(Soon),
    on(Soon.Done).update(Bell, ({ state }) => ({ rings: state.rings + 1 })),
  ])
}
class Bells extends State.Atomic<Bells>()("Bells", { rings }) {
  static rules = Rules.of<typeof Bells>()(this, ({ arm, on }) => [
    arm(Soon),
    arm(Later),
    on(Soon.Done).update(Bells, ({ state }) => ({ rings: state.rings + 1 })),
    on(Later.Done),
  ])
}
const hour = 3_600_000
const timers = (soon: number) => ({ Soon: () => Effect.succeed(soon) })
const bell = Statechart.make(Bell)
const bells = Statechart.make(Bells)
const one = (soon: number) => bell.register({ timers: timers(soon) })
const two = (soon: number) =>
  bells.register({ timers: { ...timers(soon), Later: () => Effect.succeed(hour) } })
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
const alone = (prefix: string, file?: string, options: Options = {}) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 60_000, ...options }).pipe(
    Layer.provideMerge(database({ prefix }, file)),
  )
/** Wait until every message but an alarm has its answer. */
const allAnswered = (prefix: string) =>
  Effect.flatMap(driverStorage, ({ db }) =>
    until(
      db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
        WHERE kind=0 AND tag<>'Due' AND processed=false`,
      (rows) => !rows.length,
    ),
  )
const messages = (prefix: string) =>
  Effect.flatMap(driverStorage, ({ db }) =>
    Effect.map(db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")} WHERE kind=0`, (rows) => rows.length),
  )

for (const [title, prefix, { name }, register] of [
  ["the alarm of its only timer", "purged_timer", bell, one],
  ["the alarm of several timers", "purged_timers", bells, two],
  ["a wake-up", "purged_wake", bell, one],
] as const)
  it.live(
    `a purged machine does not come back when ${title} arrives late`,
    () => {
      const file = join(mkdtempSync(join(tmpdir(), "motive-purged-")), "db.sqlite")
      const who = { chartName: name, instanceId: "one" }
      const errors: unknown[] = []
      const logger = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Error") errors.push(message)
      })
      const server = <A, E>(
        body: Effect.Effect<A, E, Engine.StatechartEngine | StatechartStorage | Mailbox | Scope.Scope>,
        options?: Options,
      ) =>
        body.pipe(
          Effect.scoped,
          Effect.provide(alone(prefix, file, options).pipe(Layer.provideMerge(Logger.layer([logger])))),
        )
      const answered = allAnswered(prefix)
      const [opening, purged] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
      const onGrant = () => Effect.andThen(Deferred.succeed(opening, undefined), Deferred.await(purged))
      return Effect.gen(function* () {
        yield* server(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* register(hour)
            yield* engine.start(name, "one")
            yield* engine.interrupt(name, "one")
            yield* answered
          }),
        )
        yield* server(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const mailbox = yield* Mailbox
            const store = yield* driverStorage
            const { db } = store
            const alarm = title !== "a wake-up"
            if (alarm)
              yield* db.sql`UPDATE ${db.sql(prefix + "_c_messages")} SET deliver_at=1 WHERE tag='Due'`
            yield* register(100)
            if (!alarm) yield* mailbox.wake(who)
            // The message waits in memory until its machine is open, so the purge comes first.
            yield* Deferred.await(opening).pipe(Effect.timeout("10 seconds"))
            expect(yield* Purge.purgeEndedTree(db, who)).toMatchObject({ purgedInstances: 1 })
            yield* Deferred.succeed(purged, undefined)
            // This one comes after the purge, and after all the others.
            yield* mailbox.wake(who)
            yield* answered
            expect(yield* messages(prefix)).toBe(1)
            expect(yield* store.head(who)).toBeUndefined()
            expect(errors).toEqual([])
            // The ID can be used for a new machine, and its own timer fires.
            yield* engine.start(name, "one")
            const { states } = yield* until(engine.snapshot(name, "one"), (frame) =>
              JSON.stringify(frame.states).includes('"rings":1'),
            )
            expect(JSON.stringify(states)).toContain('"rings":1')
          }),
          { onGrant },
        )
      })
    },
    30_000,
  )

class Room extends State.Atomic<Room>()("Room") {}
const room = Statechart.make(Room)
const Rooms = room.each("Rooms")
class Floor extends State.Atomic<Floor>()("Floor") {
  static rules = Rules.of<typeof Floor>()(this, ({ spawn }) => [
    // As many as a machine takes in one turn.
    spawn(Rooms, () => Array.from({ length: 64 }, (_, i) => "room-" + i)),
  ])
}
const floor = Statechart.make(Floor)

it.live(
  "a machine whose children all stop during its turn leaves no wake-up after a purge",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      const { db } = store
      const sharding = yield* Sharding.Sharding
      const who = { chartName: floor.name, instanceId: "one" }
      const purged = yield* Deferred.make<void>()
      let turn: Fiber.Fiber<unknown, unknown> | undefined
      const claim = store.duties.claim.bind(store.duties)
      vi.spyOn(store.duties, "claim").mockImplementation((...args) =>
        Effect.withFiber((fiber) =>
          Effect.tap(claim(...args), (jobs) =>
            Effect.sync(() => {
              if (jobs.length === 64 && jobs[0]!.kind === "Stop") turn = fiber
            }),
          ),
        ),
      )
      // A wake-up that this turn stores after its claim waits until the purge is over.
      const makeClient = sharding.makeClient.bind(sharding)
      vi.spyOn(sharding, "makeClient").mockImplementation((entity) =>
        Effect.withFiber((fiber) =>
          Effect.flatMap(Effect.serviceOption(db.sql.transactionService), (within) =>
            Effect.andThen(
              fiber === turn && Option.isNone(within) ? Deferred.await(purged) : Effect.void,
              makeClient(entity),
            ),
          ),
        ),
      )
      yield* room.register()
      yield* floor.register()
      yield* engine.start(floor.name, "one")
      yield* until(store.duties.list(who), (rows) => !rows.length)
      yield* allAnswered("purged_batch")
      yield* engine.interrupt(floor.name, "one")
      yield* until(
        db.sql`SELECT 1 FROM ${db.table("heads")} WHERE status IN ('running','unborn')`,
        (rows) => !rows.length,
      )
      expect(turn).toBeDefined()
      expect(yield* until(Effect.result(Purge.purgeEndedTree(db, who)), Result.isSuccess)).toMatchObject({
        success: { purgedInstances: 65 },
      })
      yield* Deferred.succeed(purged, undefined)
      yield* Fiber.await(turn!).pipe(Effect.timeout("10 seconds"))
      yield* allAnswered("purged_batch")
      expect(yield* messages("purged_batch")).toBe(0)
      expect(yield* store.head(who)).toBeUndefined()
    }).pipe(
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
      Effect.provide(alone("purged_batch")),
    ),
  30_000,
)

it.live("a machine that is purged just after its migration gets no wake-up", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const { db } = store
    const who = { chartName: room.name, instanceId: "one" }
    yield* room.register()
    yield* engine.start(room.name, "one")
    yield* allAnswered("purged_migration")
    const declaration = Migration.make({
      from: room,
      to: room,
      migrationId: "end",
      rejection: Schema.Never,
      migrate: () => room.restore({ _tag: "Interrupted", configuration: [] }),
    })
    const commit = store.commitMigration.bind(store)
    vi.spyOn(store, "commitMigration").mockImplementationOnce((...args) =>
      Effect.tap(commit(...args), () => Purge.purgeEndedTree(db, who)),
    )
    yield* StatechartMigration.migrate({ declaration, instanceId: "one" })
    expect(yield* store.head(who)).toBeUndefined()
    expect(yield* messages("purged_migration")).toBe(0)
  }).pipe(
    Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
    Effect.provide(alone("purged_migration")),
  ),
)

if (postgres)
  for (const [title, prefix, replyFirst] of [
    ["a purge waits for a wake-up's reply and removes both", "purged_reply", true],
    ["a reply waits for a purge and finds no wake-up to answer", "purged_request", false],
  ] as const)
    it.live(title, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const { db } = store
        const { sql } = db
        const who = { chartName: room.name, instanceId: "one" }
        yield* room.register()
        yield* engine.start(room.name, "one")
        yield* engine.interrupt(room.name, "one")
        yield* allAnswered(prefix)

        const cluster = yield* SqlMessageStorage.makeEncodedStorage({ prefix: prefix + "_c" }).pipe(
          Effect.provide(Digest.layerWebCrypto),
        )
        const address = {
          entityType: "Statechart/" + room.name,
          entityId: "one",
          shardId: { group: "default", id: 1 },
        }
        const requestId = "1"
        // Keep the runner from answering this one. The earlier replies are already visible.
        yield* cluster.saveEnvelope({
          envelope: { _tag: "Request", requestId, address, tag: "Perform", payload: {}, headers: {} },
          primaryKey: null,
          deliverAt: (yield* Clock.currentTimeMillis) + hour,
        })
        const reply = cluster.saveReply({
          _tag: "WithExit",
          requestId,
          id: "2",
          exit: { _tag: "Success", value: null },
        })
        const purge = Effect.gen(function* () {
          expect(yield* Purge.purgeEndedTree(db, who)).toMatchObject({ purgedInstances: 1 })
        })
        const first = replyFirst ? reply : purge
        const second = replyFirst ? purge : reply
        const locked = yield* Deferred.make<void>()
        const waiting = yield* Deferred.make<number>()
        // Use separate outer transactions so the first keeps its locks and the second
        // cannot retry with a fresh snapshot after Motive's usual lock timeout.
        yield* Effect.all(
          [
            sql.withTransaction(
              Effect.gen(function* () {
                yield* db.readCommitted
                yield* first
                yield* Deferred.succeed(locked, undefined)
                const pid = yield* Deferred.await(waiting)
                yield* sql`SELECT 1 WHERE pg_backend_pid() = ANY(pg_blocking_pids(${pid}))`.pipe(
                  Effect.repeat({ until: (rows) => rows.length > 0 }),
                )
              }),
            ),
            sql.withTransaction(
              Effect.gen(function* () {
                yield* db.readCommitted
                const [row] = yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`
                yield* Deferred.await(locked)
                yield* Deferred.succeed(waiting, row!.pid)
                yield* second
              }),
            ),
          ],
          { concurrency: 2 },
        ).pipe(Effect.timeout("10 seconds"))
        expect(yield* messages(prefix)).toBe(0)
        expect(yield* sql`SELECT 1 FROM ${sql(prefix + "_c_replies")}`).toEqual([])
        expect(yield* store.head(who)).toBeUndefined()
      }).pipe(Effect.provide(alone(prefix))),
    )

// PostgreSQL gives up a wait for a lock after 250 ms, five times. SQLite has no such lock.
if (postgres)
  it.live("alarms wait for a transaction that holds their machine for long", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      const { db } = store
      const held = yield* Deferred.make<void>()
      yield* bell.register({ timers: timers(300) })
      yield* bells.register({ timers: { ...timers(300), Later: () => Effect.succeed(400) } })
      for (const { name } of [bell, bells]) yield* engine.start(name, "one")
      yield* Effect.forkChild(
        db.sql.withTransaction(
          Effect.gen(function* () {
            for (const { name } of [bell, bells])
              yield* store.head({ chartName: name, instanceId: "one" }, "write")
            yield* Deferred.succeed(held, undefined)
            yield* Effect.sleep("3 seconds")
          }),
        ),
      )
      yield* Deferred.await(held)
      // The next scan comes only after a minute.
      yield* until(db.sql`SELECT 1 FROM ${db.table("duties")} WHERE kind='Timer'`, (rows) => !rows.length)
      for (const { name } of [bell, bells])
        expect(JSON.stringify((yield* engine.snapshot(name, "one")).states)).toContain('"rings":1')
    }).pipe(Effect.scoped, Effect.provide(alone("alarm_lock"))),
  )

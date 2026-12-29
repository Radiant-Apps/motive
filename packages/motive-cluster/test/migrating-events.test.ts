import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Duration, Effect, Fiber, Layer, Logger, Option, Schedule, Schema } from "effect"
import { Statement } from "effect/sql"
import { Activity, Migration, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  Births,
  StatechartMigration as SM,
  openFences,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { deliver } from "./other-release.js"

// Two releases of an order and its child. The new one logs in capitals and
// knows one more event.
const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Fresh = Schema.TaggedStruct("Fresh", {})
const Ring = Schema.TaggedStruct("Ring", {})
const Rung = Schema.TaggedStruct("Rung", {})
const log = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
class OldItem extends State.Atomic<OldItem>()("Item", { log }) {
  static rules = Rules.of<typeof OldItem>()(this, ({ on }) => [
    on(Note).update(OldItem, ({ state, event }) => ({ log: state.log + event.text })),
    on(Ring).emit(Rung),
  ])
}
const oldItem = Statechart.make(OldItem, { accepts: [Note, Ring] })
class NewItem extends State.Atomic<NewItem>()("Item", { log }) {
  static rules = Rules.of<typeof NewItem>()(this, ({ on }) => [
    on(Note).update(NewItem, ({ state, event }) => ({ log: state.log + event.text.toUpperCase() })),
  ])
}
const newItem = Statechart.make(NewItem, { accepts: [Note] })
class OldOrder extends State.Atomic<OldOrder>()("Order", { log }) {
  static rules = Rules.of<typeof OldOrder>()(this, ({ on, spawn }) => [
    spawn(oldItem),
    on(Note).update(OldOrder, ({ state, event }) => ({ log: state.log + event.text })),
    on(Ring).emit(Rung),
  ])
}
const oldOrder = Statechart.make(OldOrder, { accepts: [Note, Ring] })
class NewOrder extends State.Atomic<NewOrder>()("Order", { log }) {
  static rules = Rules.of<typeof NewOrder>()(this, ({ on, spawn }) => [
    spawn(newItem),
    on(Note).update(NewOrder, ({ state, event }) => ({ log: state.log + event.text.toUpperCase() })),
    on(Fresh).update(NewOrder, ({ state }) => ({ log: state.log + "!" })),
    on(Ring).emit(Rung),
  ])
}
const newOrder = Statechart.make(NewOrder, { accepts: [Note, Fresh, Ring] })
const root = { chartName: oldOrder.name, instanceId: "one" }

const upgradeItem = (gate: Effect.Effect<void>) =>
  Migration.make({
    from: oldItem,
    to: newItem,
    migrationId: "item-two",
    rejection: Schema.Never,
    migrate: (s) =>
      Effect.andThen(
        gate,
        newItem.restore({
          _tag: "Running",
          configuration: [new NewItem({ log: Option.getOrThrow(s.snapshot.at(OldItem)).log })],
        }),
      ),
  })
/** Upgrade the order and its child. `gate` runs once both are out of reach. */
const upgrade = (gate: Effect.Effect<void> = Effect.void, first = Effect.void) =>
  SM.migrateTree({
    declaration: Migration.make({
      from: oldOrder,
      to: newOrder,
      migrationId: "order-two",
      rejection: Schema.Never,
      migrate: (s) =>
        Effect.andThen(
          gate,
          newOrder.restore({
            _tag: "Running",
            configuration: [new NewOrder({ log: Option.getOrThrow(s.snapshot.at(OldOrder)).log })],
            dispositions: [Migration.retain(Option.getOrThrow(s.child(oldItem)), newItem)],
          }),
        ),
    }),
    rootId: root.instanceId,
    child: () => Option.some(SM.child(upgradeItem(first))),
  })

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean, seconds = 10) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout(Duration.seconds(seconds)),
  )
/** One database, and a runner of one release at a time on it. */
const application = Effect.gen(function* () {
  const logs: string[] = []
  const logger = Logger.layer([
    Logger.make(({ cause, logLevel, message }) => {
      if (logLevel === "Warn" || logLevel === "Error") logs.push(message + " " + Cause.pretty(cause))
    }),
  ])
  const rung: string[] = []
  const emits = { Rung: () => Effect.sync(() => void rung.push("rung")) }
  const old: Registration[] = [
    yield* oldItem.registration({ emits }, version(one)),
    yield* oldOrder.registration({ emits }, version(one)),
  ]
  const current: Registration[] = [
    yield* newItem.registration(undefined, version(two, one)),
    yield* newOrder.registration({ emits }, version(two, one)),
  ]
  const { db, duties, head } = yield* Effect.map(driverStorage, (store) => ({
    db: store.db,
    duties: store.duties,
    head: (who: Target) => Effect.map(store.head(who), (row) => row!),
  }))
  const idle = until(
    db.sql`SELECT 1 FROM ${db.sql(db.prefix + "_c_messages")} WHERE processed=false AND tag='Apply'`,
    (rows) => !rows.length,
  )
  const run = <A, E, R>(charts: Registration[], body: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      for (const chart of charts) yield* engine.register(chart)
      return yield* body
    }).pipe(
      Effect.provide(
        layerSingle({
          clusterPrefix: db.prefix + "_c",
          recoveryIntervalMillis: 50,
          migrationSources: old,
        }).pipe(Layer.provideMerge(logger)),
        { local: true },
      ),
    )
  return {
    db,
    logs,
    rung,
    duties,
    head,
    onOld: <A, E, R>(body: Effect.Effect<A, E, R>) => run(old, body),
    onNew: <A, E, R>(body: Effect.Effect<A, E, R>) => run(current, body),
    start: Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(root.chartName, root.instanceId)
      const [row] = yield* until(
        db.sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
            WHERE chart_name=${oldItem.name} AND seq>0`,
        (rows) => rows.length > 0,
      )
      return { chartName: oldItem.name, instanceId: row!.instance_id }
    }),
    /** Return once the machine has answered. A client of any release can send. */
    post: (who: Target, ...events: object[]) =>
      Effect.gen(function* () {
        for (const raw of events) yield* deliver(who, raw)
        yield* idle
      }),
    held: (who: Target) =>
      Effect.map(duties.list(who), (rows) => rows.filter((row) => row.source === "Held").length),
    /** What the saved machine has logged, whichever release saved it. */
    log: (who: Target) =>
      Effect.map(head(who), (row) => /"log":"([^"]*)"/.exec(row.head_json)?.[1] ?? row.head_json),
  }
})
const note = (text: string) => Note.make({ text })
const dropped = (logs: string[]) => logs.filter((line) => line.includes("Dropped an accepted command"))
const awaited = (who: Target) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    Effect.flip(engine.send(who.chartName, who.instanceId, note("x"))),
  )

for (const ending of ["commits", "fails"] as const)
  it.live(
    "holds events for a tree while its migration runs, and applies them once it " + ending,
    () => {
      const prefix = "moving_" + ending
      return Effect.gen(function* () {
        const app = yield* application
        const item = yield* app.onOld(
          Effect.tap(app.start, (item) =>
            Effect.all([app.post(root, note("a")), app.post(item, note("a"))]),
          ),
        )
        yield* app.onNew(
          Effect.gen(function* () {
            const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
            const gate = Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(go))
            const migration = yield* Effect.forkChild(
              Effect.exit(upgrade(ending === "fails" ? Effect.andThen(gate, Effect.die("no")) : gate)),
            )
            yield* Deferred.await(inside)
            for (const who of [root, item]) {
              yield* app.post(who, note("b"), note("c"))
              expect(yield* app.held(who)).toBe(2)
              // A caller that waits hears of it at once, also behind held events.
              // Only the child has been saved by the new release so far.
              expect(yield* awaited(who)).toMatchObject(
                who === root ? { _tag: "CheckpointIncompatible" } : { operation: "MigrationFenceActive" },
              )
            }
            expect(yield* app.log(root)).toBe("a")
            yield* Deferred.succeed(go, undefined)
            expect((yield* Fiber.join(migration))._tag).toBe(ending === "fails" ? "Failure" : "Success")
            if (ending === "fails") yield* upgrade()
            for (const who of [root, item]) {
              yield* app.post(who, note("d"))
              yield* until(app.held(who), (count) => count === 0)
              expect(yield* app.log(who)).toBe("aBCD")
            }
          }),
        )
        expect(dropped(app.logs)).toEqual([])
      }).pipe(Effect.provide(database({ prefix })))
    },
    30000,
  )

it.live("holds events while a crashed migration keeps its fence, until somebody aborts it", () =>
  Effect.gen(function* () {
    const app = yield* application
    yield* app.onOld(
      Effect.gen(function* () {
        const item = yield* app.start
        yield* app.post(root, note("a"))
        const fence = { target: root, epoch: "crashed", migrationId: "order-two" }
        yield* SM.beginMigrationFence({ ...fence, sourceSeq: (yield* app.head(root)).seq })
        for (const who of [root, item]) {
          yield* app.post(who, note("b"), note("c"))
          // The recovery scan looks at the machine meanwhile.
          yield* Effect.sleep("200 millis")
          expect(yield* app.held(who)).toBe(2)
          // It did not try to apply them. Each try would cost several commits.
          expect((yield* app.duties.list(who)).map((job) => job.attempts)).toEqual([0, 0])
          expect(yield* awaited(who)).toMatchObject({ operation: "MigrationFenceActive" })
        }
        yield* SM.abort({ epoch: "crashed" })
        for (const who of [root, item]) yield* until(app.held(who), (count) => count === 0)
        expect([yield* app.log(root), yield* app.log(item)]).toEqual(["abc", "bc"])
      }),
    )
    expect(dropped(app.logs)).toEqual([])
  }).pipe(Effect.provide(database({ prefix: "crashed" }))),
)

/** Leave work of this chart with its machine, as a runner that stops does. */
const withhold = (app: Effect.Success<typeof application>, ...charts: readonly string[]) => {
  const claim = app.duties.claim.bind(app.duties)
  let on = true
  app.duties.claim = (grant, ...args) =>
    Effect.suspend(() =>
      on && charts.includes(grant.chartName) ? Effect.succeed([]) : claim(grant, ...args),
    )
  return Effect.sync(() => {
    on = false
  })
}

for (const above of ["an incident", "a migration"] as const)
  it.live("delivers what a child already owes while it holds events below " + above, () =>
    Effect.gen(function* () {
      const app = yield* application
      yield* app.onOld(
        Effect.gen(function* () {
          const item = yield* app.start
          const go = withhold(app, item.chartName)
          yield* app.post(item, Ring.make({}))
          const { sql } = app.db
          const heads = app.db.table("heads")
          const parked = (id: string | null) =>
            sql`UPDATE ${heads} SET incident_id=${id},resolving=${id && JSON.stringify(id)}
              WHERE instance_id=${root.instanceId}`
          // A redrive of the parent runs, so the child accepts the event and holds it.
          if (above === "an incident") yield* parked("incident-1")
          else {
            const fence = { target: root, epoch: "crashed", migrationId: "order-two" }
            yield* SM.beginMigrationFence({ ...fence, sourceSeq: (yield* app.head(root)).seq })
          }
          yield* app.post(item, note("a"))
          expect(yield* app.held(item)).toBe(1)
          yield* go
          yield* until(
            Effect.sync(() => app.rung.length),
            (count) => count === 1,
          )
          yield* until(app.duties.list(item), (rows) => rows.length === 1)
          yield* Effect.sleep("200 millis")
          expect((yield* app.duties.list(item)).map((job) => [job.source, job.attempts])).toEqual([
            ["Held", 0],
          ])
          yield* above === "an incident" ? parked(null) : SM.abort({ epoch: "crashed" })
          yield* until(app.held(item), (count) => count === 0)
          expect(yield* app.log(item)).toBe("a")
        }),
      )
    }).pipe(Effect.provide(database({ prefix: "owes_" + above.replace(/\W/g, "") }))),
  )

const Call = Activity.make("Call", { success: Schema.Void, error: Schema.String })
const Later = Retry.make("Later", { version: "1" })
const [firstItem, secondItem] = [oldItem.as("FirstItem"), oldItem.as("SecondItem")]
const [firstCall, secondCall] = [Call.as("FirstCall"), Call.as("SecondCall")]
const shopRules = Rules.of<typeof Shop>()
/** Keeps a child and an Activity. Its two states name them differently. */
class Shop extends State.Compound<Shop>()("Shop", { log }) {
  static states = States.make(() => [First, Second])
  static rules = shopRules(this, ({ on }) => [
    on(Note).update(Shop, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
class First extends State.Atomic<First>()("First") {
  static rules = shopRules(this, ({ spawn, invoke, on }) => [
    spawn(firstItem),
    invoke(firstCall).retry(Later),
    on(firstItem.emits.Rung).update(Shop, ({ target }) => ({ log: target.log + "!" })),
    on(firstCall.Done),
    on(firstCall.Error),
  ])
}
class Second extends State.Atomic<Second>()("Second") {
  static rules = shopRules(this, ({ spawn, invoke, on }) => [
    spawn(secondItem),
    invoke(secondCall).retry(Later),
    on(secondItem.emits.Rung).update(Shop, ({ target }) => ({ log: target.log + "!" })),
    on(secondCall.Done),
    on(secondCall.Error),
  ])
}
const shop = Statechart.make(Shop, { accepts: [Note] })
const store = { chartName: shop.name, instanceId: "one" }
/** Move the kept work to the names of the other state. */
const rename = (to: "first" | "second", gate: Effect.Effect<void>) =>
  SM.migrate({
    instanceId: store.instanceId,
    declaration: Migration.make({
      from: shop,
      to: shop,
      migrationId: "to-" + to,
      rejection: Schema.Never,
      migrate: (s) =>
        Effect.andThen(
          gate,
          shop.restore({
            _tag: "Running",
            configuration: [
              new Shop({ log: Option.getOrThrow(s.snapshot.at(Shop)).log }),
              to === "first" ? new First() : new Second(),
            ],
            dispositions:
              to === "first"
                ? [
                    Migration.retain(Option.getOrThrow(s.child(secondItem)), firstItem),
                    Migration.retain(Option.getOrThrow(s.activity(secondCall)), firstCall),
                  ]
                : [
                    Migration.retain(Option.getOrThrow(s.child(firstItem)), secondItem),
                    Migration.retain(Option.getOrThrow(s.activity(firstCall)), secondCall),
                  ],
          }),
        ),
    }),
  })

it.live("hands over what it holds to a child and an Activity that a migration has renamed", () =>
  Effect.gen(function* () {
    const app = yield* application
    const { sql } = app.db
    const jobs = app.db.table("duties")
    let calls = 0
    yield* app.onOld(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const mailbox = yield* Mailbox
        yield* shop.register({
          activities: { Call: () => Effect.failSync(() => "call " + ++calls) },
          retries: { Later: () => ({ times: 2, schedule: Schedule.spaced("1 hour") }) },
        })
        yield* engine.start(store.chartName, store.instanceId)
        const [born] = yield* until(
          sql<{ instance_id: string }>`SELECT instance_id FROM ${app.db.table("heads")}
            WHERE chart_name=${oldItem.name} AND seq>0`,
          (rows) => rows.length > 0,
        )
        const item = { chartName: oldItem.name, instanceId: born!.instance_id }
        // The second time, the held work has had another name before.
        for (const [round, to] of (["second", "first"] as const).entries()) {
          const [retry] = yield* until(
            sql<{ id: string }>`SELECT id FROM ${jobs} WHERE kind='Retry'`,
            (rows) => rows.length > 0,
          )
          const go = withhold(app, item.chartName)
          yield* app.post(item, Ring.make({}))
          const [inside, open] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          const gate = Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(open))
          const migration = yield* Effect.forkChild(rename(to, gate))
          yield* Deferred.await(inside)
          yield* app.post(store, note("a"))
          // The time of the retry comes.
          yield* sql`UPDATE ${jobs} SET next_deliver_at=0 WHERE id=${retry!.id}`
          yield* mailbox.request(store, { kind: "Due", id: retry!.id })
          yield* go
          // The event, the retry and what the child emitted.
          yield* until(app.held(store), (count) => count === 3)
          yield* app.post(item, note("b"))
          expect(yield* app.held(item)).toBe(1)
          yield* Deferred.succeed(open, undefined)
          yield* Fiber.join(migration)
          for (const who of [store, item]) yield* until(app.held(who), (count) => count === 0)
          expect([yield* app.log(store), yield* app.log(item)]).toEqual([
            "a!".repeat(round + 1),
            "b".repeat(round + 1),
          ])
          yield* until(
            Effect.sync(() => calls),
            (count) => count === round + 2,
          )
        }
      }),
    )
    expect(dropped(app.logs)).toEqual([])
  }).pipe(Effect.provide(database({ prefix: "renamed_line" }))),
)

it.skipIf(postgres)("stops a recovery scan at its limit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      const plans: string[] = []
      const capture = Statement.CurrentTransformer.of((statement) =>
        Effect.sync(() => {
          const [text, values] = statement.compile()
          plans.push(text)
          params = values
          return statement
        }),
      )
      let params: readonly unknown[] = []
      yield* Effect.provideService(duties.live("Order", "", 0), Statement.CurrentTransformer, capture)
      const plan = yield* db.sql.unsafe<{ detail: string }>("EXPLAIN QUERY PLAN " + plans[0], params)
      // Sorting would read every busy machine again for each page.
      expect(plan.map((row) => row.detail).join("; ")).not.toMatch(/B-TREE|CO-ROUTINE|MATERIALIZE/)
    }).pipe(Effect.provide(database({ prefix: "scan" }))),
  ),
)

// Otherwise busy children would keep the migration from the machine above them.
it.runIf(postgres)("holds an event for a child without a lock on its parent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* application
      const { sql } = app.db
      yield* app.onOld(
        Effect.gen(function* () {
          const item = yield* app.start
          const fence = { target: root, epoch: "locked", migrationId: "order-two" }
          yield* SM.beginMigrationFence({ ...fence, sourceSeq: (yield* app.head(root)).seq })
          const [locked, done] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          const migration = yield* Effect.forkChild(
            sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`SELECT 1 FROM ${app.db.table("heads")} WHERE instance_id=${root.instanceId} FOR UPDATE`
                yield* Deferred.succeed(locked, undefined)
                yield* Deferred.await(done)
              }),
            ),
          )
          yield* Deferred.await(locked)
          yield* app.post(item, note("a"))
          expect(yield* app.held(item)).toBe(1)
          yield* Deferred.succeed(done, undefined)
          yield* Fiber.join(migration)
          yield* SM.abort({ epoch: "locked" })
          yield* until(app.held(item), (count) => count === 0)
          expect(yield* app.log(item)).toBe("a")
        }),
      )
      expect(dropped(app.logs)).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "unlocked" }))),
  ),
)

it.live("applies held events in order after a runner crashed with one of them claimed", () =>
  Effect.gen(function* () {
    const app = yield* application
    const { sql } = app.db
    yield* app.onOld(
      Effect.gen(function* () {
        yield* app.start
        const fence = { target: root, epoch: "crashed", migrationId: "order-two" }
        yield* SM.beginMigrationFence({ ...fence, sourceSeq: (yield* app.head(root)).seq })
        yield* app.post(root, note("a"), note("b"))
      }),
    )
    yield* SM.abort({ epoch: "crashed" })
    // The runner had claimed the first one, and nobody else has heard of it.
    const [first] = yield* app.duties.list(root)
    yield* sql`UPDATE ${app.db.table("duties")} SET status='delivering',attempts=1,
      claim_epoch=${(yield* app.head(root)).epoch} WHERE id=${first!.id}`
    yield* app.onOld(
      Effect.gen(function* () {
        yield* app.post(root, note("c"))
        yield* until(app.held(root), (count) => count === 0)
        expect(yield* app.log(root)).toBe("abc")
      }),
    )
    expect(dropped(app.logs)).toEqual([])
  }).pipe(Effect.provide(database({ prefix: "claimed" }))),
)

it.live("holds events for a machine of another release until it is migrated", () =>
  Effect.gen(function* () {
    const app = yield* application
    // The old runner stops before it delivers a notification.
    const claim = app.duties.claim.bind(app.duties)
    let stopped = false
    app.duties.claim = (...args) => Effect.suspend(() => (stopped ? Effect.succeed([]) : claim(...args)))
    const item = yield* app.onOld(
      Effect.tap(app.start, () => {
        stopped = true
        return app.post(root, note("a"), Ring.make({}))
      }),
    )
    yield* app.onNew(
      Effect.gen(function* () {
        for (const who of [root, item]) {
          yield* app.post(who, note("b"), note("c"))
          expect(yield* app.held(who)).toBe(2)
          expect(yield* awaited(who)).toMatchObject({ _tag: "CheckpointIncompatible" })
        }
        // The notification needs no checkpoint, so it does not wait with them.
        stopped = false
        yield* until(
          Effect.sync(() => app.rung.length),
          (count) => count === 1,
        )
        expect(yield* app.held(root)).toBe(2)
        yield* upgrade()
        for (const who of [root, item]) yield* until(app.held(who), (count) => count === 0)
        expect([yield* app.log(root), yield* app.log(item)]).toEqual(["aBC", "BC"])
      }),
    )
    expect(dropped(app.logs)).toEqual([])
  }).pipe(Effect.provide(database({ prefix: "other_old" }))),
)

it.live("keeps an event that an old runner does not know for a machine that was migrated", () =>
  Effect.gen(function* () {
    const app = yield* application
    yield* app.onOld(app.start)
    yield* app.onNew(upgrade())
    // During a rollout the machine can move back to a runner of the old release.
    yield* app.onOld(
      Effect.gen(function* () {
        yield* app.post(root, note("a"), Fresh.make({}), note("b"))
        expect(yield* app.held(root)).toBe(3)
      }),
    )
    yield* app.onNew(
      Effect.gen(function* () {
        yield* until(app.held(root), (count) => count === 0)
        expect(yield* app.log(root)).toBe("A!B")
        expect(dropped(app.logs)).toEqual([])
        // Nobody knows this one, so it waits as well.
        yield* app.post(root, { _tag: "Gone" })
        expect(yield* app.held(root)).toBe(1)
        expect(dropped(app.logs)).toEqual([])
      }),
    )
  }).pipe(Effect.provide(database({ prefix: "other_new" }))),
)

/** Migrate the tree while its child is in the middle of a step. */
const whileChildIsBusy = <A, E, R>(
  app: Effect.Success<typeof application>,
  item: Target,
  meanwhile: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { sql } = app.db
    const [locked, done] = [yield* Deferred.make<number>(), yield* Deferred.make<void>()]
    // A step locks its own machine first and then the ones above it.
    const step = yield* Effect.forkChild(
      sql.withTransaction(
        Effect.gen(function* () {
          const [row] = yield* sql<{
            pid: number
          }>`SELECT pg_backend_pid() AS pid FROM ${app.db.table("heads")}
            WHERE chart_name=${item.chartName} AND instance_id=${item.instanceId} FOR UPDATE`
          yield* Deferred.succeed(locked, row!.pid)
          yield* Deferred.await(done)
          // Another machine can hold this lock for a moment, but the migration
          // would keep it until it gives up waiting for the child.
          yield* sql`SET LOCAL lock_timeout='150ms'`
          yield* Births.lockAbove(app.db, [root])
        }),
      ),
    )
    const blocker = yield* Deferred.await(locked)
    const migration = yield* Effect.forkChild(upgrade())
    yield* until(
      sql`SELECT pid FROM pg_stat_activity WHERE application_name=${app.db.prefix}
      AND ${blocker}=ANY(pg_blocking_pids(pid)) AND query LIKE ${"%" + app.db.prefix + "_heads%FOR UPDATE OF h%"}`,
      (rows) => rows.length > 0,
    )
    yield* meanwhile
    yield* Deferred.succeed(done, undefined)
    yield* Fiber.join(step)
    return yield* Fiber.join(migration)
  })

it.runIf(postgres)("lets a child finish its step while the migration of its tree waits for it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* application
      const item = yield* app.onOld(app.start)
      const result = yield* app.onNew(whileChildIsBusy(app, item, Effect.void))
      expect(result.root._tag).toBe("Migrated")
    }).pipe(Effect.provide(database({ prefix: "upwards" }))),
  ),
)

it.runIf(postgres)("migrates a tree that changes while the migration waits for its lock", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* application
      const item = yield* app.onOld(app.start)
      const store = yield* driverStorage
      const { epoch } = yield* app.head(root)
      // The root moves to another runner. A step would change it as well.
      const move = store.reserve(root)
      const result = yield* app.onNew(whileChildIsBusy(app, item, move))
      expect(result.root._tag).toBe("Migrated")
      expect((yield* app.head(root)).epoch).toBeGreaterThan(epoch)
    }).pipe(Effect.provide(database({ prefix: "busy" }))),
  ),
)

it.live("migrates a tree although another runner takes over one of its machines meanwhile", () =>
  Effect.gen(function* () {
    const app = yield* application
    const item = yield* app.onOld(app.start)
    const store = yield* driverStorage
    const taken: string[] = []
    /** Another runner takes over the machine at this point, but only once. */
    const take = (when: string, who: Target) =>
      Effect.suspend(() => {
        const what = when + " " + who.chartName
        if (taken.includes(what)) return Effect.void
        taken.push(what)
        return Effect.orDie(Effect.asVoid(store.reserve(who)))
      })
    const result = yield* app.onNew(
      Effect.gen(function* () {
        const participant = yield* SM.MigrationParticipant
        return yield* upgrade(take("migrate", root), take("migrate", item)).pipe(
          // All machines are checked before the first one is migrated, a child before its parent.
          Effect.provideService(SM.MigrationParticipant, {
            ...participant,
            check: (read) => Effect.andThen(take("check", root), participant.check?.(read) ?? Effect.void),
          }),
        )
      }),
    )
    expect(taken).toEqual(["check Order", "migrate Item", "migrate Order"])
    expect(result.committed).toHaveLength(2)
  }).pipe(Effect.provide(database({ prefix: "taken" }))),
)

it.live("gives up a tree when a machine changes its runner again and again", () =>
  Effect.gen(function* () {
    const app = yield* application
    const item = yield* app.onOld(app.start)
    const store = yield* driverStorage
    let runs = 0
    // Only the first five times, so that a migration without a limit ends as well.
    const move = Effect.suspend(() =>
      ++runs > 5 ? Effect.void : Effect.orDie(Effect.asVoid(store.reserve(root))),
    )
    yield* app.onNew(
      Effect.gen(function* () {
        const error = yield* Effect.flip(upgrade(move))
        expect(error).toMatchObject({ _tag: "MigrationSourceChanged", ...root })
        expect(runs).toBe(2)
        // The child was upgraded before. Events for the two do not wait any longer.
        expect([(yield* app.head(item)).seq, (yield* app.head(root)).seq]).toEqual([2, 1])
        expect(yield* openFences(store.db, [root, item])).toEqual([])
        expect((yield* upgrade()).committed).toMatchObject([{ ...root, seq: 2 }])
      }),
    )
  }).pipe(Effect.provide(database({ prefix: "moves" }))),
)

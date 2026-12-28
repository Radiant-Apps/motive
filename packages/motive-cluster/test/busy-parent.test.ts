import { describe, expect, it } from "@effect/vitest"
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Schedule,
  Schema,
  SchemaTransformation,
  Scope,
} from "effect"
import type { Sharding } from "effect/cluster"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import {
  Births,
  StatechartMigration as SM,
  StatechartStorage,
  type Database,
  type Target,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { inRequest } from "./host.js"

// An order, its item and a part of that. Each step of the item can be stopped
// halfway, because its timer's binding runs while the step holds its locks.
const Note = Schema.TaggedStruct("Note", {})
const Break = Schema.TaggedStruct("Break", {})
const Broken = Schema.TaggedStruct("Broken", {})
const Observe = Activity.make("Observe", { success: Schema.Never })
const Ring = Schema.TaggedStruct("Ring", {})
const Rang = Schema.TaggedStruct("Rang", {})
const Drop = Schema.TaggedStruct("Drop", {})
const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const pens = Pen.toLayer(
  Pen.of({
    acquire: () => Effect.succeed("pen"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
class Part extends State.Atomic<Part>()("Part", { count }) {
  static rules = Rules.of<typeof Part>()(this, ({ on }) => [
    on(Note).update(Part, ({ state }) => ({ count: state.count + 1 })),
  ])
}
const part = Statechart.make(Part, { accepts: [Note] })
const Bell = Timer.relative("Bell")
const Later = Bell.as("Later")
const itemRules = Rules.of<typeof Item>()
class Item extends State.Compound<Item>()("Item", { count }) {
  static states = States.make(() => [Even, Odd])
  static rules = itemRules(this, ({ spawn }) => [spawn(part)])
}
class Even extends State.Atomic<Even>()("Even") {
  static rules = itemRules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done),
    on(Note, Odd).update(Item, ({ target }) => ({ count: target.count + 1 })),
  ])
}
class Odd extends State.Atomic<Odd>()("Odd") {
  static rules = itemRules(this, ({ arm, on }) => [
    arm(Later),
    on(Later.Done),
    on(Note, Even).update(Item, ({ target }) => ({ count: target.count + 1 })),
  ])
}
const item = Statechart.make(Item, { accepts: [Note] })
const orderRules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order", { count }) {
  static states = States.make(() => [Open, Closed])
  static rules = orderRules(this, ({ on, provide, invoke }) => [
    invoke(Observe),
    provide(Pen),
    on(Note).update(Order, ({ state }) => ({ count: state.count + 1 })),
    on(Break).emit(Broken),
    on(Ring).emit(Rang),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = orderRules(this, ({ on, spawn }) => [spawn(item), on(Drop, Closed)])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const order = Statechart.make(Order, { accepts: [Note, Break, Ring, Drop] })
const root = { chartName: order.name, instanceId: "one" }

// The crane keeps its release while its yard moves to the next one.
const craneRules = Rules.of<typeof Crane>()
class Crane extends State.Compound<Crane>()("Crane") {
  static states = States.make(() => [Down, Up])
}
class Down extends State.Atomic<Down>()("Down") {
  static rules = craneRules(this, ({ on }) => [on(Note, Up)])
}
class Up extends State.Atomic<Up>()("Up") {
  static rules = craneRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const crane = Statechart.make(Crane, { accepts: [Note] })
class OldYard extends State.Atomic<OldYard>()("Yard") {
  static rules = Rules.of<typeof OldYard>()(this, ({ spawn }) => [spawn(crane)])
}
const oldYard = Statechart.make(OldYard)
class NewYard extends State.Atomic<NewYard>()("Yard", { count }) {
  static rules = Rules.of<typeof NewYard>()(this, ({ spawn }) => [spawn(crane)])
}
const newYard = Statechart.make(NewYard)

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout(Duration.seconds(10)),
  )
/** The statements with this text that wait for a lock. Other tests can wait for
 * locks on the same server, so count only this test's own connections. */
const lockWaits = ({ sql, prefix }: Database, text = "") =>
  sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock'
    AND application_name=${prefix} AND query LIKE ${"%" + text + "%"}`
/** Run this in a session of its own, which stays open until the result is run. Close
 * the scope before the pool, which waits for the session if a test has failed. */
const holding = <A, E, R, E2 = never, R2 = never>(
  { sql }: Database,
  body: Effect.Effect<A, E, R>,
  last: Effect.Effect<unknown, E2, R2> = Effect.void,
) =>
  Effect.gen(function* () {
    const [ready, done] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const session = yield* Effect.forkScoped(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* body
          yield* Deferred.succeed(ready, undefined)
          yield* Deferred.await(done)
          yield* last
        }),
      ),
    )
    yield* Deferred.await(ready)
    return () => Effect.andThen(Deferred.succeed(done, undefined), Fiber.join(session))
  })
/** How the chart of the part is registered. */
type Register = (body: Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope | Sharding.Sharding>
const application = Effect.fnUntraced(function* (register: Register = Effect.asVoid) {
  const store = yield* driverStorage
  const engine = yield* Engine.StatechartEngine
  const mailbox = yield* Mailbox
  const { db } = store
  const { sql } = db
  /** While this is set, a step of the item waits for it with all its locks. */
  let gate: { inside: Deferred.Deferred<void>; go: Deferred.Deferred<void> } | undefined
  let tries = 0
  const bell = () =>
    Effect.suspend(() => {
      tries++
      return gate
        ? Effect.andThen(Deferred.succeed(gate.inside, undefined), Deferred.await(gate.go))
        : Effect.void
    }).pipe(Effect.as(3600000))
  yield* register(
    part.register().pipe(Effect.provideService(Engine.StatechartEngine, engine), Effect.orDie),
  )
  yield* item.register({ timers: { Bell: bell } })
  const rang = yield* Deferred.make<void>()
  const broken = yield* Deferred.make<void>()
  yield* order
    .register({
      activities: { Observe: () => Effect.andThen(Deferred.await(broken), Effect.die("broken")) },
      emits: {
        Broken: () => Deferred.succeed(broken, undefined),
        Rang: () => Deferred.succeed(rang, undefined),
      },
    })
    .pipe(Effect.provide(pens))
  yield* engine.start(root.chartName, root.instanceId)
  const child = (chartName: string) =>
    Effect.map(
      until(
        sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
          WHERE chart_name=${chartName} AND seq>0`,
        (rows) => rows.length > 0,
      ),
      ([row]): Target => ({ chartName, instanceId: row!.instance_id }),
    )
  const [middle, leaf] = [yield* child(item.name), yield* child(part.name)]
  const head = (who: Target) => Effect.map(store.head(who), (row) => row!)
  const send = (who: Target, event: object) =>
    Effect.exit(mailbox.request(who, { kind: "Send", raw: event }))
  return {
    db,
    root,
    middle,
    leaf,
    head,
    send,
    holding: <A, E, R>(body: Effect.Effect<A, E, R>) => holding(db, body),
    tries: () => tries,
    rang: Deferred.await(rang).pipe(Effect.timeout("10 seconds")),
    /** Until this many statements with that text wait for a lock. */
    waiting: (text: string, count = 1) => until(lockWaits(db, text), (rows) => rows.length === count),
    /** Stop the item in the middle of a step. The result lets it finish. */
    halfway: Effect.gen(function* () {
      const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      gate = { inside, go }
      const step = yield* Effect.forkChild(send(middle, Note.make({})))
      yield* Deferred.await(inside)
      gate = undefined
      return () => Effect.andThen(Deferred.succeed(go, undefined), Fiber.join(step))
    }),
    /** Read what is saved, without a lock. */
    value: (who: Target) =>
      Effect.map(head(who), (row) => Number(/"count":(\d+)/.exec(row.head_json)?.[1])),
    parked: until(head(root), (row) => row.incident_id !== null),
  }
})
type App = Effect.Success<ReturnType<typeof application>>
/** After 250 ms, Motive gives up waiting for a lock and tries again, so it loses its
 * place in the line. On a slow computer that can happen before a test of the order
 * in this line has sent the next one. */
const patient = (storage: ReturnType<typeof database>) =>
  Layer.effectDiscard(
    Effect.map(driverStorage, ({ db }) =>
      Object.assign(db, {
        setup: Effect.andThen(db.setup, Effect.asVoid(db.sql`SET LOCAL lock_timeout = '5s'`)),
      }),
    ),
  ).pipe(Layer.provideMerge(storage))
const run = <A, E>(
  prefix: string,
  body: (app: App) => Effect.Effect<A, E, Engine.StatechartEngine | StatechartStorage | Scope.Scope>,
  storage = database({ prefix }),
  register?: Register,
) =>
  Effect.flatMap(application(register), body).pipe(
    Effect.scoped,
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
        Layer.provideMerge(storage),
        Layer.provideMerge(Logger.layer([])),
      ),
    ),
  )

// SQLite has one writer at a time.
describe.runIf(postgres)("a machine above busy ones", () => {
  it.live("lets a machine take ordinary steps while one below it is in a step", () =>
    run("beside", (app) =>
      Effect.gen(function* () {
        const finish = yield* app.halfway
        for (const _ of [1, 2, 3])
          expect(Exit.isSuccess(yield* app.send(app.root, Note.make({})))).toBe(true)
        expect(yield* app.value(app.root)).toBe(3)
        // Its other work goes on too.
        yield* app.send(app.root, Ring.make({}))
        yield* app.rang
        expect(yield* app.value(app.middle)).toBe(0)
        expect(Exit.isSuccess(yield* finish())).toBe(true)
        expect(yield* app.value(app.middle)).toBe(1)
        // Neither had to start again.
        expect(app.tries()).toBe(2)
      }),
    ),
  )

  it.live("parks a machine only once the step below it has ended", () =>
    run("park_after", (app) =>
      Effect.gen(function* () {
        const finish = yield* app.halfway
        yield* app.send(app.root, Break.make({}))
        yield* app.waiting("pg_advisory_xact_lock(")
        expect((yield* app.head(app.root)).incident_id).toBeNull()
        expect(Exit.isSuccess(yield* finish())).toBe(true)
        yield* app.parked
        expect(yield* app.value(app.middle)).toBe(1)
        expect(yield* app.send(app.middle, Note.make({}))).toMatchObject(parkedExit)
        expect(yield* app.value(app.middle)).toBe(1)
      }),
    ),
  )
  const parkedExit = { cause: { reasons: [{ error: { _tag: "InstanceParked" } }] } }
  const fencedExit = { cause: { reasons: [{ error: { operation: "MigrationFenceActive" } }] } }

  // With row locks, the part's step would pass the order that waits. At another
  // isolation level it would wait, and then not see what the order has saved. A
  // step that locks the order's row would notice the incident there, but a new
  // migration leaves that row as it is.
  for (const [id, level, where, register] of [
    ["", "read committed", ""],
    ["_rr", "repeatable read", ""],
    // The part must not take over what that request has.
    ["_host", "repeatable read", " and a request registered the chart", inRequest],
  ] as const) {
    /** Let a step of the part wait behind this change of the order. */
    const late = <E>(
      prefix: string,
      change: (app: App) => Effect.Effect<unknown, E, StatechartStorage>,
      refusal: object,
    ) =>
      run(
        prefix + id,
        (app) =>
          Effect.gen(function* () {
            const release = yield* app.holding(Births.lockAbove(app.db, [app.root]))
            const changing = yield* Effect.forkChild(change(app))
            yield* app.waiting("pg_advisory_xact_lock(")
            const step = yield* Effect.forkChild(app.send(app.leaf, Note.make({})))
            yield* app.waiting("pg_advisory_xact_lock_shared(")
            yield* release()
            yield* Fiber.join(changing)
            expect(yield* Fiber.join(step)).toMatchObject(refusal)
            expect(yield* app.value(app.leaf)).toBe(0)
          }),
        patient(
          StatechartStorage.layerPostgres(
            {
              ...pgConfig(),
              applicationName: prefix + id,
              startupParameters: { default_transaction_isolation: level },
            },
            { prefix: prefix + id },
          ),
        ),
        register,
      )
    const at = `where ${level} is the default${where}`
    it.live(`parks a machine before the steps that came after it, ${at}`, () =>
      late("park_before", (app) => app.send(app.root, Break.make({})), parkedExit),
    )
    it.live(`opens a migration before the steps that came after it, ${at}`, () =>
      late(
        "fence_before",
        (app) =>
          Effect.flatMap(app.head(app.root), ({ seq }) =>
            SM.beginMigrationFence({ target: app.root, epoch: "e", migrationId: "m", sourceSeq: seq }),
          ),
        fencedExit,
      ),
    )
  }

  it.live("opens a migration only once the step below its machine has ended", () =>
    run("fence_after", (app) =>
      Effect.gen(function* () {
        const finish = yield* app.halfway
        const { seq } = yield* app.head(app.root)
        const fence = { target: app.root, epoch: "e", migrationId: "m", sourceSeq: seq }
        const opening = yield* Effect.forkChild(SM.beginMigrationFence(fence))
        yield* app.waiting("pg_advisory_xact_lock(")
        expect(yield* app.db.sql`SELECT 1 FROM ${app.db.table("migration_fences")}`).toEqual([])
        expect(Exit.isSuccess(yield* finish())).toBe(true)
        yield* Fiber.join(opening)
        expect(yield* app.send(app.middle, Note.make({}))).toMatchObject(fencedExit)
        expect(yield* app.value(app.middle)).toBe(1)
      }),
    ),
  )

  it.live("ends a machine only once its step has ended, and refuses the next one", () =>
    run("stop_after", (app) =>
      Effect.gen(function* () {
        const finish = yield* app.halfway
        const drop = yield* Effect.forkChild(app.send(app.root, Drop.make({})))
        yield* app.waiting("_ownership")
        expect(Exit.isSuccess(yield* finish())).toBe(true)
        expect(Exit.isSuccess(yield* Fiber.join(drop))).toBe(true)
        yield* until(app.head(app.middle), (row) => row.status === "cancelled")
        expect(yield* app.value(app.middle)).toBe(1)
        expect(yield* app.send(app.leaf, Note.make({}))).toMatchObject({
          cause: { reasons: [{ error: { _tag: "InstanceEnded" } }] },
        })
        expect(yield* app.value(app.leaf)).toBe(0)
      }),
    ),
  )

  // Each step of the part shares a lock on the row that says who owns the item.
  it.live("ends a machine before the steps that came after it further down", () =>
    run(
      "stop_before",
      (app) =>
        Effect.gen(function* () {
          const { sql } = app.db
          const release = yield* app.holding(
            Effect.andThen(
              Births.lockAbove(app.db, [app.root, app.middle]),
              sql`SELECT 1 FROM ${app.db.table("ownership")} WHERE instance_id=${app.middle.instanceId} FOR SHARE`,
            ),
          )
          const drop = yield* Effect.forkChild(app.send(app.root, Drop.make({})))
          yield* app.waiting("pg_advisory_xact_lock(")
          const step = yield* Effect.forkChild(app.send(app.leaf, Note.make({})))
          yield* app.waiting("pg_advisory_xact_lock_shared(")
          yield* release()
          expect(Exit.isSuccess(yield* Fiber.join(drop))).toBe(true)
          expect(yield* Fiber.join(step)).toMatchObject({
            cause: { reasons: [{ error: { _tag: "InstanceEnded" } }] },
          })
          expect(yield* app.value(app.leaf)).toBe(0)
        }),
      patient(database({ prefix: "stop_before" })),
    ),
  )

  // The order has ended the item, and the plant ends the order. Then the item gets its
  // Stop and ends the part. A step of the part can hold the locks of all above it and
  // wait for the row that the item changes, while the plant waits for that step.
  const plantRules = Rules.of<typeof Plant>()
  class Plant extends State.Compound<Plant>()("Plant") {
    static states = States.make(() => [Working, Gone])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = plantRules(this, ({ on, spawn }) => [spawn(order), on(Drop, Gone)])
  }
  class Gone extends State.Atomic<Gone>()("Gone") {}
  const plant = Statechart.make(Plant, { accepts: [Drop] })

  it.live("locks the machines above a child that ends before the ones below it", () =>
    run(
      "stop_order",
      (app) =>
        Effect.gen(function* () {
          const { db } = app
          const { sql } = db
          const engine = yield* Engine.StatechartEngine
          yield* plant.register()
          const top = { chartName: plant.name, instanceId: "one" }
          yield* engine.start(top.chartName, top.instanceId)
          const child = (who: Target, chartName: string) =>
            Effect.map(
              until(
                sql<{ instance_id: string }>`SELECT h.instance_id FROM ${db.table("heads")} AS h
                  JOIN ${db.table("births")} AS b ON b.child_instance=h.instance_id
                  WHERE b.parent_chart=${who.chartName} AND b.parent_instance=${who.instanceId} AND h.seq>0`,
                (rows) => rows.length > 0,
              ),
              ([row]): Target => ({ chartName, instanceId: row!.instance_id }),
            )
          const own = yield* child(top, order.name)
          const middle = yield* child(own, item.name)
          const leaf = yield* child(middle, part.name)
          const row = (table: string, who: Target, lock: string) =>
            sql`SELECT 1 FROM ${db.table(table)} WHERE instance_id=${who.instanceId} ${sql.literal(lock)}`
          const step = yield* holding(
            db,
            Effect.andThen(Births.lockAbove(db, [top, own, middle]), row("ownership", own, "FOR SHARE")),
            row("ownership", leaf, "FOR SHARE NOWAIT"),
          )
          const busy = yield* app.holding(row("heads", middle, "FOR UPDATE"))
          expect(Exit.isSuccess(yield* app.send(own, Drop.make({})))).toBe(true)
          yield* until(lockWaits(db, "_heads"), (rows) => rows.length > 0)
          const drop = yield* Effect.forkChild(app.send(top, Drop.make({})))
          yield* app.waiting("pg_advisory_xact_lock(")
          yield* busy()
          yield* app.waiting("pg_advisory_xact_lock_shared(")
          yield* step()
          expect(Exit.isSuccess(yield* Fiber.join(drop))).toBe(true)
          yield* until(app.head(leaf), (head) => head.status === "cancelled")
        }),
      patient(database({ prefix: "stop_order" })),
    ),
  )

  // Both use the shop's pens. The shop locks them, then ends its worker.
  const Borrow = Activity.make("Borrow", {
    input: Schema.Struct({ pen: Pen.Input }),
    success: Schema.Void,
  })
  class Worker extends State.Atomic<Worker>()("Worker", { count }) {
    static rules = Rules.of<typeof Worker>()(this, ({ on, invoke }) => [
      invoke(Borrow, () => ({ pen: Pen.acquire("one") })),
      on(Borrow.Done),
      on(Borrow.Error),
      on(Note).update(Worker, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  const worker = Statechart.make(Worker, { accepts: [Note] })
  const shopRules = Rules.of<typeof Shop>()
  class Shop extends State.Compound<Shop>()("Shop") {
    static states = States.make(() => [Selling, Shut])
    static rules = shopRules(this, ({ provide }) => [provide(Pen)])
  }
  class Selling extends State.Atomic<Selling>()("Selling") {
    static rules = shopRules(this, ({ on, spawn }) => [spawn(worker), on(Drop, Shut)])
  }
  class Shut extends State.Atomic<Shut>()("Shut") {
    static rules = shopRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
  }
  const shop = Statechart.make(Shop, { accepts: [Drop] })

  it.live("waits for a shared provider before it holds up the machine above", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      const { sql } = db
      const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const borrowed = yield* Deferred.make<void>()
      const hold = Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(go))
      yield* worker.register({
        activities: { Borrow: () => Effect.andThen(Deferred.succeed(borrowed, undefined), Effect.never) },
      })
      yield* shop.register({ timers: { Bell: () => Effect.as(hold, 3600000) } }).pipe(Effect.provide(pens))
      yield* engine.start(shop.name, "one")
      yield* Deferred.await(borrowed)
      const [row] = yield* sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
      WHERE chart_name=${worker.name}`
      const closing = yield* Effect.forkChild(engine.send(shop.name, "one", Drop.make({})))
      yield* Deferred.await(inside)
      const step = yield* Effect.forkChild(
        Effect.flip(engine.send(worker.name, row!.instance_id, Note.make({}))),
      )
      yield* until(lockWaits(db, "provider_ledgers"), (rows) => rows.length > 0)
      // The shop is about to change this row.
      yield* sql`SELECT 1 FROM ${db.table("ownership")} FOR UPDATE NOWAIT`
      yield* Deferred.succeed(go, undefined)
      yield* Fiber.join(closing)
      expect(yield* Fiber.join(step)).toMatchObject({ _tag: "InstanceEnded" })
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "pens_c" }).pipe(Layer.provideMerge(database({ prefix: "pens" }))),
      ),
    ),
  )

  // A rig's step that waits for its dock holds its own row, and the pens it shares.
  let tries = 0
  const Lift = Schema.TaggedStruct("Lift", {
    load: Schema.String.pipe(
      Schema.decodeTo(
        Schema.String,
        SchemaTransformation.transform({
          decode: (load) => {
            tries++
            return load
          },
          encode: (load) => load,
        }),
      ),
    ),
  })
  class Rig extends State.Atomic<Rig>()("Rig", { count }) {
    static rules = Rules.of<typeof Rig>()(this, ({ on, invoke }) => [
      invoke(Borrow, () => ({ pen: Pen.acquire("one") })),
      on(Borrow.Done),
      on(Borrow.Error),
      on(Lift).update(Rig, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  const rig = Statechart.make(Rig, { accepts: [Lift] })
  class OldDock extends State.Atomic<OldDock>()("Dock") {
    static rules = Rules.of<typeof OldDock>()(this, ({ provide, spawn }) => [provide(Pen), spawn(rig)])
  }
  const oldDock = Statechart.make(OldDock)
  class NewDock extends State.Atomic<NewDock>()("Dock", { count }) {
    static rules = Rules.of<typeof NewDock>()(this, ({ provide, spawn }) => [provide(Pen), spawn(rig)])
  }
  const newDock = Statechart.make(NewDock)

  it.live("commits a migration while a step below its machine waits", () => {
    const prefix = "commit_before"
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const [migrating, commit] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const [held, done] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      let borrowed = 0
      const dock = { chartName: oldDock.name, instanceId: "one" }
      const child = yield* rig.registration({
        activities: {
          Borrow: () =>
            Effect.andThen(
              Effect.sync(() => borrowed++),
              Effect.never,
            ),
        },
      })
      const borrowing = (times: number) =>
        until(
          Effect.sync(() => borrowed),
          (n) => n === times,
        )
      const old = yield* oldDock.registration().pipe(Effect.provide(pens))
      const next = yield* newDock.registration().pipe(Effect.provide(pens))
      const upgrade = Migration.make({
        from: oldDock,
        to: newDock,
        migrationId: "dock-two",
        rejection: Schema.Never,
        migrate: (s) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(migrating, undefined)
            yield* Deferred.await(commit)
            return yield* newDock.restore({
              _tag: "Running",
              configuration: [new NewDock({})],
              dispositions: [
                Migration.retain(Option.getOrThrow(s.resourceProvider(Pen)), Pen),
                ...s.resourceGrants.map(({ grant }) =>
                  Migration.retain(Option.getOrThrow(s.resourceGrant(Pen, grant)), Pen),
                ),
                Migration.retain(Option.getOrThrow(s.child(rig)), rig),
              ],
            })
          }),
      })
      const host = (yard: typeof old) =>
        Layer.effectDiscard(
          Effect.flatMap(Engine.StatechartEngine, (engine) =>
            Effect.andThen(engine.register(child), engine.register(yard)),
          ),
        ).pipe(Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", migrationSources: [old] })))
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(dock.chartName, dock.instanceId)
        yield* borrowing(1)
      }).pipe(Effect.provide(host(old)))
      const [row] = yield* sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
        WHERE chart_name=${rig.name}`
      const who = { chartName: rig.name, instanceId: row!.instance_id }
      const waiting = (count: number) => until(lockWaits(db), (rows) => rows.length === count)
      yield* Effect.gen(function* () {
        const mailbox = yield* Mailbox
        // The new server takes both machines over first. That would refuse the
        // migration, and the rig's borrowing would wait in place of its event.
        yield* mailbox.request(dock, { kind: "Start" })
        yield* borrowing(2)
        const migration = yield* Effect.forkChild(SM.migrate({ declaration: upgrade, instanceId: "one" }))
        yield* Deferred.await(migrating)
        // Another step that is under way keeps the migration from its commit.
        const other = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* Births.lockAbove(db, [dock])
              yield* Deferred.succeed(held, undefined)
              yield* Deferred.await(done)
            }),
          ),
        )
        yield* Deferred.await(held)
        yield* Deferred.succeed(commit, undefined)
        yield* waiting(1)
        const step = yield* Effect.forkChild(
          mailbox.request(who, { kind: "Send", raw: { _tag: "Lift", load: "one" } }),
        )
        yield* waiting(2)
        yield* Deferred.succeed(done, undefined)
        yield* Fiber.join(other)
        expect(yield* Fiber.join(migration)).toMatchObject({ _tag: "Migrated" })
        yield* Fiber.join(step)
        // Neither had to give up its locks for the other.
        expect(tries).toBe(1)
      }).pipe(Effect.provide(host(next)))
    }).pipe(Effect.provide(database({ prefix }).pipe(Layer.provideMerge(Logger.layer([])))))
  })

  // The new shed can have pens again, and what an earlier one saved for them is
  // still there. The commit reads that too.
  class OldShed extends State.Atomic<OldShed>()("Shed") {}
  const oldShed = Statechart.make(OldShed)
  const shedRules = Rules.of<typeof NewShed>()
  class NewShed extends State.Compound<NewShed>()("Shed") {
    static states = States.make(() => [Empty, Stocked])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {
    static rules = shedRules(this, ({ on }) => [on(Note, Stocked)])
  }
  class Stocked extends State.Atomic<Stocked>()("Stocked") {
    static rules = shedRules(this, ({ provide }) => [provide(Pen)])
  }
  const newShed = Statechart.make(NewShed, { accepts: [Note] })

  it.live("locks all providers that a migration reads before it holds up the steps below", () => {
    const prefix = "commit_order"
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const [migrating, commit] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const shed = { chartName: oldShed.name, instanceId: "one" }
      const old = yield* oldShed.registration()
      const next = yield* newShed.registration().pipe(Effect.provide(pens))
      const upgrade = Migration.make({
        from: oldShed,
        to: newShed,
        migrationId: "shed-two",
        rejection: Schema.Never,
        migrate: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(migrating, undefined)
            yield* Deferred.await(commit)
            return yield* newShed.restore({
              _tag: "Running",
              configuration: [new NewShed({}), new Empty({})],
              dispositions: [],
            })
          }),
      })
      const host = (yard: typeof old) =>
        Layer.effectDiscard(
          Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(yard)),
        ).pipe(Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", migrationSources: [old] })))
      yield* Effect.flatMap(Engine.StatechartEngine, (engine) =>
        engine.start(shed.chartName, shed.instanceId),
      ).pipe(Effect.provide(host(old)))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ledgers = db.table("provider_ledgers")
        yield* engine.start(newShed.name, "other")
        yield* engine.send(newShed.name, "other", Note.make({}))
        const { program } = next
        const provider = Protocol.providerId(shed, program.mounts[program.providers[0]!]!)
        yield* sql`INSERT INTO ${ledgers}(provider_id,chart_name,instance_id,ledger_json,revision)
          SELECT ${provider},chart_name,${shed.instanceId},ledger_json,revision FROM ${ledgers}`
        yield* (yield* Mailbox).request(shed, { kind: "Start" })
        const migration = yield* Effect.forkChild(SM.migrate({ declaration: upgrade, instanceId: "one" }))
        yield* Deferred.await(migrating)
        // Stop the commit at its first lock. Before that, the migration has read
        // the ledger once without a transaction.
        const begin = yield* holding(
          db,
          sql`SELECT 1 FROM ${db.table("heads")} WHERE instance_id=${shed.instanceId} FOR UPDATE`,
        )
        yield* Deferred.succeed(commit, undefined)
        yield* until(lockWaits(db, "metadata_bytes"), (rows) => rows.length > 0)
        // Like a step below, this holds the ledger and then wants the shed.
        const step = yield* holding(
          db,
          sql`SELECT 1 FROM ${ledgers} WHERE provider_id=${provider} FOR UPDATE`,
          Effect.andThen(sql`SET LOCAL lock_timeout = '100ms'`, Births.lockAbove(db, [shed])),
        )
        yield* begin()
        yield* until(lockWaits(db, "provider_ledgers"), (rows) => rows.length > 0)
        yield* step()
        expect(yield* Fiber.join(migration)).toMatchObject({ _tag: "Migrated" })
      }).pipe(Effect.scoped, Effect.provide(host(next)))
    }).pipe(Effect.provide(database({ prefix }).pipe(Layer.provideMerge(Logger.layer([])))))
  })

  // A step reads how its parent is saved before it looks for a migration.
  it.live("ends a migration only once a step that began below it has ended", () => {
    const prefix = "commit_after"
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const [migrating, commit] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      let paused = false
      const bell = Effect.suspend(() =>
        paused ? Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(go)) : Effect.void,
      )
      const child = yield* crane.registration(
        { timers: { Bell: () => Effect.as(bell, 3600000) } },
        version(one),
      )
      const old = yield* oldYard.registration(undefined, version(one))
      const next = yield* newYard.registration(undefined, version(two, one))
      const upgrade = Migration.make({
        from: oldYard,
        to: newYard,
        migrationId: "yard-two",
        rejection: Schema.Never,
        migrate: (s) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(migrating, undefined)
            yield* Deferred.await(commit)
            return yield* newYard.restore({
              _tag: "Running",
              configuration: [new NewYard({})],
              dispositions: [Migration.retain(Option.getOrThrow(s.child(crane)), crane)],
            })
          }),
      })
      const host = (yard: typeof old) =>
        Layer.effectDiscard(
          Effect.flatMap(Engine.StatechartEngine, (engine) =>
            Effect.andThen(engine.register(child), engine.register(yard)),
          ),
        ).pipe(Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", migrationSources: [old] })))
      const heads = sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
      WHERE chart_name=${crane.name} AND seq>0`
      const who = yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(oldYard.name, "one")
        return (yield* until(heads, (rows) => rows.length > 0))[0]!.instance_id
      }).pipe(Effect.provide(host(old)))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        // The new server takes the yard over first. That would refuse the migration.
        yield* (yield* Mailbox).request({ chartName: newYard.name, instanceId: "one" }, { kind: "Start" })
        const migration = yield* Effect.forkChild(SM.migrate({ declaration: upgrade, instanceId: "one" }))
        yield* Deferred.await(migrating)
        paused = true
        const step = yield* Effect.forkChild(Effect.flip(engine.send(crane.name, who, Note.make({}))))
        yield* Deferred.await(inside)
        yield* Deferred.succeed(commit, undefined)
        yield* until(lockWaits(db, "pg_advisory_xact_lock("), (rows) => rows.length > 0)
        yield* Deferred.succeed(go, undefined)
        expect(yield* Fiber.join(step)).toMatchObject({ operation: "MigrationFenceActive" })
        expect(yield* Fiber.join(migration)).toMatchObject({ _tag: "Migrated" })
      }).pipe(Effect.provide(host(next)))
    }).pipe(Effect.provide(database({ prefix }).pipe(Layer.provideMerge(Logger.layer([])))))
  })

  // A clerk shares the pens of its firm. Its step holds them while it waits.
  const clerkRules = Rules.of<typeof Clerk>()
  class Clerk extends State.Compound<Clerk>()("Clerk") {
    static states = States.make(() => [Idle, Calling])
    static rules = clerkRules(this, ({ invoke, on }) => [
      invoke(Borrow, () => ({ pen: Pen.acquire("one") })),
      on(Borrow.Done),
      on(Borrow.Error),
    ])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = clerkRules(this, ({ on }) => [on(Note, Calling)])
  }
  class Calling extends State.Atomic<Calling>()("Calling") {
    static rules = clerkRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
  }
  const clerk = Statechart.make(Clerk, { accepts: [Note] })
  class Firm extends State.Atomic<Firm>()("Firm") {
    static rules = Rules.of<typeof Firm>()(this, ({ provide, spawn }) => [provide(Pen), spawn(clerk)])
  }
  const firm = Statechart.make(Firm)

  for (const kind of ["sent", "held"] as const)
    it.live(`lets go of all locks when the step of a ${kind} event interrupts itself`, () => {
      const prefix = "interrupts_" + kind
      const logs: unknown[] = []
      const errors = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Error") logs.push(message)
      })
      const steps = Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const { db } = store
        const { sql } = db
        const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const borrowed = yield* Deferred.make<void>()
        let bells = 0
        const interrupts = Effect.andThen(
          Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(go)),
          Effect.interrupt,
        )
        yield* clerk.register({
          activities: { Borrow: () => Effect.andThen(Deferred.succeed(borrowed, undefined), Effect.never) },
          timers: { Bell: () => Effect.suspend(() => (bells++ ? Effect.succeed(3600000) : interrupts)) },
        })
        yield* firm.register().pipe(Effect.provide(pens))
        yield* engine.start(firm.name, "one")
        yield* Deferred.await(borrowed)
        const [row] = yield* sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
          WHERE chart_name=${clerk.name}`
        const { instance_id: instanceId } = row!
        const above = { chartName: firm.name, instanceId: "one" }
        const saved = Effect.map(store.head({ chartName: clerk.name, instanceId }), (row) => row!)
        /** Lock what a step of the clerk holds, with connections of its own. A
         * connection of the engine could still have such a lock, and take it again. */
        const { db: other } = yield* Effect.map(Layer.build(database({ prefix })), (context) =>
          storageDriver(Context.get(context, StatechartStorage).db),
        )
        const locked = Effect.exit(
          other.transaction(
            Effect.gen(function* () {
              yield* other.sql`SELECT 1 FROM ${other.table("heads")} WHERE chart_name=${clerk.name} FOR UPDATE`
              yield* other.sql`SELECT 1 FROM ${other.table("provider_ledgers")} FOR UPDATE`
              yield* other.sql`SELECT 1 FROM ${other.table("ownership")} FOR UPDATE`
              yield* Births.lockBelow(other, above)
            }),
          ),
        )
        const post = engine.send(clerk.name, instanceId, Note.make({}), { discard: true })
        const fence = { target: above, epoch: "e", migrationId: "m" }
        if (kind === "held")
          yield* SM.beginMigrationFence({ ...fence, sourceSeq: (yield* store.head(above))!.seq })
        yield* post
        yield* post
        if (kind === "held") {
          yield* until(
            sql`SELECT 1 FROM ${db.table("duties")} WHERE source='Held'`,
            (rows) => rows.length === 2,
          )
          yield* SM.closeMigrationFence(fence)
        }
        yield* Deferred.await(inside).pipe(Effect.timeout("10 seconds"))
        expect(Exit.isFailure(yield* locked)).toBe(true)
        yield* Deferred.succeed(go, undefined)
        // The first event is lost, and the second one is applied.
        yield* until(saved, (row) => row.head_json.includes("Calling"))
        yield* until(locked, Exit.isSuccess)
        expect(logs).toEqual([["Dropped an accepted command", "Interrupted"]])
        expect(yield* saved).toMatchObject({ incident_id: null, status: "running" })
      })
      return steps.pipe(
        Effect.scoped,
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
            Layer.provideMerge(database({ prefix })),
            Layer.provideMerge(Logger.layer([errors])),
          ),
        ),
      )
    })

  for (const closing of ["registration", "runner"] as const)
    it.live(`frees the machine above and its provider when the ${closing} closes during a step`, () => {
      const prefix = "closing_" + closing
      return Effect.gen(function* () {
        const { db, head } = yield* Effect.map(driverStorage, (s) => ({
          db: s.db,
          head: s.head.bind(s),
        }))
        const { sql } = db
        const [inside, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const inScope = <A, E, R>(body: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const scope = yield* Effect.acquireRelease(Scope.make(), (scope) =>
              Scope.close(scope, Exit.void),
            )
            return { value: yield* Scope.provide(body, scope), close: Scope.close(scope, Exit.void) }
          })
        const runner = inScope(
          Layer.build(
            layerSingle({
              clusterPrefix: prefix + "_c",
              recoveryIntervalMillis: 50,
              shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
            }),
          ),
        )
        const register = (bell: Effect.Effect<number>) =>
          inScope(
            clerk.register({
              activities: { Borrow: () => Effect.never },
              timers: { Bell: () => bell },
            }),
          )
        const above = firm.register().pipe(Effect.provide(pens))
        const saved = Effect.gen(function* () {
          const [row] = yield* sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
            WHERE chart_name=${clerk.name} AND seq>0`
          return row && (yield* head({ chartName: clerk.name, instanceId: row.instance_id }))
        })
        /** Lock what a step of the clerk holds, with connections of its own. A
         * connection of the engine could still have such a lock, and take it again. */
        const { db: other } = yield* Effect.map(Layer.build(database({ prefix })), (context) =>
          storageDriver(Context.get(context, StatechartStorage).db),
        )
        const locked = Effect.exit(
          other.transaction(
            Effect.gen(function* () {
              yield* other.sql`SELECT 1 FROM ${other.table("heads")} WHERE chart_name=${clerk.name} FOR UPDATE`
              yield* other.sql`SELECT 1 FROM ${other.table("provider_ledgers")} FOR UPDATE`
              yield* other.sql`SELECT 1 FROM ${other.table("ownership")} FOR UPDATE`
              yield* Births.lockBelow(other, { chartName: firm.name, instanceId: "one" })
            }),
          ),
        )
        const first = yield* runner
        const registration = yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* above
          const registration = yield* register(
            Deferred.succeed(inside, undefined).pipe(
              Effect.andThen(Deferred.await(go)),
              Effect.andThen(Effect.die("The service has closed")),
            ),
          )
          yield* engine.start(firm.name, "one")
          const row = yield* until(saved, (row) => row !== undefined)
          yield* engine.send(clerk.name, row!.instance_id, Note.make({}), { discard: true })
          yield* Deferred.await(inside)
          return registration
        }).pipe(Effect.provideContext(first.value))
        expect(Exit.isFailure(yield* locked)).toBe(true)
        // The step ends here because its binding fails, or because it is stopped.
        if (closing === "registration")
          yield* Effect.andThen(registration.close, Deferred.succeed(go, undefined))
        else yield* first.close
        yield* until(locked, Exit.isSuccess)
        expect(yield* saved).toMatchObject({ incident_id: null, status: "running" })
        // The next one applies the event.
        const next = closing === "registration" ? first : yield* runner
        yield* Effect.gen(function* () {
          if (closing === "runner") yield* above
          yield* register(Effect.succeed(3600000))
          yield* until(saved, (row) => row!.head_json.includes("Calling"))
        }).pipe(Effect.provideContext(next.value))
        expect(yield* saved).toMatchObject({ incident_id: null, status: "running" })
      }).pipe(
        Effect.scoped,
        Effect.provide(database({ prefix }).pipe(Layer.provideMerge(Logger.layer([])))),
      )
    })
})

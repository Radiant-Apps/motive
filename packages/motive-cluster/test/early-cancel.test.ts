import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  Births,
  Purge,
  StatechartMigration,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import {
  alone,
  borrows,
  clerk,
  Close,
  desk,
  dismiss,
  first,
  office,
  Pen,
  pens,
  regular,
  Rest,
  rollback,
  second,
  team,
  upgrade,
  visitor,
  Write,
  write,
} from "../../motive/test/early-cancel.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"

const root = (chartName: string): Target => ({ chartName, instanceId: "one" })
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
/** Leave the work of these charts in the database, so that no child starts. */
const withhold = Effect.map(driverStorage, ({ duties }) => {
  const claim = duties.claim.bind(duties)
  const held = new Set<string>()
  duties.claim = (grant, ...args) =>
    Effect.suspend(() => (held.has(grant.chartName) ? Effect.succeed([]) : claim(grant, ...args)))
  return held
})
const status = (chartName: string) =>
  Effect.flatMap(driverStorage, ({ db }) =>
    Effect.map(
      db.sql<{ status: string }>`SELECT status FROM ${db.table("heads")} WHERE chart_name=${chartName}`,
      (rows) => rows[0]?.status,
    ),
  )
/** Wait until the clerk has ended and nothing is owed. Then remove the tree. */
const cleared = (chartName: string, purgedInstances: number) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    yield* until(status(clerk.name), (value) => value === "cancelled")
    yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
    const [birth] = yield* db.sql<Births.Birth>`SELECT * FROM ${db.table("births")}
      WHERE child_chart=${clerk.name}`
    expect(yield* engine.snapshot(clerk.name, birth!.child_instance)).toMatchObject({
      _tag: "Cancelled",
      seq: 1,
      configuration: [],
    })
    expect(yield* Purge.purgeEndedTree(db, root(chartName))).toMatchObject({ purgedInstances })
  })
/** A runner that has just started can take the machine over during its migration. */
const taken = {
  while: (error: { readonly _tag: string }) => error._tag === "MigrationSourceChanged",
  schedule: Schedule.spaced("50 millis"),
  times: 20,
}
const runner = (prefix: string, migrationSources: Options["migrationSources"] = []) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, migrationSources })
/** Each phase is one release of the application on the same database. */
const release =
  (prefix: string) =>
  <A, E, R>(phase: Effect.Effect<A, E, R>, migrationSources?: Options["migrationSources"]) =>
    Effect.provide(phase, runner(prefix, migrationSources), { local: true })
it.live("a machine ends before its child that needs a Resource has started", () =>
  Effect.gen(function* () {
    const held = yield* withhold
    yield* first
    const engine = yield* Engine.StatechartEngine
    held.add(desk.name)
    yield* engine.start(desk.name, "one")
    yield* engine.send(desk.name, "one", Close.make({}))
    held.clear()
    yield* cleared(desk.name, 2)
  }).pipe(Effect.provide(runner("early").pipe(Layer.provideMerge(database({ prefix: "early" }))))),
)

it.live("setup that ends after its machine was purged does not bring the machine back", () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>()
    const ends = yield* Deferred.make<void>()
    const stopped = yield* Deferred.make<void>()
    let builds = 0
    yield* clerk.register(
      Effect.suspend(() => {
        if (++builds > 1) return Effect.succeed(write)
        return Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(ends)).pipe(
          Effect.ensuring(Deferred.succeed(stopped, undefined)),
          Effect.uninterruptible,
          Effect.as(write),
        )
      }),
    )
    yield* desk.register().pipe(Effect.provide(pens))
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(desk.name, "one")
    yield* Deferred.await(entered)
    yield* engine.send(desk.name, "one", Close.make({}))
    yield* cleared(desk.name, 2)
    const { sql } = (yield* driverStorage).db
    // One message is enough to load the machine again.
    const messages = sql<{ entity_id: string }>`SELECT DISTINCT entity_id FROM early_late_c_messages
      WHERE entity_type=${"Statechart/" + clerk.name}`
    yield* Deferred.succeed(ends, undefined)
    yield* Deferred.await(stopped)
    // Another desk and its clerk start, which goes through the same queue.
    yield* engine.start(desk.name, "two")
    yield* until(status(clerk.name), (value) => value === "running")
    expect(yield* messages).toHaveLength(1)
    expect(yield* sql`SELECT 1 FROM early_late_heads WHERE chart_name=${clerk.name}`).toHaveLength(1)
  }).pipe(
    Effect.provide(runner("early_late").pipe(Layer.provideMerge(database({ prefix: "early_late" })))),
  ),
)

it.live("a child is cancelled before its own child has started", () =>
  Effect.gen(function* () {
    const held = yield* withhold
    yield* first
    const engine = yield* Engine.StatechartEngine
    held.add(team.name)
    yield* engine.start(office.name, "one")
    yield* until(status(team.name), (value) => value === "running")
    yield* engine.send(office.name, "one", Close.make({}))
    yield* until(status(team.name), (value) => value === "cancelled")
    held.clear()
    yield* cleared(office.name, 3)
  }).pipe(
    Effect.provide(runner("early_deep").pipe(Layer.provideMerge(database({ prefix: "early_deep" })))),
  ),
)

it.live("a migration cancels a child that has not started", () =>
  Effect.gen(function* () {
    const held = yield* withhold
    held.add(desk.name)
    const run = release("early_move")
    yield* run(
      Effect.gen(function* () {
        yield* first
        yield* (yield* Engine.StatechartEngine).start(desk.name, "one")
      }),
    )
    yield* run(
      Effect.gen(function* () {
        yield* second
        const result = yield* StatechartMigration.migrate(dismiss).pipe(Effect.retry(taken))
        expect(result._tag).toBe("Migrated")
        held.clear()
        yield* (yield* Engine.StatechartEngine).interrupt(alone.name, "one")
        yield* cleared(alone.name, 2)
      }),
    )
  }).pipe(Effect.provide(database({ prefix: "early_move" }))),
)

it.live("a borrower that was interrupted before it started can be migrated, and migrated back", () =>
  Effect.gen(function* () {
    const run = release("early_borrower")
    const { db } = yield* driverStorage
    yield* run(
      Effect.gen(function* () {
        yield* visitor.register(write, borrows)
        yield* (yield* Engine.StatechartEngine).interrupt(visitor.name, "one")
      }),
    )
    const ended = { _tag: "Interrupted", configuration: [] }
    yield* run(
      Effect.gen(function* () {
        yield* regular.register(write, borrows)
        const later = yield* StatechartMigration.migrateTree({
          declaration: upgrade,
          rootId: "one",
          child: StatechartMigration.noChildren,
        }).pipe(Effect.retry(taken))
        expect(later.root._tag).toBe("Migrated")
        const engine = yield* Engine.StatechartEngine
        expect(yield* engine.snapshot(regular.name, "one")).toMatchObject({ ...ended, seq: 2 })
      }),
    )
    yield* run(
      Effect.gen(function* () {
        yield* visitor.register(write, borrows)
        const migrate = StatechartMigration.migrate({ declaration: rollback, instanceId: "one" }).pipe(
          Effect.retry(taken),
        )
        expect((yield* migrate)._tag).toBe("Migrated")
        expect((yield* migrate)._tag).toBe("AlreadyMigrated")
        const engine = yield* Engine.StatechartEngine
        expect(yield* engine.snapshot(visitor.name, "one")).toMatchObject({ ...ended, seq: 3 })
      }),
    )
    expect(yield* Purge.purgeEndedTree(db, root(visitor.name))).toMatchObject({ purgedInstances: 1 })
  }).pipe(Effect.provide(database({ prefix: "early_borrower" }))),
)

const Nudge = Schema.TaggedStruct("Nudge", {})
const Ring = Activity.make("Ring", { success: Schema.Void })
class Errand extends State.Compound<Errand>()("Errand") {
  static states = States.make(() => [Going, Gone])
}
class Going extends State.Atomic<Going>()("Going") {
  static rules = Rules.of<typeof Errand>()(this, ({ always }) => [always(Gone)])
}
class Gone extends State.Done<Gone>()("Gone") {}
const errand = Statechart.make(Errand)
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, spawn, on }) => [
    invoke(Ring),
    on(Ring.Done),
    spawn(errand),
    on(errand.Done),
    on(Nudge),
  ])
}
const guest = Statechart.make(Guest, { accepts: [Nudge] })
class Idle extends State.Atomic<Idle>()("Guest") {
  static rules = Rules.of<typeof Idle>()(this, ({ on }) => [on(Nudge)])
}
const idle = Statechart.make(Idle, { accepts: [Nudge] })
const Shared = Pen.slot("Shared")
class Borrower extends State.Atomic<Borrower>()("Guest") {
  static rules = Rules.of<typeof Borrower>()(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })).using(Shared),
    on(Write.Done),
    on(Write.Error),
    on(Nudge),
  ])
}
const borrower = Statechart.make(Borrower, { accepts: [Nudge] })
const emptied = { _tag: "Interrupted", configuration: [] } as const
const clear = Migration.make({
  from: guest,
  to: idle,
  migrationId: "clear",
  rejection: Schema.Never,
  migrate: () => idle.restore(emptied),
})
const borrow = Migration.make({
  from: idle,
  to: borrower,
  migrationId: "borrow",
  rejection: Schema.Never,
  migrate: () => borrower.restore(emptied),
})
it.live(
  "an ended machine settles a send that it still held when its chart began to borrow",
  () =>
    Effect.gen(function* () {
      const run = release("early_queue")
      const store = yield* driverStorage
      const { db, duties } = store
      const { sql } = db
      const target = root(guest.name)
      const jobs = db.table("duties")
      const outcomes = sql`SELECT id FROM ${jobs} WHERE kind='ChildOutcome'`
      const waiting = sql`SELECT id FROM ${jobs} WHERE kind='ChildOutcome' AND source='Held'`
      const held = yield* withhold
      held.add(errand.name)
      let broken = true
      const old = yield* guest.registration({
        activities: {
          Ring: () =>
            Effect.suspend(() =>
              broken
                ? Effect.andThen(
                    Effect.orDie(until(outcomes, (rows) => rows.length > 0)),
                    Effect.die("offline"),
                  )
                : Effect.void,
            ),
        },
      })
      const middle = yield* idle.registration()
      yield* run(
        Effect.gen(function* () {
          yield* errand.register()
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* engine.register(old)
          yield* engine.start(guest.name, "one")
          // The child reports to a parked parent, and its report has to wait.
          const [incident] = yield* until(ops.listParked(guest.name), (rows) => rows.length > 0)
          held.clear()
          yield* until(waiting, (rows) => rows.length > 0)
          yield* sql`UPDATE ${jobs} SET next_deliver_at=9007199254740991 WHERE source='Held'`
          broken = false
          const { incidentId: expectedIncidentId } = incident!
          yield* ops.redriveParked({ target, expectedIncidentId, requestId: "redrive" })
          yield* until(ops.disposition(target, "redrive"), (found) => found?.outcome === "ReplayCommitted")
          // This send waits behind the report.
          yield* engine.send(guest.name, "one", Nudge.make({}), { discard: true })
          yield* until(duties.list(target), (rows) => rows.length === 2)
          yield* engine.interrupt(guest.name, "one")
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* errand.register()
          yield* (yield* Engine.StatechartEngine).register(middle)
          yield* StatechartMigration.migrate({ declaration: clear, instanceId: "one" }).pipe(
            Effect.retry(taken),
          )
        }),
        [old],
      )
      yield* run(
        Effect.gen(function* () {
          yield* errand.register()
          yield* borrower.register(write, borrows)
          yield* StatechartMigration.migrate({ declaration: borrow, instanceId: "one" }).pipe(
            Effect.retry(taken),
          )
          const engine = yield* Engine.StatechartEngine
          const { seq } = yield* engine.snapshot(guest.name, "one")
          expect((yield* duties.list(target)).map((duty) => duty.kind)).toContain("Send")
          yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE source='Held'`
          yield* until(duties.list(target), (rows) => rows.length === 0)
          expect(yield* store.head(target)).toMatchObject({ status: "interrupted", incident_id: null, seq })
        }),
        [middle],
      )
    }).pipe(Effect.provide(database({ prefix: "early_queue" }))),
  20000,
)

const Ink = Resource.make("Ink", { key: Schema.String, resource: Schema.String })
const Stamp = Activity.make("Stamp", { input: Schema.Struct({ ink: Ink.Input }), success: Schema.Void })
class Modern extends State.Atomic<Modern>()("Clerk") {}
class Inked extends State.Atomic<Inked>()("Clerk") {
  static rules = Rules.of<typeof Inked>()(this, ({ invoke, on }) => [
    invoke(Stamp, () => ({ ink: Ink.acquire("black") })),
    on(Stamp.Done),
    on(Stamp.Error),
  ])
}
class Bare extends State.Atomic<Bare>()("Desk") {}
for (const [prefix, what, later] of [
  ["early_none", "no longer needs a Resource", Statechart.make(Modern).registration()],
  [
    "early_other",
    "needs another Resource",
    Statechart.make(Inked).registration({ activities: { Stamp: () => Effect.never } }),
  ],
] as const)
  it.live("a later release, in which the child " + what + ", cancels one that has not started", () =>
    Effect.gen(function* () {
      const held = yield* withhold
      held.add(desk.name)
      const run = release(prefix)
      yield* run(
        Effect.gen(function* () {
          yield* first
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(desk.name, "one")
          yield* engine.send(desk.name, "one", Close.make({}))
        }),
      )
      held.clear()
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(yield* later)
          // Nothing provides the Pen any more.
          yield* Statechart.make(Bare).register()
          yield* cleared(desk.name, 2)
        }),
      )
    }).pipe(Effect.provide(database({ prefix }))),
  )

/** Park the desk as an earlier release did, which could not save the clerk's end. */
const parked = (event: { readonly _tag: "Close" | "Rest" }) =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    yield* first
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const held = yield* withhold
    held.add(desk.name)
    yield* engine.start(desk.name, "one")
    yield* engine.send(desk.name, "one", event)
    const commit = store.commit.bind(store)
    store.commit = (who, change) =>
      who.chartName === clerk.name
        ? Effect.die(new TypeError("ResourceRequirementsNotClosed"))
        : commit(who, change)
    held.clear()
    const [incident] = yield* until(ops.listParked(desk.name), (rows) => rows.length > 0)
    store.commit = commit
    const { target, incidentId, duties } = incident!
    // PostgreSQL can deliver the clerk's start at the same time. It is then listed as deferred.
    expect(duties.filter((duty) => duty.state === "Failed").map((duty) => duty.kind)).toEqual(["Stop"])
    return { engine, ops, request: { target, expectedIncidentId: incidentId, requestId: "resolve" } }
  })

it.live("a running machine that an earlier release parked over such a child goes on when redriven", () =>
  Effect.gen(function* () {
    const { engine, ops, request } = yield* parked(Rest.make({}))
    yield* ops.redriveParked(request)
    yield* until(status(desk.name), (value) => value === "running")
    yield* engine.send(desk.name, "one", Close.make({}))
    yield* cleared(desk.name, 2)
  }).pipe(
    Effect.provide(runner("early_redrive").pipe(Layer.provideMerge(database({ prefix: "early_redrive" })))),
  ),
)

it.live("an interrupt frees a finished machine that an earlier release parked over such a child", () =>
  Effect.gen(function* () {
    const { engine, ops, request } = yield* parked(Close.make({}))
    yield* ops.interruptParked(request)
    yield* until(status(desk.name), (value) => value === "done")
    expect((yield* engine.snapshot(desk.name, "one"))._tag).toBe("Done")
    yield* cleared(desk.name, 2)
  }).pipe(
    Effect.provide(runner("early_free").pipe(Layer.provideMerge(database({ prefix: "early_free" })))),
  ),
)

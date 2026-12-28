import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Engine } from "@radiantops/motive/driver"
import {
  borrows,
  clerk,
  Close,
  desk,
  dismiss,
  first,
  office,
  pens,
  regular,
  rollback,
  second,
  team,
  upgrade,
  visitor,
  write,
} from "../../motive/test/early-cancel.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage, type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

const storage = (namespace: string) =>
  IndexedDbStorage.layer({ database: "early", namespace, indexedDB: new IDBFactory() })
/** Each phase is a new worker on the same database. */
const worker = <A, E, R>(
  phase: Effect.Effect<A, E, R>,
  release = first,
  change: (store: DatabaseService) => Partial<DatabaseService> = () => ({}),
) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const live = BrowserStatechartEngine.layer(Layer.effectDiscard(release), { beforeReady: Effect.void })
    return yield* phase.pipe(
      Effect.provide(live, { local: true }),
      Effect.provideService(IndexedDbStorageService, { ...store, ...change(store) }),
    )
  })
/** Leave the work of this chart in the database, so that no child starts. */
const withhold =
  (chartName: string) =>
  (store: DatabaseService): Partial<DatabaseService> => ({
    claimDuties: (grant, ...args) =>
      grant.chartName === chartName ? Effect.succeed([]) : store.claimDuties(grant, ...args),
  })
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("5 seconds"),
  )
const heads = Effect.flatMap(IndexedDbStorageService, (store) =>
  Effect.gen(function* () {
    const found: Target[] = [
      { chartName: desk.name, instanceId: "one" },
      { chartName: office.name, instanceId: "one" },
    ]
    for (const target of found)
      for (const row of yield* births(store, target))
        if (!found.some((t) => t.instanceId === row.instanceId)) found.push(row)
    return (yield* Effect.forEach(found, store.head)).flatMap((row) => (row ? [row] : []))
  }),
)
const status = (chartName: string) =>
  Effect.map(heads, (rows) => rows.find((row) => row.chartName === chartName)?.status)
/** Wait until the clerk has ended and nothing is owed. */
const cleared = () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* IndexedDbStorageService
    yield* until(status(clerk.name), (value) => value === "cancelled")
    yield* until(
      Effect.flatMap(heads, (rows) => Effect.forEach(rows, store.listDuties)),
      (duties) => !duties.flat().length,
    )
    const child = (yield* heads).find((row) => row.chartName === clerk.name)!
    expect(yield* engine.snapshot(clerk.name, child.instanceId)).toMatchObject({
      _tag: "Cancelled",
      seq: 1,
      configuration: [],
    })
  })
const close = (chartName: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(chartName, "one")
    if (chartName === office.name) yield* until(status(team.name), (value) => value === "running")
    yield* engine.send(chartName, "one", Close.make({}))
    if (chartName === office.name) yield* until(status(team.name), (value) => value === "cancelled")
  })

it.live("a machine ends before its child that needs a Resource has started", () =>
  Effect.gen(function* () {
    yield* worker(close(desk.name), first, withhold(desk.name))
    yield* worker(cleared())
    expect(yield* status(desk.name)).toBe("done")
  }).pipe(Effect.provide(storage("child"))),
)

it.live("a child is cancelled before its own child has started", () =>
  Effect.gen(function* () {
    yield* worker(close(office.name), first, withhold(team.name))
    yield* worker(cleared())
    expect(yield* status(office.name)).toBe("done")
  }).pipe(Effect.provide(storage("grandchild"))),
)

it.live("a migration cancels a child that has not started", () =>
  Effect.gen(function* () {
    const start = Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(desk.name, "one"))
    yield* worker(start, first, withhold(desk.name))
    const result = yield* worker(BrowserMigration.migrate(dismiss), second, withhold(desk.name))
    expect(result._tag).toBe("Migrated")
    yield* worker(cleared(), second)
  }).pipe(Effect.provide(storage("migration"))),
)

it.live("a borrower that was interrupted before it started can be migrated, and migrated back", () =>
  Effect.gen(function* () {
    const ended = { _tag: "Interrupted", configuration: [] }
    yield* worker(
      Effect.flatMap(Engine.StatechartEngine, (engine) => engine.interrupt(visitor.name, "one")),
      visitor.register(write, borrows),
    )
    yield* worker(
      Effect.gen(function* () {
        const later = yield* BrowserMigration.migrateTree({
          declaration: upgrade,
          rootId: "one",
          child: BrowserMigration.noChildren,
        })
        expect(later.root._tag).toBe("Migrated")
        const engine = yield* Engine.StatechartEngine
        expect(yield* engine.snapshot(regular.name, "one")).toMatchObject({ ...ended, seq: 2 })
      }),
      regular.register(write, borrows),
    )
    yield* worker(
      Effect.gen(function* () {
        const migrate = BrowserMigration.migrate({ declaration: rollback, instanceId: "one" })
        expect((yield* migrate)._tag).toBe("Migrated")
        expect((yield* migrate)._tag).toBe("AlreadyMigrated")
        const engine = yield* Engine.StatechartEngine
        expect(yield* engine.snapshot(visitor.name, "one")).toMatchObject({ ...ended, seq: 3 })
      }),
      visitor.register(write, borrows),
    )
  }).pipe(Effect.provide(storage("borrower"))),
)

for (const backlog of [false, true])
  it.live(
    backlog
      ? "a worker that opens after a child was stopped does not run its setup"
      : "a machine stops its child while the setup of the child runs",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const hangs = Effect.andThen(
          clerk.register(Effect.andThen(Deferred.succeed(entered, undefined), Effect.never)),
          desk.register().pipe(Effect.provide(pens)),
        )
        if (backlog) yield* worker(close(desk.name), first, withhold(desk.name))
        yield* worker(
          Effect.gen(function* () {
            if (backlog) return yield* cleared()
            const engine = yield* Engine.StatechartEngine
            yield* engine.start(desk.name, "one")
            yield* Deferred.await(entered)
            // By then the start of the child waits outside of its turn.
            yield* Effect.sleep("100 millis")
            yield* engine.send(desk.name, "one", Close.make({}))
            yield* cleared()
          }),
          hangs,
        )
        expect(Deferred.isDoneUnsafe(entered)).toBe(!backlog)
        expect(yield* status(desk.name)).toBe("done")
      }).pipe(Effect.provide(storage("slow-" + backlog))),
  )

it.live("a machine that an earlier release parked over such a child ends when it is interrupted", () =>
  Effect.gen(function* () {
    yield* worker(close(desk.name), first, withhold(desk.name))
    // The earlier release could not save the child's end.
    const [incident] = yield* worker(
      Effect.flatMap(Engine.StatechartOps, (ops) =>
        until(ops.listParked(desk.name), (rows) => rows.length > 0),
      ),
      first,
      (store) => ({
        commitStep: (input) =>
          input.target.chartName === clerk.name
            ? Effect.die(new TypeError("ResourceRequirementsNotClosed"))
            : store.commitStep(input),
      }),
    )
    expect(incident!.duties).toMatchObject([{ kind: "Stop", state: "Failed" }])
    yield* worker(
      Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        yield* ops.interruptParked({
          target: incident!.target,
          expectedIncidentId: incident!.incidentId,
          requestId: "resolve",
        })
        yield* cleared()
      }),
    )
    expect(yield* status(desk.name)).toBe("done")
  }).pipe(Effect.provide(storage("parked"))),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

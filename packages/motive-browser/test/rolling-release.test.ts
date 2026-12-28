import { legacyIncident } from "./legacy-incident.js"
// An app ships a new release while its machines are saved. Here a release is a
// worker, and each one opens the database that the last one left. The server
// has the same tests.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { vi } from "vitest"
import { Activity, Migration, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  before,
  child,
  one,
  order,
  parent,
  requiresInput,
  Stop,
  two,
  upgradeChild,
  version,
} from "../../motive/test/message-release.js"
import {
  Borrow,
  boss,
  calm,
  calmDown,
  Counted,
  counted,
  Counting,
  Crash,
  evict,
  Finish,
  firstPlace,
  Go,
  here,
  home,
  house,
  keepRoom,
  Leave,
  lodger,
  loop,
  moveRoom,
  narrow,
  nextLodger,
  office,
  orders,
  Pool,
  quiet,
  quietDown,
  renamePlace,
  rollBack,
  room,
  secondPlace,
  tally,
  team,
  there,
  upgradeOffice,
  upgradeOrder,
  upgradeTally,
  upgradeTeam,
  wide,
  worker,
} from "../../motive/test/rolling-release.js"
import {
  BrowserMigration as SM,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  type Target,
} from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"
import { makeLocks, makeSharedWorker } from "./sharedWorkers.js"

const storage = (retention?: number) =>
  IndexedDbStorage.layer({
    database: "rolling",
    namespace: "release",
    indexedDB: new IDBFactory(),
    ...(retention !== undefined && { retention }),
  })
/** Charts whose committed work stays with its sender, as when a worker ends at once. */
const held = new Set<string>()
type Register = Effect.Effect<unknown, { readonly _tag: string }, Engine.StatechartEngine>
const run = <A, E, R>(
  register: Register,
  phase: Effect.Effect<A, E, R>,
  migrationSources: readonly Registration[] = [],
) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const holding = Layer.succeed(IndexedDbStorageService, {
      ...store,
      claimDuties: (grant, ...args) =>
        Effect.suspend(() =>
          held.has(grant.chartName) ? Effect.succeed([]) : store.claimDuties(grant, ...args),
        ),
    })
    return yield* Effect.provide(
      phase,
      BrowserStatechartEngine.layer(Layer.effectDiscard(Effect.orDie(register)), {
        beforeReady: Effect.void,
        migrationSources,
      }).pipe(Layer.provide(holding)),
      { local: true },
    )
  })
const poll = { schedule: Schedule.spaced("10 millis"), times: 300 }
const head = (target: Target, until: (status: string) => boolean) =>
  Effect.flatMap(IndexedDbStorageService, (store) =>
    store.head(target).pipe(Effect.repeat({ ...poll, until: (row) => !!row && until(row.status) })),
  )
const owed = (target: Target) =>
  Effect.flatMap(IndexedDbStorageService, (store) => store.listDuties(target))
const settled = (target: Target) =>
  owed(target).pipe(Effect.repeat({ ...poll, until: (rows) => !rows.length }))
/** The machines of this chart that have started below the root. */
const machines = (root: Target, chartName: string) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const rows = yield* Effect.forEach(yield* births(store, root), store.head)
    return rows.flatMap((row) => (row?.chartName === chartName && row.seq ? [row] : []))
  })
const born = (root: Target, chartName: string) =>
  machines(root, chartName).pipe(
    Effect.repeat({ ...poll, until: (rows) => rows.length > 0 }),
    Effect.map(([row]): Target => ({ chartName, instanceId: row!.instanceId })),
  )
// The worker may take over a machine mid-migration, and a cancelled child may
// return a permit to a pool the migration has read. Both refuse safely.
const settle = <A, E extends { readonly _tag: string; readonly operation?: string }, R>(
  migrate: Effect.Effect<A, E, R>,
  times = 100,
) =>
  Effect.retry(migrate, {
    while: (error) =>
      error._tag === "MigrationSourceChanged" || error.operation === "MigrationProviderChanged",
    schedule: Schedule.spaced("20 millis"),
    times,
  })
const engine = Engine.StatechartEngine
const begin = (target: Target, kid: string) =>
  Effect.gen(function* () {
    yield* (yield* engine).start(target.chartName, target.instanceId)
    return yield* born(target, kid)
  })
const all = (...registrations: readonly Register[]) => Effect.all(registrations, { discard: true })
const tree = (refuse = () => false, times?: number) =>
  SM.migrateTree({
    declaration: upgradeOrder(refuse),
    rootId: order.instanceId,
    child: () => Option.some(SM.child(upgradeChild)),
  }).pipe((upgrade) => settle(upgrade, times))
/** What a reported upgrade leaves behind. The parent then finishes normally. */
const usable = (review: Target) =>
  Effect.gen(function* () {
    for (const target of [order, review])
      expect(JSON.parse((yield* head(target, () => true))!.lineageJson).lineage).toMatchObject(two)
    yield* (yield* engine).send(review.chartName, review.instanceId, { _tag: "Confirm" })
    expect(yield* (yield* engine).awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
      _tag: "Done",
      value: true,
    })
    expect(yield* settled(review)).toEqual([])
  })

it.live("an interrupted tree upgrade finishes after its upgraded child has moved on", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    yield* run(
      second,
      Effect.gen(function* () {
        expect(yield* Effect.flip(tree(() => true))).toEqual({ _tag: "Refused" })
        // The upgraded child finishes. Its event and result wait for the parent.
        yield* (yield* engine).send(child.name, review.instanceId, { _tag: "Confirm" })
        expect(yield* head(review, (status) => status === "done")).toMatchObject({ seq: 3 })
        expect((yield* tree()).committed.map((c) => c.chartName)).toEqual([parent.name])
        expect(yield* (yield* engine).awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
          _tag: "Done",
          value: true,
        })
        expect(yield* settled(review)).toEqual([])
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("a tree upgrade accepts a child that was born on the new release", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    held.add(parent.name)
    yield* run(
      first,
      Effect.flatMap(engine, (e) => e.start(order.chartName, order.instanceId)),
    )
    held.clear()
    yield* run(
      second,
      Effect.gen(function* () {
        const review = yield* born(order, child.name)
        expect((yield* tree()).committed.map((c) => c.chartName)).toEqual([parent.name])
        yield* (yield* engine).send(child.name, review.instanceId, { _tag: "Begin" })
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

/** An order whose child has not started, because the worker ended first. */
const unstarted = (first: Register) =>
  Effect.gen(function* () {
    held.add(order.chartName)
    yield* run(
      first,
      Effect.flatMap(engine, (e) => e.start(order.chartName, order.instanceId)),
    )
    expect(yield* machines(order, child.name)).toEqual([])
  })
const names = (upgrade: ReturnType<typeof tree>) =>
  Effect.map(upgrade, ({ committed }) => committed.map((c) => c.chartName))

it.live("a tree upgrade does not wait for a child that has not started", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    yield* unstarted(first)
    // Each worker ends before the child has started.
    for (const committed of [[parent.name], []])
      yield* run(
        second,
        Effect.gen(function* () {
          expect(yield* names(tree(() => false, 0))).toEqual(committed)
        }),
        old,
      )
    held.clear()
    yield* run(
      second,
      Effect.gen(function* () {
        const review = yield* born(order, child.name)
        expect(yield* names(tree())).toEqual([])
        yield* (yield* engine).send(child.name, review.instanceId, { _tag: "Begin" })
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("a tree upgrade reaches a child that an old worker started below its upgraded parent", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    yield* unstarted(first)
    yield* run(second, tree(), old)
    held.clear()
    // Somebody opens the old build once more.
    const review = yield* run(first, born(order, child.name))
    yield* run(
      second,
      Effect.gen(function* () {
        expect(yield* names(tree())).toEqual([child.name])
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("a child whose saved input the new release cannot read parks only its parent", () =>
  Effect.gen(function* () {
    const { old, first } = yield* orders
    yield* unstarted(first)
    held.clear()
    yield* run(
      all(
        requiresInput.register(undefined, version(two, one)),
        parent.register(undefined, version(two, one)),
      ),
      Effect.gen(function* () {
        expect(yield* names(tree())).toEqual([parent.name])
        expect(yield* head(order, (status) => status === "parked")).toMatchObject({ seq: 2 })
        const [incident] = yield* (yield* Engine.StatechartOps).listParked(order.chartName)
        expect(incident!.duties).toMatchObject([{ kind: "Birth", state: "Failed" }])
        // The worker can still serve the other machines.
        yield* (yield* engine).start(order.chartName, "other")
      }),
      old,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

class Urgent extends State.Atomic<Urgent>()("Review", { reason: Schema.String }) {}
const urgent = Statechart.make(Urgent, {
  input: Schema.String,
  init: ({ input }) => [new Urgent({ reason: input })],
})
const rushRules = Rules.of<typeof Rush>()
class Rush extends State.Atomic<Rush>()("Order") {
  static rules = rushRules(this, ({ spawn }) => [spawn(urgent, () => "new")])
}
const rush = Statechart.make(Rush)
const three = { release: "3", build: "app-3" }
const rushed = {
  _tag: "Running" as const,
  configuration: [new Rush()] as const,
}
const hurry = Migration.make({
  from: parent,
  to: rush,
  migrationId: "order-two",
  rejection: Schema.Never,
  migrate: (s) =>
    rush.restore({
      ...rushed,
      dispositions: [Migration.retain(Option.getOrThrow(s.child(child)), urgent, "second")],
    }),
})
const hurryOn = Migration.make({
  from: rush,
  to: rush,
  migrationId: "order-three",
  rejection: Schema.Never,
  migrate: (s) =>
    rush.restore({
      ...rushed,
      dispositions: [Migration.retain(Option.getOrThrow(s.child(urgent)), urgent)],
    }),
})
const hurryMore = Migration.make({
  from: rush,
  to: rush,
  migrationId: "order-three",
  rejection: Schema.Never,
  migrate: (s) =>
    rush.restore({
      ...rushed,
      dispositions: [Migration.retain(Option.getOrThrow(s.child(urgent)), urgent, "third")],
    }),
})
const rushes = (...releases: Parameters<typeof version>) =>
  all(urgent.register(undefined, version(...releases)), rush.register(undefined, version(...releases)))
/** The order runs on, and its review has started with this input. */
const reviewed = (reason: string) =>
  Effect.gen(function* () {
    const review = yield* born(order, urgent.name)
    expect(yield* (yield* engine).snapshot(urgent.name, review.instanceId)).toMatchObject({
      states: [{ reason }],
    })
    expect(yield* settled(order)).toEqual([])
    expect(yield* head(order, () => true)).toMatchObject({ status: "running", incidentId: null })
  })
const alone = { rootId: order.instanceId, child: SM.noChildren }
for (const [next, reason] of [
  [SM.migrateTree({ ...alone, declaration: hurryOn }), "second"],
  [SM.migrateTree({ ...alone, declaration: hurryMore }), "third"],
] as const)
  it.live(`a child that has not started gets the ${reason} input, which is the last one it was given`, () =>
    Effect.gen(function* () {
      const { old, first } = yield* orders
      yield* unstarted(first)
      // Each of these workers ends before the child has started.
      for (const committed of [[parent.name], []])
        yield* run(
          rushes(two, one),
          Effect.gen(function* () {
            expect(yield* names(settle(SM.migrateTree({ ...alone, declaration: hurry })))).toEqual(
              committed,
            )
          }),
          old,
        )
      const sources = [
        ...old,
        yield* urgent.registration(undefined, version(two, one)),
        yield* rush.registration(undefined, version(two, one)),
      ]
      yield* run(
        rushes(three, two, one),
        Effect.gen(function* () {
          expect(yield* names(settle(next))).toEqual([rush.name])
        }),
        sources,
      )
      held.clear()
      yield* run(rushes(three, two, one), reviewed(reason), sources)
    }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
  )

it.live("a child cannot save a first step from the input that it had before an upgrade", () =>
  Effect.gen(function* () {
    const { old, first } = yield* orders
    yield* unstarted(first)
    yield* run(rushes(two, one), settle(SM.migrateTree({ ...alone, declaration: hurry })), old)
    held.clear()
    const store = yield* IndexedDbStorageService
    const prepared = yield* Deferred.make<string>()
    const upgraded = yield* Deferred.make<void>()
    const slow = Layer.succeed(IndexedDbStorageService, {
      ...store,
      commitStep: (input) =>
        input.target.chartName === urgent.name
          ? Deferred.succeed(prepared, input.headJson).pipe(
              Effect.andThen(Deferred.await(upgraded)),
              Effect.andThen(store.commitStep(input)),
            )
          : store.commitStep(input),
    })
    yield* run(
      rushes(three, two, one),
      Effect.gen(function* () {
        // The child has read its birth, and only has to save its first step.
        expect(yield* Deferred.await(prepared)).toContain("second")
        expect(yield* names(settle(SM.migrateTree({ ...alone, declaration: hurryMore }), 0))).toEqual([
          rush.name,
        ])
        yield* Deferred.succeed(upgraded, undefined)
        yield* reviewed("third")
      }),
      [
        ...old,
        yield* urgent.registration(undefined, version(two, one)),
        yield* rush.registration(undefined, version(two, one)),
      ],
    ).pipe(Effect.provide(slow))
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("an old worker cannot spoil the new input of a child that has not started", () =>
  Effect.gen(function* () {
    const { old, first } = yield* orders
    yield* unstarted(first)
    yield* run(rushes(two, one), settle(SM.migrateTree({ ...alone, declaration: hurry })), old)
    held.clear()
    yield* run(first, Effect.sleep("300 millis"))
    yield* run(rushes(two, one), reviewed("second"), old)
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("a tree upgrade leaves a child alone that finished before its parent heard of it", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    const kid = yield* run(
      all(worker.register(), wide.register()),
      Effect.gen(function* () {
        const kid = yield* begin(boss, worker.name)
        held.add(worker.name)
        yield* (yield* engine).send(worker.name, kid.instanceId, Finish.make({}))
        return kid
      }),
    )
    held.clear()
    yield* run(
      all(quiet.register(), calm.register()),
      Effect.gen(function* () {
        const { committed } = yield* SM.migrateTree({
          declaration: calmDown,
          rootId: boss.instanceId,
          child: () => Option.some(SM.child(quietDown)),
        }).pipe(settle)
        expect(committed.map((c) => c.chartName)).toEqual([calm.name])
        expect(yield* (yield* engine).awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
          _tag: "Done",
        })
        expect(yield* settled(kid)).toEqual([])
        expect(yield* settled(boss)).toEqual([])
      }),
      sources,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

class Retired extends State.Atomic<Retired>()("Boss") {}
const retired = Statechart.make(Retired)
const retire = Migration.make({
  from: wide,
  to: retired,
  migrationId: "boss-alone",
  rejection: Schema.Never,
  migrate: (s) =>
    retired.restore({
      _tag: "Running",
      configuration: [new Retired()],
      dispositions: [Migration.cancel(Option.getOrThrow(s.child(worker)))],
    }),
})
it.live("a parent can drop a child that finished before the parent heard of it", () =>
  Effect.gen(function* () {
    const sources = [yield* wide.registration()]
    const kid = yield* run(
      all(worker.register(), wide.register()),
      Effect.gen(function* () {
        const kid = yield* begin(boss, worker.name)
        held.add(worker.name)
        yield* (yield* engine).send(worker.name, kid.instanceId, Finish.make({}))
        return kid
      }),
    )
    const upgrade = SM.migrateTree({
      declaration: retire,
      rootId: boss.instanceId,
      child: () => Option.some(SM.child(quietDown)),
    }).pipe(settle)
    // No registration here can read the child. It has ended, so none has to.
    yield* run(
      all(quiet.register(), retired.register()),
      Effect.gen(function* () {
        expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([retired.name])
        // Nothing of the child is left that a later upgrade could trip over.
        expect((yield* upgrade).committed).toEqual([])
        held.clear()
        expect(yield* settled(kid)).toEqual([])
        expect(yield* head(kid, () => true)).toMatchObject({ status: "done", incidentId: null })
        expect(yield* head(boss, () => true)).toMatchObject({ status: "running", incidentId: null, seq: 2 })
      }),
      sources,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("a parent can drop a child that has not started", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    held.add(boss.chartName)
    yield* run(
      all(worker.register(), wide.register()),
      Effect.flatMap(engine, (e) => e.start(boss.chartName, boss.instanceId)),
    )
    const upgrade = SM.migrateTree({
      declaration: retire,
      rootId: boss.instanceId,
      child: SM.noChildren,
    }).pipe(settle)
    yield* run(
      all(quiet.register(), retired.register()),
      Effect.gen(function* () {
        expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([retired.name])
        expect((yield* upgrade).committed).toEqual([])
        held.clear()
        expect(yield* settled(boss)).toEqual([])
        expect(yield* machines(boss, worker.name)).toMatchObject([{ status: "cancelled" }])
        expect(yield* head(boss, () => true)).toMatchObject({ status: "running", incidentId: null, seq: 2 })
      }),
      sources,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live("an upgrade refuses to drop a child that still runs", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    const kid = yield* run(all(worker.register(), wide.register()), begin(boss, worker.name))
    const upgrade = SM.migrate({
      declaration: retire,
      instanceId: boss.instanceId,
      // An app can cancel the children itself. This one only says so.
      cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled" as const, birth }),
    })
    yield* run(
      all(worker.register(), retired.register()),
      Effect.gen(function* () {
        expect(yield* Effect.flip(upgrade)).toMatchObject({ _tag: "ChildMigrationAcknowledgementMismatch" })
        expect(yield* head(kid, () => true)).toMatchObject({ status: "running" })
        expect(yield* head(boss, () => true)).toMatchObject({ status: "running", seq: 1 })
      }),
      sources,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("an upgrade does not keep a child that an earlier one has cancelled", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    const kid = yield* run(all(worker.register(), wide.register()), begin(boss, worker.name))
    const store = yield* IndexedDbStorageService
    // The worker ends after the child is cancelled and before the parent is saved.
    const last = { ...store.migration!, commitMigration: () => Effect.die("closed") }
    yield* Effect.exit(
      run(
        all(worker.register(), retired.register()),
        SM.migrateTree({ declaration: retire, rootId: boss.instanceId, child: SM.noChildren }),
        sources,
      ),
    ).pipe(Effect.provideService(IndexedDbStorageService, { ...store, migration: last }))
    expect(yield* head(kid, () => true)).toMatchObject({ status: "cancelled" })
    // The next release would wait for it.
    const keep = SM.migrateTree({
      declaration: calmDown,
      rootId: boss.instanceId,
      child: () => Option.some(SM.child(quietDown)),
    }).pipe(settle)
    expect(yield* run(all(quiet.register(), calm.register()), Effect.flip(keep), sources)).toMatchObject({
      _tag: "ChildMigrationAcknowledgementMismatch",
    })
    expect(yield* head(boss, () => true)).toMatchObject({ status: "running", seq: 1 })
  }).pipe(Effect.provide(storage())),
)

for (const steps of [0, 1])
  it.live(
    "a retried tree upgrade upgrades a child again that was rolled back and then took " + steps + " steps",
    () =>
      Effect.gen(function* () {
        const { old, first, second } = yield* orders
        const review = yield* run(first, begin(order, child.name))
        yield* run(second, Effect.flip(tree(() => true)), old)
        yield* run(
          first,
          Effect.gen(function* () {
            const epoch = "roll-back"
            yield* SM.beginMigrationFence({ target: order, sourceSeq: 1, migrationId: epoch, epoch })
            yield* SM.migrate({
              declaration: rollBack,
              instanceId: review.instanceId,
              migrationEpoch: epoch,
            })
            yield* SM.closeMigrationFence({ target: order, epoch })
            if (steps) yield* (yield* engine).send(before.name, review.instanceId, { _tag: "Begin" })
          }),
          [yield* child.registration({}, version(two, one))],
        )
        yield* run(
          second,
          Effect.gen(function* () {
            expect((yield* tree()).committed.map((c) => c.chartName)).toEqual([child.name, parent.name])
            yield* usable(review)
          }),
          old,
        )
      }).pipe(Effect.provide(storage())),
  )

it.live("a tree upgrade finds the old child of a parent that was upgraded alone", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    yield* run(
      second,
      Effect.gen(function* () {
        const declaration = upgradeOrder(() => false)
        const alone = yield* SM.migrate({ declaration, instanceId: order.instanceId })
        for (const committed of [[child.name], []]) {
          const result = yield* tree()
          expect(result.committed.map((c) => c.chartName)).toEqual(committed)
          expect(result.root).toEqual({ ...alone, _tag: "AlreadyMigrated" })
        }
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("a tree upgrade finds the release that saved a machine among several with the same chart", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    const between = version({ release: "1.1", build: "app-1.1" }, one)
    const later = [
      yield* before.registration(loop, between),
      yield* parent.registration(undefined, between),
    ]
    yield* run(
      second,
      Effect.gen(function* () {
        expect((yield* tree()).committed.map((c) => c.chartName)).toEqual([child.name, parent.name])
        yield* usable(review)
      }),
      [...later, ...old],
    )
  }).pipe(Effect.provide(storage())),
)

it.live("a tree upgrade names what is missing if the app does not pass its old registrations", () =>
  Effect.gen(function* () {
    const { first, second } = yield* orders
    yield* run(first, begin(order, child.name))
    expect(yield* run(second, Effect.flip(tree()))).toMatchObject({
      _tag: "CheckpointIncompatible",
      artifact: expect.stringContaining("migrationSources"),
    })
    const { receipts } = yield* (yield* IndexedDbStorageService).migration!.family(order)
    expect(receipts).toEqual([])
  }).pipe(Effect.provide(storage())),
)

it.live("an upgrade at a later start asks for a version if the releases have none", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    const kid = yield* run(all(worker.register(), wide.register()), begin(boss, worker.name))
    const upgrade = SM.migrateTree({
      declaration: calmDown,
      rootId: boss.instanceId,
      child: () => Option.some(SM.child(quietDown)),
    }).pipe(settle)
    const next = all(quiet.register(), calm.register())
    yield* run(
      next,
      Effect.gen(function* () {
        expect((yield* upgrade).committed).toHaveLength(2)
        yield* (yield* engine).send(quiet.name, kid.instanceId, Go.make({}))
        yield* settled(kid)
      }),
      sources,
    )
    expect(yield* run(next, Effect.flip(upgrade), sources)).toMatchObject({
      _tag: "CheckpointIncompatible",
      artifact: expect.stringContaining("Give every release a version with lineage"),
    })
  }).pipe(Effect.provide(storage())),
)

it.live("upgrading one machine again says that it is already upgraded", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    yield* run(first, begin(order, child.name))
    const alone = SM.migrate({
      declaration: upgradeOrder(() => false),
      instanceId: order.instanceId,
    }).pipe(settle)
    yield* run(
      second,
      Effect.gen(function* () {
        expect(yield* alone).toMatchObject({ _tag: "Migrated", seq: 2 })
        yield* (yield* engine).send(order.chartName, order.instanceId, { _tag: "Poke" })
        expect(yield* Effect.flip(alone)).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: expect.stringContaining("Use migrateTree"),
        })
      }),
      // Listing the current release too must not make it an old one.
      [...old, yield* parent.registration(undefined, version(two, one))],
    )
  }).pipe(Effect.provide(storage())),
)

it.live("an upgrade at every start does not fail because an upgraded machine is parked", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    yield* run(second, tree(), old)
    const store = yield* IndexedDbStorageService
    const { epoch } = yield* store.reserve(review)
    const { seq } = (yield* store.head(review))!
    yield* store.commitPark({
      target: review,
      epoch,
      duties: [],
      incident: { ...review, incidentId: "incident", seq, occurredAt: 0, causeJson: "[]" },
    })
    yield* run(
      second,
      Effect.gen(function* () {
        expect(yield* tree()).toMatchObject({ root: { _tag: "AlreadyMigrated" }, committed: [] })
        expect(yield* head(review, () => true)).toMatchObject({ status: "parked" })
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("a tree upgrade refuses while a lost worker still has the parent reserved", () =>
  Effect.gen(function* () {
    const { old, second } = yield* orders
    const review = yield* run(
      all(before.register(loop, version(one)), parent.register(undefined, version(two, one))),
      begin(order, child.name),
    )
    yield* run(
      second,
      Effect.gen(function* () {
        // The worker ends after the child commits and before it frees the parent.
        const [migrationId, sourceSeq] = ["order-two", 1]
        const epoch = SM.deriveEpoch({ root: order, migrationId, sourceSeq })
        yield* SM.beginMigrationFence({ target: order, sourceSeq, migrationId, epoch })
        yield* SM.migrate({
          declaration: upgradeChild,
          instanceId: review.instanceId,
          migrationEpoch: epoch,
        })
        for (let n = 0; n < 2; n++)
          expect(yield* Effect.flip(tree())).toMatchObject({ _tag: "MigrationFenceActive" })
        expect(yield* SM.recoverOrphaned({ beforeMs: Date.now() + 1 })).toEqual([epoch])
        expect(yield* tree()).toMatchObject({ root: { _tag: "AlreadyMigrated" }, committed: [] })
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("a new worker removes the reservations of one that ended during an upgrade", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    const [migrationId, sourceSeq] = ["order-two", 1]
    const epoch = SM.deriveEpoch({ root: order, migrationId, sourceSeq })
    yield* run(second, SM.beginMigrationFence({ target: order, sourceSeq, migrationId, epoch }), old)
    yield* run(
      second,
      Effect.gen(function* () {
        expect((yield* tree()).committed.map((c) => c.chartName)).toEqual([child.name, parent.name])
        yield* usable(review)
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

// Both releases save these machines alike, so only receipts and births can tell.
// The first step of a new attempt says when it was born, if steps are saved.
for (const [retention, name] of [
  [undefined, "keeps the attempt that replaced it"],
  [0, "refuses the attempt that replaced it if no step is saved"],
] as const)
  it.live("a tree upgrade without versions reaches a child it left out, and " + name, () =>
    Effect.gen(function* () {
      const who = { chartName: office.name, instanceId: "office" }
      const upgrade = (refuse: boolean, every = true) =>
        SM.migrateTree({
          declaration: upgradeOffice(refuse),
          rootId: who.instanceId,
          child: (c) =>
            c.chartName === team.name
              ? Option.some(SM.child(upgradeTeam))
              : every
                ? Option.some(SM.child(upgradeTally))
                : Option.none(),
        })
      const count = ({ chartName, instanceId }: Target) =>
        Effect.flatMap(engine, (e) =>
          Effect.map(e.snapshot(chartName, instanceId), (s) => s.states[1] as Counting),
        )
      yield* run(
        all(
          tally.register(),
          team.register({
            retries: { Again: () => ({ times: 3, schedule: Schedule.spaced("20 millis") }) },
          }),
          office.register(),
        ),
        Effect.gen(function* () {
          const first = yield* begin(who, tally.name)
          expect(yield* Effect.flip(upgrade(true, false))).toMatchObject({ _tag: "Refused" })
          expect(yield* count(first)).toMatchObject({ count: 0 })
          expect(yield* Effect.flip(upgrade(true))).toMatchObject({ _tag: "Refused" })
          expect(yield* count(first)).toMatchObject({ count: 100 })
          yield* (yield* engine).send(first.chartName, first.instanceId, Crash.make({}))
          const second = (yield* machines(who, tally.name).pipe(
            Effect.repeat({ ...poll, until: (rows) => rows.length > 1 }),
          )).find((row) => row.instanceId !== first.instanceId)!
          if (retention === 0)
            expect(yield* Effect.flip(upgrade(false))).toMatchObject({
              _tag: "ChildMigrationAcknowledgementMismatch",
              instanceId: second.instanceId,
            })
          else
            for (const committed of [[office.name], []])
              expect((yield* upgrade(false)).committed.map((c) => c.chartName)).toEqual(committed)
          expect(yield* count(second)).toMatchObject({ count: 0 })
        }),
      )
    }).pipe(Effect.provide(storage(retention))),
  )

for (const [name, mine, other, value] of [
  ["wants one more event", narrow.register(), wide.register(), { alpha: 1, beta: 0 }],
  ["wants one event less", wide.register(), narrow.register(), { alpha: 1, beta: 1 }],
] as const)
  it.live(
    "a parent gets exactly the events it saved a subscription to when a release that " +
      name +
      " is rolled back",
    () =>
      Effect.gen(function* () {
        const kid = yield* run(all(worker.register(), mine), begin(boss, worker.name))
        yield* run(
          all(worker.register(), other),
          Effect.flatMap(engine, (e) => e.send(worker.name, kid.instanceId, Go.make({}))),
        )
        yield* run(
          all(worker.register(), mine),
          Effect.gen(function* () {
            yield* settled(kid)
            yield* (yield* engine).send(worker.name, kid.instanceId, Finish.make({}))
            expect(yield* (yield* engine).awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
              _tag: "Done",
              value,
            })
          }),
        )
      }).pipe(Effect.provide(storage())),
  )

it.live("a waiting event that the new release removed does not block the ones behind it", () =>
  Effect.gen(function* () {
    const sources = [yield* worker.registration(), yield* wide.registration()]
    const kid = yield* run(
      all(worker.register(), wide.register()),
      Effect.gen(function* () {
        const kid = yield* begin(boss, worker.name)
        held.add(worker.name)
        yield* (yield* engine).send(worker.name, kid.instanceId, Go.make({}))
        return kid
      }),
    )
    expect((yield* owed(kid)).map((duty) => duty.kind)).toEqual(["ChildEmit", "ChildEmit"])
    yield* run(
      all(quiet.register(), calm.register()),
      Effect.gen(function* () {
        yield* SM.migrateTree({
          declaration: calmDown,
          rootId: boss.instanceId,
          child: () => Option.some(SM.child(quietDown)),
        })
        held.clear()
        yield* (yield* engine).send(quiet.name, kid.instanceId, Finish.make({}))
        expect(yield* (yield* engine).awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
          _tag: "Done",
          value: { alpha: 1, beta: 0 },
        })
      }),
      sources,
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
)

it.live(
  "a child finishes on a release that renamed its place in a parent still waiting for its upgrade",
  () =>
    Effect.gen(function* () {
      const sources = [yield* firstPlace.registration()]
      const kid = yield* run(all(worker.register(), firstPlace.register()), begin(boss, worker.name))
      yield* run(
        all(worker.register(), secondPlace.register()),
        Effect.gen(function* () {
          yield* (yield* engine).send(worker.name, kid.instanceId, Finish.make({}))
          expect(yield* head(kid, (status) => status !== "running")).toMatchObject({ status: "done" })
          yield* SM.migrateTree({
            declaration: renamePlace,
            rootId: boss.instanceId,
            child: SM.noChildren,
          }).pipe(settle)
          expect(yield* (yield* engine).awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
            _tag: "Done",
          })
        }),
        sources,
      )
    }).pipe(Effect.provide(storage())),
)

it.live("work that was renamed and then retried can be upgraded again", () =>
  Effect.gen(function* () {
    const runs = yield* Deferred.make<void>()
    let calls = 0
    const bind = {
      activities: {
        Fetch: () =>
          Effect.suspend(() =>
            ++calls === 2
              ? Effect.fail("offline")
              : Effect.andThen(Deferred.succeed(runs, undefined), Effect.never),
          ),
      },
      retries: { Again: () => ({ times: 1, schedule: Schedule.spaced("20 millis") }) },
    }
    const three = { release: "3", build: "app-3" }
    const old = [
      yield* here.registration(bind, version(one)),
      yield* there.registration(bind, version(two, one)),
    ]
    const last = yield* there.registration(bind, version(three, one, two))
    const install = (registration: Registration) =>
      all(
        tally.register(),
        Effect.flatMap(engine, (e) => e.register(registration)),
      )
    const crash = (kid: Target) =>
      Effect.flatMap(engine, (e) => e.send(kid.chartName, kid.instanceId, Crash.make({})))
    const kid = yield* run(install(old[0]!), Effect.tap(begin(room, tally.name), Deferred.await(runs)))
    const upgrade = (declaration: typeof moveRoom | typeof keepRoom) =>
      SM.migrateTree({
        declaration: declaration as typeof keepRoom,
        rootId: room.instanceId,
        child: SM.noChildren,
      }).pipe(settle)
    const next = yield* run(
      install(old[1]!),
      Effect.gen(function* () {
        yield* upgrade(moveRoom)
        yield* crash(kid)
        return (yield* machines(room, tally.name).pipe(
          Effect.repeat({ ...poll, until: (rows) => rows.length > 1 && calls > 2 }),
        )).find((row) => row.instanceId !== kid.instanceId)!
      }),
      old,
    )
    yield* run(
      install(last),
      Effect.gen(function* () {
        expect((yield* upgrade(keepRoom)).committed.map((c) => c.chartName)).toEqual([there.name])
        yield* crash(next)
        yield* settled(next)
        expect((yield* (yield* engine).snapshot(room.chartName, room.instanceId)).states).toMatchObject([
          { crashed: 1 },
        ])
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("an upgraded parent stops a child that an earlier release saved", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    yield* run(
      second,
      Effect.gen(function* () {
        yield* SM.migrate({ declaration: upgradeOrder(() => false), instanceId: order.instanceId })
        yield* (yield* engine).send(order.chartName, order.instanceId, Stop.make({}))
        expect(yield* head(review, (status) => status === "cancelled")).toMatchObject({
          status: "cancelled",
        })
        expect(yield* settled(order)).toEqual([])
        expect(yield* settled(review)).toEqual([])
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

it.live("interrupting a machine saved by an earlier release ends the child below it too", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    const review = yield* run(first, begin(order, child.name))
    yield* run(
      second,
      Effect.gen(function* () {
        for (let n = 0; n < 2; n++)
          expect(yield* (yield* engine).interrupt(order.chartName, order.instanceId)).toMatchObject({
            _tag: "Interrupted",
            seq: 2,
          })
        expect(
          yield* Effect.flip((yield* engine).snapshot(order.chartName, order.instanceId)),
        ).toMatchObject({ _tag: "CheckpointIncompatible", phase: "Read" })
        expect(yield* head(review, (status) => status !== "running")).toMatchObject({ status: "cancelled" })
        expect(yield* settled(order)).toEqual([])
        expect(yield* settled(review)).toEqual([])
      }),
      old,
    )
  }).pipe(Effect.provide(storage())),
)

for (const [name, sources] of [
  ["", true],
  [", even if no registration of its release is left", false],
] as const)
  it.live("a machine of an earlier release that has ended takes what its child still sent" + name, () =>
    Effect.gen(function* () {
      const old = [yield* wide.registration()]
      const kid = yield* run(all(worker.register(), wide.register()), begin(boss, worker.name))
      const next = all(worker.register(), narrow.register())
      // The old parent cannot take these yet.
      yield* run(
        next,
        Effect.gen(function* () {
          yield* (yield* engine).send(worker.name, kid.instanceId, Go.make({}))
          yield* (yield* engine).send(worker.name, kid.instanceId, Finish.make({}))
          yield* head(kid, (status) => status === "done")
          expect((yield* owed(kid)).map((duty) => duty.kind)).toEqual([
            "ChildEmit",
            "ChildEmit",
            "ChildOutcome",
          ])
          held.add(worker.name)
          yield* (yield* engine).interrupt(boss.chartName, boss.instanceId)
        }),
        old,
      )
      held.clear()
      yield* run(
        next,
        Effect.gen(function* () {
          expect(yield* settled(kid)).toEqual([])
          expect(yield* head(boss, () => true)).toMatchObject({ status: "interrupted", incidentId: null })
        }),
        sources ? old : [],
      )
    }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => held.clear()))),
  )

it.live("a tab can interrupt a machine saved by an earlier release", () =>
  Effect.gen(function* () {
    const { old, first, second } = yield* orders
    yield* run(first, begin(order, child.name))
    const locks = makeLocks()
    const service = yield* IndexedDbStorageService
    const resident = yield* makeSharedWorker(locks, (host) =>
      BrowserStatechartEngine.runResident(
        BrowserStatechartEngine.layer(Layer.effectDiscard(Effect.orDie(second)), {
          beforeReady: Effect.void,
          migrationSources: old,
        }).pipe(Layer.provide(Layer.succeed(IndexedDbStorageService, service))),
        { ...host, lockName: "app" },
      ),
    )
    vi.stubGlobal("navigator", { locks: locks.owner().locks })
    yield* Effect.gen(function* () {
      const tab = yield* engine
      yield* tab.declare(parent)
      expect(yield* tab.interrupt(order.chartName, order.instanceId)).toMatchObject({
        _tag: "Interrupted",
      })
    }).pipe(
      Effect.provide(
        BrowserStatechartClient.layerResident({
          workerUrl: "/worker.js",
          workerName: "app",
          workerFactory: resident.open,
        }),
      ),
    )
  }).pipe(Effect.provide(storage()), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
)

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = Rules.of<typeof Archive>()(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
  ])
}
const archive = Statechart.make(Archive)
it.live("what an ended machine of an earlier release kept still expires", () =>
  Effect.gen(function* () {
    const expired = yield* Deferred.make<void>()
    const files = File.toLayer(
      File.of({
        acquire: () => Effect.succeed("text"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed("same"),
        abandon: () => Effect.void,
        settle: ({ _tag }) => (_tag === "Expire" ? Deferred.succeed(expired, undefined) : Effect.void),
      }),
    )
    const release = (current: typeof one) =>
      Effect.gen(function* () {
        const handlers = {
          activities: { Save: () => Effect.succeed({ key: "text" }) },
          timers: { Ttl: () => 1000 },
        }
        const { manifest } = yield* archive.registration(handlers)
        const { id } = manifest.mounts.find((m) => m.kind === "Provider")!
        const { lineage } = version(current)
        return yield* archive.registration(handlers, {
          lineage: { ...lineage, providers: { [id]: "1" } },
        })
      }).pipe(Effect.provide(files))
    const [old, next] = [yield* release(one), yield* release(two)]
    const install = (registration: Registration) => Effect.flatMap(engine, (e) => e.register(registration))
    const who = { chartName: archive.name, instanceId: "archive" }
    yield* run(
      install(old),
      Effect.gen(function* () {
        yield* (yield* engine).start(who.chartName, who.instanceId)
        yield* owed(who).pipe(
          Effect.repeat({ ...poll, until: (rows) => rows.length === 1 && rows[0]!.kind === "Expiry" }),
        )
      }),
    )
    yield* run(
      install(next),
      Effect.gen(function* () {
        expect(yield* Deferred.isDone(expired)).toBe(false)
        yield* (yield* engine).interrupt(who.chartName, who.instanceId)
        yield* Deferred.await(expired).pipe(Effect.timeout("5 seconds"))
        expect(yield* settled(who)).toEqual([])
      }),
      [old],
    )
  }).pipe(Effect.provide(storage())),
)

const pool = Pool.toLayer(
  Pool.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
class Kiosk extends State.Atomic<Kiosk>()("Kiosk") {
  static rules = Rules.of<typeof Kiosk>()(this, ({ provide, invoke, on }) => [
    provide(Pool),
    invoke(Borrow, () => ({ permit: Pool.acquire("kiosk") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const kiosk = Statechart.make(Kiosk)
class BareKiosk extends State.Atomic<BareKiosk>()("Kiosk") {}
it.live("a machine of an earlier release ends although its new chart has lost its pool", () =>
  Effect.gen(function* () {
    const used = yield* Deferred.make<void>()
    const source = yield* kiosk
      .registration({
        activities: { Borrow: () => Effect.andThen(Deferred.succeed(used, undefined), Effect.never) },
      })
      .pipe(Effect.provide(pool))
    const who = { chartName: kiosk.name, instanceId: "kiosk" }
    const install = Effect.flatMap(engine, (e) => e.register(source))
    yield* run(
      install,
      Effect.gen(function* () {
        yield* (yield* engine).start(who.chartName, who.instanceId)
        yield* Deferred.await(used)
      }),
    )
    yield* run(
      Statechart.make(BareKiosk).register(),
      Effect.gen(function* () {
        expect(yield* (yield* engine).interrupt(who.chartName, who.instanceId)).toMatchObject({
          _tag: "Interrupted",
        })
        yield* Effect.sleep("100 millis")
        expect((yield* owed(who)).map((duty) => duty.kind)).toEqual(["Release"])
      }),
      [source],
    )
    // A release that has the pool gives the permit back.
    expect(yield* run(install, settled(who))).toEqual([])
    expect(yield* head(who, () => true)).toMatchObject({ status: "interrupted", incidentId: null })
  }).pipe(Effect.provide(storage())),
)

const leave = Effect.flatMap(engine, (e) => e.send(home.chartName, home.instanceId, Leave.make({})))
// Each way of ending the old child has to give its permit to the next user.
for (const [name, parked, status, end] of [
  ["its parent leaves", false, "cancelled", leave],
  [
    "a migration cancels it",
    false,
    "cancelled",
    SM.migrate({ declaration: evict, instanceId: home.instanceId }).pipe(settle),
  ],
  ["an operator interrupts it while it is parked", true, "interrupted", Effect.void],
  ["its parent leaves and an operator interrupts it while it is parked", true, "cancelled", leave],
] as const)
  it.live("a child saved by an earlier release ends and returns its permit when " + name, () =>
    Effect.gen(function* () {
      const used = { lodger: yield* Deferred.make<void>(), house: yield* Deferred.make<void>() }
      const bind = {
        activities: {
          Borrow: Borrow.of(({ input }) =>
            Effect.andThen(
              Deferred.succeed(used[input.permit as "lodger" | "house"], undefined),
              Effect.never,
            ),
          ),
        },
      }
      const source = yield* lodger.registration(bind)
      const kid = yield* run(
        all(
          Effect.flatMap(engine, (e) => e.register(source)),
          house.register(bind).pipe(Effect.provide(pool)),
        ),
        Effect.gen(function* () {
          const kid = yield* begin(home, lodger.name)
          yield* Deferred.await(used.lodger)
          if (parked) {
            yield* legacyIncident(kid, "Activity")
            yield* head(kid, (status) => status === "parked")
          }
          return kid
        }),
      )
      yield* run(
        all(
          nextLodger.register({ ...bind, emits: { Rang: () => Effect.void } }),
          house.register(bind).pipe(Effect.provide(pool)),
        ),
        Effect.gen(function* () {
          yield* end
          if (parked) {
            const ops = yield* Engine.StatechartOps
            expect(yield* ops.listParked(kid.chartName)).toEqual([])
            yield* ops.interruptParked({
              target: kid,
              expectedIncidentId: "legacy-incident",
              requestId: "end",
            })
          }
          yield* Deferred.await(used.house).pipe(Effect.timeout("3 seconds"))
          expect(yield* head(kid, (status) => status !== "running")).toMatchObject({
            status,
            incidentId: null,
          })
          expect(yield* settled(kid)).toEqual([])
        }),
        [source],
      )
    }).pipe(Effect.provide(storage())),
  )

for (const versioned of [true, false])
  it.live(
    "an upgrade without versions finds its old release with " +
      (versioned ? "a versioned" : "an unversioned") +
      " one first in the list",
    () =>
      Effect.gen(function* () {
        const old = yield* counted.registration()
        const other = yield* counted.registration(undefined, version(one))
        const box = { chartName: counted.name, instanceId: "box" }
        yield* run(
          counted.register(),
          Effect.flatMap(engine, (e) => e.start(box.chartName, box.instanceId)),
        )
        yield* run(
          counted.register(),
          Effect.gen(function* () {
            const declaration = Migration.make({
              from: counted,
              to: counted,
              migrationId: "seven",
              rejection: Schema.Never,
              migrate: () =>
                counted.restore({ _tag: "Running", configuration: [new Counted({ value: 7 })] }),
            })
            yield* SM.migrateTree({ declaration, rootId: "box", child: SM.noChildren }).pipe(settle)
            const frame = yield* (yield* engine).snapshot(counted.name, "box")
            expect(frame.states[0]).toMatchObject({ value: 7 })
          }),
          versioned ? [other, old] : [old, other],
        )
      }).pipe(Effect.provide(storage())),
  )
for (const newest of [true, false])
  it.live(
    "a machine that the new release has started is not migrated if the " +
      (newest ? "new" : "old") +
      " release is first in the list",
    () =>
      Effect.gen(function* () {
        const old = yield* counted.registration(undefined, version(one))
        const current = yield* counted.registration(undefined, version(two, one))
        const box = { chartName: counted.name, instanceId: "box" }
        const second = counted.register(undefined, version(two, one))
        yield* run(
          second,
          Effect.flatMap(engine, (e) => e.start(box.chartName, box.instanceId)),
        )
        yield* run(
          second,
          Effect.gen(function* () {
            const declaration = Migration.make({
              from: counted,
              to: counted,
              migrationId: "seven",
              rejection: Schema.Never,
              migrate: () =>
                counted.restore({ _tag: "Running", configuration: [new Counted({ value: 7 })] }),
            })
            const upgrade = SM.migrateTree({ declaration, rootId: "box", child: SM.noChildren })
            expect((yield* upgrade.pipe(settle)).committed).toEqual([])
            const frame = yield* (yield* engine).snapshot(counted.name, "box")
            expect(frame.states[0]).toMatchObject({ value: 0 })
          }),
          newest ? [current, old] : [old, current],
        )
      }).pipe(Effect.provide(storage())),
  )

import { legacyIncident } from "./legacy-incident.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { Statement } from "effect/sql"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  openFences,
  StatechartMigration as SM,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import {
  before,
  child,
  one,
  order,
  parent,
  requiresInput,
  Stop,
  Submit,
  two,
  upgradeChild,
  version,
} from "../../motive/test/message-release.js"
import {
  Again,
  boss,
  Calm,
  calm,
  calmDown,
  Counted,
  counted,
  Crash,
  evict,
  Failed,
  Finish,
  firstPlace,
  Go,
  home,
  house,
  Leave,
  lodger,
  narrow,
  nextLodger,
  office,
  orders,
  Pool,
  Borrow,
  Quiet,
  quiet,
  QuietBusy,
  quietDown,
  renamePlace,
  rollBack,
  secondPlace,
  tally,
  team,
  titled,
  upgradeOffice,
  upgradeOrder,
  upgradeTally,
  upgradeTeam,
  WatchCalm,
  wide,
  worded,
  worker,
  zero,
} from "../../motive/test/rolling-release.js"
import { journal } from "../../motive/test/author-errors.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const poll = { schedule: Schedule.spaced("20 millis"), times: 250 }
/** Each phase is one release of the same application on the same database. */
const application = (prefix: string, migrationSources: readonly Registration[] = []) => {
  const live = layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, migrationSources })
  return <A, E, R>(phase: Effect.Effect<A, E, R>) => Effect.provide(phase, live, { local: true })
}
const db = (prefix: string) => database({ prefix }).pipe(Layer.orDie)
const head = (target: Target, until: (status: string) => boolean) =>
  Effect.flatMap(driverStorage, (store) =>
    store.head(target).pipe(Effect.repeat({ ...poll, until: (row) => !!row && until(row.status) })),
  )
const owed = (target: Target) => Effect.flatMap(driverStorage, (store) => store.duties.list(target))
const links = ({ instanceId }: Target) =>
  Effect.flatMap(
    driverStorage,
    ({ db }) => db.sql`SELECT open FROM ${db.table("ownership")} WHERE instance_id=${instanceId}`,
  )
const settled = (target: Target) =>
  owed(target).pipe(Effect.repeat({ ...poll, until: (rows) => !rows.length }))
const born = (chartName: string) =>
  Effect.gen(function* () {
    const { sql, table } = yield* Effect.map(driverStorage, ({ db }) => ({
      sql: db.sql,
      table: db.table("heads"),
    }))
    const [row] = yield* sql<{
      instance_id: string
    }>`SELECT instance_id FROM ${table} WHERE chart_name=${chartName} AND seq>=1`.pipe(
      Effect.repeat({ ...poll, until: (rows) => rows.length > 0 }),
    )
    return { chartName, instanceId: row!.instance_id }
  })
/** Leave committed work with its sender, as a runner that stops at once does. */
const withhold = Effect.map(driverStorage, ({ duties }) => {
  const claim = duties.claim.bind(duties)
  const held = new Set<string>()
  duties.claim = (grant, ...args) =>
    Effect.suspend(() => (held.has(grant.chartName) ? Effect.succeed([]) : claim(grant, ...args)))
  return held
})
// The runner may take over a machine mid-migration, and a cancelled child may
// return a permit to a pool the migration has read. Both refuse safely.
const settle = <A, E extends { readonly _tag: string; readonly operation?: string }, R>(
  migrate: Effect.Effect<A, E, R>,
) =>
  Effect.retry(migrate, {
    while: (error) =>
      error._tag === "MigrationSourceChanged" || error.operation === "MigrationProviderChanged",
    schedule: Schedule.spaced("50 millis"),
    times: 40,
  })

const tree = (refuse = () => false) =>
  SM.migrateTree({
    declaration: upgradeOrder(refuse),
    rootId: order.instanceId,
    child: () => Option.some(SM.child(upgradeChild)),
  })

it.live(
  "an interrupted tree upgrade finishes after its upgraded child has moved on",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_retry", old)
      const review = yield* run(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          expect(yield* Effect.flip(tree(() => true).pipe(settle))).toEqual({ _tag: "Refused" })
          // The upgraded child finishes. Its event and result wait for the parent.
          yield* engine.send(child.name, review.instanceId, { _tag: "Confirm" })
          expect(yield* head(review, (status) => status === "done")).toMatchObject({ seq: 3 })
          const result = yield* tree().pipe(settle)
          expect(result.committed.map((c) => c.chartName)).toEqual([parent.name])
          expect(yield* engine.awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
            _tag: "Done",
            value: true,
          })
          expect(yield* settled(review)).toEqual([])
        }),
      )
    }).pipe(Effect.provide(db("roll_retry"))),
  30000,
)

it.live(
  "a tree upgrade accepts a child that was born on the new release",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_born", old)
      const held = yield* withhold
      held.add(parent.name)
      yield* run(Effect.flatMap(first, (engine) => engine.start(order.chartName, order.instanceId)))
      held.clear()
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          yield* born(child.name)
          const result = yield* tree().pipe(settle)
          expect(result.committed.map((c) => c.chartName)).toEqual([parent.name])
          yield* engine.send(order.chartName, order.instanceId, Submit.make({}))
          expect(yield* engine.awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
            _tag: "Done",
            value: true,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_born"))),
  30000,
)

it.live(
  "a tree upgrade reaches a child that an old runner started for an upgraded parent",
  () =>
    Effect.gen(function* () {
      const { old, second } = yield* orders
      const run = application("roll_late", old)
      const review = yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(old[0]!)
          yield* parent.register(undefined, version(two, one))
          yield* engine.start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          const store = yield* driverStorage
          const result = yield* tree().pipe(settle)
          expect(result.root).toMatchObject({ _tag: "AlreadyMigrated", seq: 1 })
          expect(result.committed.map((c) => c.chartName)).toEqual([child.name])
          expect(yield* openFences(store.db, [order, review])).toEqual([])
          expect((yield* tree()).committed).toEqual([])
          yield* engine.send(child.name, review.instanceId, { _tag: "Confirm" })
          expect(yield* engine.awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
            _tag: "Done",
            value: true,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_late"))),
  30000,
)

/** What a reported upgrade leaves behind. The parent then finishes normally. */
const usable = (review: Target) =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    for (const target of [order, review])
      expect(JSON.parse((yield* store.head(target))!.lineage_json).lineage).toMatchObject(two)
    expect(yield* openFences(store.db, [order, review])).toEqual([])
    const engine = yield* Engine.StatechartEngine
    yield* engine.send(child.name, review.instanceId, { _tag: "Confirm" })
    expect(yield* engine.awaitTerminal(order.chartName, order.instanceId)).toMatchObject({
      _tag: "Done",
      value: true,
    })
    expect(yield* settled(review)).toEqual([])
  })
for (const [prefix, steps] of [
  ["roll_back", 0],
  ["roll_back_run", 1],
] as const)
  it.live(
    "a retried tree upgrade upgrades a child again that was rolled back and then took " + steps + " steps",
    () =>
      Effect.gen(function* () {
        const { old, first, second } = yield* orders
        const run = application(prefix, old)
        const review = yield* run(
          Effect.gen(function* () {
            yield* (yield* first).start(order.chartName, order.instanceId)
            return yield* born(child.name)
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* second
            expect(yield* Effect.flip(tree(() => true).pipe(settle))).toEqual({ _tag: "Refused" })
          }),
        )
        const newer = yield* child.registration({}, version(two, one))
        yield* application(prefix, [newer])(
          Effect.gen(function* () {
            const engine = yield* first
            const epoch = "roll-back"
            yield* SM.beginMigrationFence({ target: order, sourceSeq: 1, migrationId: epoch, epoch })
            yield* SM.migrate({
              declaration: rollBack,
              instanceId: review.instanceId,
              migrationEpoch: epoch,
            }).pipe(settle)
            yield* SM.closeMigrationFence({ target: order, epoch })
            if (steps) yield* engine.send(before.name, review.instanceId, { _tag: "Begin" })
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* second
            yield* tree().pipe(settle)
            yield* usable(review)
          }),
        )
      }).pipe(Effect.provide(db(prefix))),
    20000,
  )

it.live(
  "a tree upgrade finds the old child of a parent that was upgraded alone",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_alone", old)
      const review = yield* run(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* second
          const declaration = upgradeOrder(() => false)
          const alone = yield* SM.migrate({ declaration, instanceId: order.instanceId }).pipe(settle)
          for (const committed of [[child.name], []]) {
            const result = yield* tree().pipe(settle)
            expect(result.committed.map((c) => c.chartName)).toEqual(committed)
            expect(result.root).toEqual({ ...alone, _tag: "AlreadyMigrated" })
          }
          yield* usable(review)
        }),
      )
    }).pipe(Effect.provide(db("roll_alone"))),
  15000,
)

it.live(
  "a tree upgrade refuses while a lost process still has the parent reserved",
  () =>
    Effect.gen(function* () {
      const { old, second } = yield* orders
      const run = application("roll_lost", old)
      const review = yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(old[0]!)
          yield* parent.register(undefined, version(two, one))
          yield* engine.start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* second
          // The process ends after the child commits and before it frees the parent.
          const [migrationId, sourceSeq] = ["order-two", 1]
          const epoch = SM.deriveEpoch({ root: order, migrationId, sourceSeq })
          yield* SM.beginMigrationFence({ target: order, sourceSeq, migrationId, epoch })
          yield* SM.migrate({
            declaration: upgradeChild,
            instanceId: review.instanceId,
            migrationEpoch: epoch,
          }).pipe(settle)
          const { db: database } = yield* driverStorage
          for (let n = 0; n < 2; n++) {
            expect(yield* Effect.flip(tree().pipe(settle))).toMatchObject({ _tag: "MigrationFenceActive" })
            expect(yield* openFences(database, [order, review])).toMatchObject([{ migration_epoch: epoch }])
          }
          expect(yield* SM.recoverOrphaned({ beforeMs: Date.now() + 1 })).toEqual([epoch])
          expect(yield* tree().pipe(settle)).toMatchObject({
            root: { _tag: "AlreadyMigrated" },
            committed: [],
          })
          yield* usable(review)
        }),
      )
    }).pipe(Effect.provide(db("roll_lost"))),
  15000,
)

it.live(
  "an unversioned machine of another release is not taken for an upgraded one",
  () =>
    Effect.gen(function* () {
      const [from, to, other] = [
        yield* titled.registration(),
        yield* counted.registration(),
        yield* worded.registration(),
      ]
      // A manifest names fields, not their types.
      expect(other.manifest).toEqual(to.manifest)
      const run = application("roll_alike", [from, other])
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(other)
          yield* engine.start(worded.name, "box")
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* (yield* Engine.StatechartEngine).register(to)
          const declaration = Migration.make({
            from: titled,
            to: counted,
            migrationId: "count",
            rejection: Schema.Never,
            migrate: () => counted.restore({ _tag: "Running", configuration: [new Counted({})] }),
          })
          const upgrade = SM.migrateTree({ declaration, rootId: "box", child: SM.noChildren })
          expect(yield* Effect.flip(upgrade.pipe(settle))).toMatchObject({ _tag: "CheckpointIncompatible" })
        }),
      )
    }).pipe(Effect.provide(db("roll_alike"))),
  15000,
)

// Both releases save these machines alike, so only receipts and births can tell.
it.live(
  "a tree upgrade without versions reaches a child it left out, and keeps the attempt that replaced it",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const who = { chartName: office.name, instanceId: "office" }
      const upgrade = (refuse: boolean, all = true) =>
        SM.migrateTree({
          declaration: upgradeOffice(refuse),
          rootId: who.instanceId,
          child: (c) =>
            c.chartName === team.name
              ? Option.some(SM.child(upgradeTeam))
              : all
                ? Option.some(SM.child(upgradeTally))
                : Option.none(),
        }).pipe(settle)
      yield* application("roll_left_out")(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* tally.register()
          yield* team.register({
            retries: { Again: () => ({ times: 3, schedule: Schedule.spaced("20 millis") }) },
          })
          yield* office.register()
          yield* engine.start(who.chartName, who.instanceId)
          const first = yield* born(tally.name)
          const count = (target: Target) =>
            Effect.map(engine.snapshot(target.chartName, target.instanceId), (s) => s.states[1])
          expect(yield* Effect.flip(upgrade(true, false))).toMatchObject({ _tag: "Refused" })
          expect(yield* count(first)).toMatchObject({ count: 0 })
          expect(yield* Effect.flip(upgrade(true))).toMatchObject({ _tag: "Refused" })
          expect(yield* count(first)).toMatchObject({ count: 100 })
          yield* engine.send(first.chartName, first.instanceId, Crash.make({}))
          const [second] = yield* store.db.sql<{ instance_id: string }>`SELECT instance_id
            FROM ${store.db.table("heads")}
            WHERE chart_name=${tally.name} AND seq>=1 AND instance_id<>${first.instanceId}`.pipe(
            Effect.repeat({ ...poll, until: (rows) => rows.length > 0 }),
          )
          for (const committed of [[office.name], []]) {
            const result = yield* upgrade(false)
            expect(result.committed.map((c) => c.chartName)).toEqual(committed)
          }
          expect(yield* count({ chartName: tally.name, instanceId: second!.instance_id })).toMatchObject({
            count: 0,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_left_out"))),
  30000,
)

const begin = <E, R>(register: Effect.Effect<void, E, R>) =>
  Effect.gen(function* () {
    yield* worker.register()
    yield* register
    yield* (yield* Engine.StatechartEngine).start(boss.chartName, boss.instanceId)
    return yield* born(worker.name)
  })

for (const [prefix, name, home, away, value] of [
  ["roll_more", "wants one more event", narrow.register(), wide.register(), { alpha: 1, beta: 0 }],
  ["roll_less", "wants one event less", wide.register(), narrow.register(), { alpha: 1, beta: 1 }],
] as const)
  it.live(
    "a parent gets exactly the events it saved a subscription to when a release that " +
      name +
      " is rolled back",
    () =>
      Effect.gen(function* () {
        const run = application(prefix)
        const kid = yield* run(begin(home))
        yield* run(
          Effect.gen(function* () {
            yield* worker.register()
            yield* away
            yield* (yield* Engine.StatechartEngine).send(worker.name, kid.instanceId, Go.make({}))
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* worker.register()
            yield* home
            const engine = yield* Engine.StatechartEngine
            yield* settled(kid)
            yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
            expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
              _tag: "Done",
              value,
            })
          }),
        )
      }).pipe(Effect.provide(db(prefix))),
    15000,
  )

it.live(
  "a waiting event that the new release removed does not block the ones behind it",
  () =>
    Effect.gen(function* () {
      const run = application("roll_drop", [yield* worker.registration(), yield* wide.registration()])
      const held = yield* withhold
      const kid = yield* run(
        Effect.gen(function* () {
          const kid = yield* begin(wide.register())
          held.add(worker.name)
          yield* (yield* Engine.StatechartEngine).send(worker.name, kid.instanceId, Go.make({}))
          return kid
        }),
      )
      expect((yield* owed(kid)).map((duty) => duty.kind)).toEqual(["ChildEmit", "ChildEmit"])
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* calm.register()
          yield* SM.migrateTree({
            declaration: calmDown,
            rootId: boss.instanceId,
            child: () => Option.some(SM.child(quietDown)),
          }).pipe(settle)
          held.clear()
          const engine = yield* Engine.StatechartEngine
          yield* engine.send(quiet.name, kid.instanceId, Finish.make({}))
          expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
            _tag: "Done",
            value: { alpha: 1, beta: 0 },
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_drop"))),
  15000,
)

it.live(
  "a child finishes on a release that renamed its place in a parent still waiting for its upgrade",
  () =>
    Effect.gen(function* () {
      const source = yield* firstPlace.registration()
      const run = application("roll_rename", [source])
      const kid = yield* run(begin(firstPlace.register()))
      yield* run(
        Effect.gen(function* () {
          yield* worker.register()
          yield* secondPlace.register()
          const engine = yield* Engine.StatechartEngine
          yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
          expect(yield* head(kid, (status) => status !== "running")).toMatchObject({ status: "done" })
          yield* SM.migrateTree({
            declaration: renamePlace,
            rootId: boss.instanceId,
            child: SM.noChildren,
          }).pipe(settle)
          expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
            _tag: "Done",
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_rename"))),
  15000,
)

it.live(
  "an upgraded parent stops a child that an earlier release saved",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_stop", old)
      const review = yield* run(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          const declaration = upgradeOrder(() => false)
          yield* SM.migrate({ declaration, instanceId: order.instanceId }).pipe(settle)
          yield* engine.send(order.chartName, order.instanceId, Stop.make({}))
          expect(yield* head(review, (status) => status === "cancelled")).toMatchObject({
            status: "cancelled",
          })
          expect(yield* settled(order)).toEqual([])
          expect(yield* settled(review)).toEqual([])
        }),
      )
    }).pipe(Effect.provide(db("roll_stop"))),
  15000,
)

it.live(
  "an old child that cannot be read is logged once while its parent keeps trying to stop it",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_damaged", old)
      const { sql, table } = yield* Effect.map(driverStorage, ({ db }) => ({
        sql: db.sql,
        table: db.table("heads"),
      }))
      const review = yield* run(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* sql`UPDATE ${table} SET head_json=${"{}"} WHERE instance_id=${review.instanceId}`
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          const declaration = upgradeOrder(() => false)
          yield* SM.migrate({ declaration, instanceId: order.instanceId }).pipe(settle)
          yield* engine.send(order.chartName, order.instanceId, Stop.make({}))
          yield* owed(order).pipe(
            Effect.repeat({ ...poll, until: (duties) => duties.some((duty) => duty.attempts > 3) }),
          )
          const errors = log.about(review.instanceId).filter((entry) => entry.level === "ERROR")
          expect(errors.map((entry) => entry.message)).toEqual([expect.stringMatching(/cannot read/)])
        }),
      )
    }).pipe(Effect.provide(db("roll_damaged").pipe(Layer.provideMerge(log.logger))))
  },
  15000,
)

it.live(
  "interrupting a machine saved by an earlier release ends the child below it too",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_interrupt", old)
      const review = yield* run(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          // The second reply has to read the ended checkpoint back.
          for (let n = 0; n < 2; n++)
            expect(yield* engine.interrupt(order.chartName, order.instanceId)).toMatchObject({
              _tag: "Interrupted",
              seq: 2,
            })
          expect(yield* Effect.flip(engine.snapshot(order.chartName, order.instanceId))).toMatchObject({
            _tag: "CheckpointIncompatible",
            phase: "Read",
          })
          expect(yield* head(order, (status) => status !== "running")).toMatchObject({
            status: "interrupted",
          })
          expect(yield* head(review, (status) => status !== "running")).toMatchObject({
            status: "cancelled",
          })
          expect(yield* settled(order)).toEqual([])
          expect(yield* settled(review)).toEqual([])
        }),
      )
    }).pipe(Effect.provide(db("roll_interrupt"))),
  15000,
)

// Each way of ending the old child has to give its permit to the next user.
for (const [prefix, name, parked, end] of [
  [
    "roll_leave",
    "its parent leaves",
    false,
    Effect.flatMap(Engine.StatechartEngine, (engine) =>
      engine.send(home.chartName, home.instanceId, Leave.make({})),
    ),
  ],
  [
    "roll_evict",
    "a migration cancels it",
    false,
    SM.migrate({ declaration: evict, instanceId: home.instanceId }).pipe(settle),
  ],
  ["roll_parked", "an operator interrupts it while it is parked", true, Effect.void],
  [
    "roll_parked_stop",
    "its parent leaves and an operator interrupts it while it is parked",
    true,
    Effect.flatMap(Engine.StatechartEngine, (engine) =>
      engine.send(home.chartName, home.instanceId, Leave.make({})),
    ),
  ],
] as const)
  it.live(
    "a child saved by an earlier release ends and returns its permit when " + name,
    () =>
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
        const pool = Pool.toLayer(
          Pool.of({
            acquire: ({ key }) => Effect.succeed(key),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        )
        const source = yield* lodger.registration(bind)
        const run = application(prefix, [source])
        const kid = yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* engine.register(source)
            yield* house.register(bind).pipe(Effect.provide(pool))
            yield* engine.start(home.chartName, home.instanceId)
            yield* Deferred.await(used.lodger)
            const kid = yield* born(lodger.name)
            if (parked) {
              yield* legacyIncident(kid)
              yield* head(kid, (status) => status === "parked")
            }
            return kid
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* nextLodger.register({ ...bind, emits: { Rang: () => Effect.void } })
            yield* house.register(bind).pipe(Effect.provide(pool))
            yield* end
            if (parked) {
              const ops = yield* Engine.StatechartOps
              // Wait until a Stop from the parent has reached the parked child.
              if (prefix === "roll_parked_stop") yield* settled(home)
              expect(yield* ops.listParked(kid.chartName)).toEqual([])
              yield* ops.interruptParked({
                target: kid,
                expectedIncidentId: "legacy-incident",
                requestId: "end",
              })
            }
            yield* Deferred.await(used.house).pipe(Effect.timeout("8 seconds"))
            expect(yield* head(kid, (status) => status !== "running")).toMatchObject({
              status: prefix === "roll_parked" ? "interrupted" : "cancelled",
              incident_id: null,
            })
            expect(yield* settled(kid)).toEqual([])
          }),
        )
      }).pipe(Effect.provide(db(prefix))),
    20000,
  )

const Lease = Resource.make("Lease", { key: Schema.String, resource: Schema.String })
const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", {
  input: Schema.Struct({ lease: Lease.Input }),
  success: Schema.Struct({ file: File.Output }),
})
const writerRules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writerRules(this, ({ provide, invoke, on }) => [
    provide(Lease),
    provide(File),
    invoke(Save, () => ({ lease: Lease.acquire("lease") })),
    on(Save.Done),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
const idleRules = Rules.of<typeof IdleWriter>()
class IdleWriter extends State.Atomic<IdleWriter>()("Writer") {
  static rules = idleRules(this, ({ provide }) => [provide(Lease), provide(File)])
}
const idle = Statechart.make(IdleWriter)
const retireSave = Migration.make({
  from: writer,
  to: idle,
  migrationId: "retire-save",
  rejection: Schema.Never,
  migrate: (s) =>
    idle.restore({
      _tag: "Running",
      configuration: [new IdleWriter()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.resourceProvider(Lease)), Lease),
        Migration.retain(Option.getOrThrow(s.resourceProvider(File)), File),
        ...s.resourceGrants.map(({ grant }) =>
          Migration.retain(Option.getOrThrow(s.resourceGrant(Lease, grant)), Lease),
        ),
        Migration.cancel(Option.getOrThrow(s.activity(Save))),
      ],
    }),
})
it.live(
  "cancelling the last Activity that used a pool still cleans up what it held",
  () =>
    Effect.gen(function* () {
      const calls: string[] = []
      const preparing = yield* Deferred.make<void>()
      const pools = Layer.merge(
        Lease.toLayer(
          Lease.of({
            acquire: ({ key }) => Effect.succeed(key),
            release: () => Effect.void,
            releaseGrant: ({ disposition }) => Effect.sync(() => calls.push("release " + disposition)),
          }),
        ),
        File.toLayer(
          File.of({
            prepare: () => Effect.andThen(Deferred.succeed(preparing, undefined), Effect.never),
            abandon: () => Effect.sync(() => calls.push("abandon")),
            settle: () => Effect.void,
          }),
        ),
      )
      const source = yield* writer
        .registration({ activities: { Save: () => Effect.succeed({ file: "draft" }) } })
        .pipe(Effect.provide(pools))
      const target = { chartName: writer.name, instanceId: "writer" }
      const run = application("roll_pool", [source])
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(source)
          yield* engine.start(target.chartName, target.instanceId)
          yield* Deferred.await(preparing)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* idle.register().pipe(Effect.provide(pools))
          yield* SM.migrate({ declaration: retireSave, instanceId: target.instanceId }).pipe(settle)
          expect(yield* settled(target)).toEqual([])
          expect(calls.sort()).toEqual(["abandon", "release Cancelled"])
          expect(yield* head(target, () => true)).toMatchObject({ status: "running", incident_id: null })
        }),
      )
    }).pipe(Effect.provide(db("roll_pool"))),
  15000,
)

const renamed = tally.as("Renamed")
const renamedRules = Rules.of<typeof NextTeam>()
class NextTeam extends State.Compound<NextTeam>()("Team") {
  static states = States.make(() => [NextWorking, Failed])
}
class NextWorking extends State.Atomic<NextWorking>()("Working") {
  static rules = renamedRules(this, ({ spawn, on }) => [
    spawn(renamed).retry(Again),
    on(renamed.Error, Failed, () => "crash"),
  ])
}
const nextTeam = Statechart.make(NextTeam)
const keepChild = Migration.make({
  from: team,
  to: nextTeam,
  migrationId: "keep-child",
  rejection: Schema.Never,
  migrate: (s) =>
    nextTeam.restore({
      _tag: "Running",
      configuration: [new NextTeam(), new NextWorking()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(tally)), renamed)],
    }),
})

for (const [prefix, what, owed] of [
  ["roll_retry_name", "a running child", false],
  ["roll_owed_name", "a child whose first start is still owed", true],
] as const)
  it.live(
    "keeps the address of " + what + " that is renamed and then retries",
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { sql } = store.db
        const handlers = {
          retries: { Again: () => ({ times: 3, schedule: Schedule.spaced("50 millis") }) },
        }
        const original = yield* team.registration(handlers)
        const run = application(prefix, [original])
        const births = (count: number) =>
          sql<{
            mount_id: string
            child_instance: string
            parent_seq: number
          }>`SELECT mount_id,child_instance,parent_seq
            FROM ${store.db.table("births")} ORDER BY attempt`.pipe(
            Effect.repeat({ ...poll, until: (rows) => rows.length === count }),
          )
        const held = yield* withhold
        if (owed) held.add(team.name)
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* tally.register()
            yield* engine.register(original)
            yield* engine.start(team.name, "parent")
            if (owed) yield* births(1)
            else yield* born(tally.name)
          }),
        )
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* tally.register()
            yield* nextTeam.register(handlers)
            yield* SM.migrate({ declaration: keepChild, instanceId: "parent" }).pipe(settle)
            if (owed) {
              expect(yield* births(1)).toMatchObject([{ parent_seq: 2 }])
              held.clear()
              yield* born(tally.name)
            }
            const running = (row: { readonly child_instance: string }) => {
              const who = { chartName: tally.name, instanceId: row.child_instance }
              return Effect.as(
                head(who, (status) => status === "running"),
                who,
              )
            }
            const first = yield* running((yield* births(1))[0]!)
            yield* engine.send(first.chartName, first.instanceId, Crash.make({}))
            const rows = yield* births(2)
            expect((yield* store.head(yield* running(rows[1]!)))?.status).toBe("running")
            expect(rows[1]!.mount_id).toBe(rows[0]!.mount_id)
            expect(yield* settled({ chartName: team.name, instanceId: "parent" })).toEqual([])
          }),
        )
      }).pipe(Effect.provide(db(prefix))),
    20000,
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
/** An old child has finished, and its parent has not heard of it. */
const unheard = Effect.gen(function* () {
  yield* worker.register()
  yield* wide.register()
  const held = yield* withhold
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(boss.chartName, boss.instanceId)
  const kid = yield* born(worker.name)
  held.add(worker.name)
  yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
  yield* head(kid, (status) => status === "done")
  return { kid, held }
})
const alone = { child: () => Option.some(SM.child(quietDown)), rootId: boss.instanceId }
it.live(
  "a tree upgrade leaves a child alone that finished before its parent heard of it",
  () =>
    Effect.gen(function* () {
      const run = application("roll_ended", [yield* worker.registration(), yield* wide.registration()])
      const { kid, held } = yield* run(unheard)
      held.clear()
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* calm.register()
          const { committed } = yield* SM.migrateTree({ ...alone, declaration: calmDown }).pipe(settle)
          expect(committed.map((c) => c.chartName)).toEqual([calm.name])
          const engine = yield* Engine.StatechartEngine
          const end = yield* engine.awaitTerminal(boss.chartName, boss.instanceId)
          // The upgrade was the second step. The parent heard of the end once, in the third.
          expect(end).toMatchObject({ _tag: "Done", seq: 3 })
          expect(yield* settled(kid)).toEqual([])
          expect(yield* settled(boss)).toEqual([])
        }),
      )
    }).pipe(Effect.provide(db("roll_ended"))),
  15000,
)
it.live(
  "a parent can drop a child that finished before the parent heard of it",
  () =>
    Effect.gen(function* () {
      const run = application("roll_dropped", [yield* worker.registration(), yield* wide.registration()])
      const { kid, held } = yield* run(unheard)
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* retired.register()
          const upgrade = SM.migrateTree({ ...alone, declaration: retire }).pipe(settle)
          expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([retired.name])
          // Nothing of the child is left that a later upgrade could trip over.
          expect((yield* upgrade).committed).toEqual([])
          held.clear()
          expect(yield* settled(kid)).toEqual([])
          expect(yield* head(kid, () => true)).toMatchObject({ status: "done", incident_id: null, seq: 2 })
          expect(yield* head(boss, () => true)).toMatchObject({
            status: "running",
            incident_id: null,
            seq: 2,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_dropped"))),
  15000,
)
it.live(
  "a tree upgrade finds the release that saved a machine among several with the same chart",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const between = version({ release: "1.1", build: "app-1.1" }, one)
      const later = [
        yield* before.registration({ activities: { Loop: () => Effect.never } }, between),
        yield* parent.registration(undefined, between),
      ]
      const review = yield* application(
        "roll_several",
        old,
      )(
        Effect.gen(function* () {
          yield* (yield* first).start(order.chartName, order.instanceId)
          return yield* born(child.name)
        }),
      )
      yield* application("roll_several", [...later, ...old])(
        Effect.gen(function* () {
          yield* second
          yield* tree().pipe(settle)
          yield* usable(review)
        }),
      )
    }).pipe(Effect.provide(db("roll_several"))),
  15000,
)
/** The old child is running, or a call that stopped halfway has cancelled it. */
const kept = (cancelled: boolean) =>
  Effect.gen(function* () {
    yield* worker.register()
    yield* wide.register()
    yield* (yield* Engine.StatechartEngine).start(boss.chartName, boss.instanceId)
    const kid = yield* born(worker.name)
    if (!cancelled) return kid
    const epoch = "stopped"
    yield* SM.beginMigrationFence({ target: boss, sourceSeq: 1, migrationId: "stopped", epoch })
    const cancel = Migration.make({
      from: worker,
      to: worker,
      migrationId: "worker-cancelled",
      rejection: Schema.Never,
      migrate: (s) => worker.restore({ _tag: "Cancelled", configuration: s.snapshot.states as never }),
    })
    yield* SM.migrate({ declaration: cancel, instanceId: kid.instanceId, migrationEpoch: epoch }).pipe(
      settle,
    )
    yield* SM.abort({ epoch })
    expect(yield* head(kid, () => true)).toMatchObject({ status: "cancelled" })
    return kid
  })
const ending = (_tag: "Cancelled" | "Interrupted") =>
  Migration.make({
    from: worker,
    to: quiet,
    migrationId: "worker-ends",
    rejection: Schema.Never,
    migrate: () => quiet.restore({ _tag, configuration: [new Quiet(), new QuietBusy()] }),
  })
for (const earlier of [true, false])
  it.live(
    "a parent can drop but not keep a child that " +
      (earlier ? "an earlier call" : "the same call") +
      " has cancelled",
    () => {
      const prefix = "roll_cancelled_" + earlier
      return Effect.gen(function* () {
        const run = application(prefix, [yield* worker.registration(), yield* wide.registration()])
        const kid = yield* run(kept(earlier))
        const selection: SM.Child<never, never> = SM.child(earlier ? quietDown : ending("Cancelled"))
        const child = () => Option.some(selection)
        // It has no result, so a parent that kept it would wait for ever.
        yield* run(
          Effect.gen(function* () {
            yield* quiet.register()
            yield* calm.register()
            for (let i = 0; i < 2; i++) {
              const keep = SM.migrateTree({ declaration: calmDown, rootId: boss.instanceId, child })
              expect(yield* Effect.flip(keep.pipe(settle))).toMatchObject({
                _tag: "ChildMigrationAcknowledgementMismatch",
                ...boss,
              })
              expect(yield* head(boss, () => true)).toMatchObject({ status: "running", seq: 1 })
              expect(yield* head(kid, () => true)).toMatchObject({ status: "cancelled" })
            }
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* quiet.register()
            yield* retired.register()
            const drop = SM.migrateTree({ declaration: retire, rootId: boss.instanceId, child }).pipe(
              settle,
            )
            expect((yield* drop).committed.map((c) => c.chartName)).toEqual([retired.name])
            expect((yield* drop).committed).toEqual([])
            expect(yield* links(kid)).toEqual([{ open: 0 }])
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
it.live(
  "a parent can drop a child that the same call ends as cancelled",
  () =>
    Effect.gen(function* () {
      const run = application("roll_cancel_drop", [
        yield* worker.registration(),
        yield* wide.registration(),
      ])
      const kid = yield* run(kept(false))
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* retired.register()
          const drop = SM.migrateTree({
            declaration: retire,
            rootId: boss.instanceId,
            child: () => Option.some(SM.child(ending("Cancelled"))),
          }).pipe(settle)
          expect((yield* drop).committed.at(-1)?.chartName).toBe(retired.name)
          expect((yield* drop).committed).toEqual([])
          expect(yield* links(kid)).toEqual([{ open: 0 }])
        }),
      )
    }).pipe(Effect.provide(db("roll_cancel_drop"))),
  15000,
)
it.live(
  "a parent hears of a child that its own upgrade has ended",
  () =>
    Effect.gen(function* () {
      const run = application("roll_interrupted", [
        yield* worker.registration(),
        yield* wide.registration(),
      ])
      const kid = yield* run(kept(false))
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* calm.register()
          const held = yield* withhold
          held.add(worker.name)
          const { committed } = yield* SM.migrateTree({
            declaration: calmDown,
            rootId: boss.instanceId,
            child: () => Option.some(SM.child(ending("Interrupted"))),
          }).pipe(settle)
          expect(committed.at(-1)?.chartName).toBe(calm.name)
          expect((yield* owed(kid)).map((duty) => duty.kind)).toEqual(["ChildOutcome"])
          held.clear()
          expect(yield* settled(kid)).toEqual([])
        }),
      )
    }).pipe(Effect.provide(db("roll_interrupted"))),
  15000,
)
for (const versioned of [true, false])
  it.live(
    "an upgrade without versions finds its old release with " +
      (versioned ? "a versioned" : "an unversioned") +
      " one first in the list",
    () => {
      const prefix = "roll_order_" + versioned
      return Effect.gen(function* () {
        const old = yield* counted.registration()
        const other = yield* counted.registration(undefined, version(one))
        const run = application(prefix, versioned ? [other, old] : [old, other])
        yield* run(
          Effect.gen(function* () {
            yield* counted.register()
            yield* (yield* Engine.StatechartEngine).start(counted.name, "box")
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* counted.register()
            const declaration = Migration.make({
              from: counted,
              to: counted,
              migrationId: "seven",
              rejection: Schema.Never,
              migrate: () =>
                counted.restore({ _tag: "Running", configuration: [new Counted({ value: 7 })] }),
            })
            yield* SM.migrateTree({ declaration, rootId: "box", child: SM.noChildren }).pipe(settle)
            const frame = yield* (yield* Engine.StatechartEngine).snapshot(counted.name, "box")
            expect(frame.states[0]).toMatchObject({ value: 7 })
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
it.live(
  "what a child still owes reaches its parent once after two upgrades and a lost reply",
  () =>
    Effect.gen(function* () {
      const three = { release: "3", build: "app-3" }
      const kids = yield* worker.registration({}, version(one))
      const first = yield* wide.registration(undefined, version(one))
      const second = yield* calm.registration(undefined, version(two, one))
      const third = yield* calm.registration(undefined, version(three, one, two))
      const run = application("roll_twice", [second, kids, first])
      const held = yield* withhold
      const kid = yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(kids)
          yield* engine.register(first)
          yield* engine.start(boss.chartName, boss.instanceId)
          const kid = yield* born(worker.name)
          held.add(worker.name)
          yield* engine.send(worker.name, kid.instanceId, Go.make({}))
          yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
          return kid
        }),
      )
      expect((yield* owed(kid)).map((duty) => duty.kind)).toEqual([
        "ChildEmit",
        "ChildEmit",
        "ChildOutcome",
      ])
      const store = yield* driverStorage
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* (yield* Engine.StatechartEngine).register(second)
          const upgrade = SM.migrateTree({ ...alone, declaration: calmDown }).pipe(settle)
          const commit = store.commitMigration.bind(store)
          store.commitMigration = (...args) => Effect.andThen(commit(...args), Effect.die("lost reply"))
          expect((yield* Effect.exit(upgrade))._tag).toBe("Failure")
          store.commitMigration = commit
          expect((yield* upgrade).committed).toEqual([])
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* quiet.register()
          yield* engine.register(third)
          const again = Migration.make({
            from: calm,
            to: calm,
            migrationId: "boss-three",
            rejection: Schema.Never,
            migrate: (s) =>
              calm.restore({
                _tag: "Running",
                configuration: [new Calm(), new WatchCalm({ alpha: 0 })],
                dispositions: [Migration.retain(Option.getOrThrow(s.child(quiet)), quiet)],
              }),
          })
          yield* SM.migrateTree({ ...alone, declaration: again }).pipe(settle)
          held.clear()
          expect(yield* settled(kid)).toEqual([])
          expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
            _tag: "Done",
            value: { alpha: 1, beta: 0 },
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_twice"))),
  15000,
)
const Hands = worker.each("Hands")
class Shift extends State.Atomic<Shift>()("Shift", { size: Schema.Int }) {
  static rules = Rules.of<typeof Shift>()(this, ({ spawn }) => [
    spawn(Hands, ({ state }) => Array.from({ length: state.size }, (_, i) => "hand-" + i)),
  ])
}
const shift = Statechart.make(Shift, {
  input: Schema.Int,
  init: ({ input }) => [new Shift({ size: input })],
})
class Closed extends State.Atomic<Closed>()("Shift") {}
const closed = Statechart.make(Closed)
const close = Migration.make({
  from: shift,
  to: closed,
  migrationId: "shift-closed",
  rejection: Schema.Never,
  migrate: (s) =>
    closed.restore({
      _tag: "Running",
      configuration: [new Closed()],
      dispositions: s.snapshot.children.map((hand) =>
        Migration.cancel(Option.getOrThrow(s.child(Hands, hand.key!))),
      ),
    }),
})
it.live(
  "an upgrade that drops many ended children asks the database as often as for one",
  () =>
    Effect.gen(function* () {
      const run = application("roll_many", [yield* worker.registration(), yield* shift.registration()])
      const sizes = [1, 30]
      const { sql, table } = yield* Effect.map(driverStorage, (store) => ({
        sql: store.db.sql,
        table: store.db.table("heads"),
      }))
      const held = yield* run(
        Effect.gen(function* () {
          yield* worker.register()
          yield* shift.register()
          const held = yield* withhold
          const engine = yield* Engine.StatechartEngine
          const hands = (status: string, count: number) =>
            sql<{
              instance_id: string
            }>`SELECT instance_id FROM ${table} WHERE chart_name=${worker.name} AND status=${status}`.pipe(
              Effect.repeat({ ...poll, until: (rows) => rows.length === count }),
            )
          for (const size of sizes)
            yield* engine.start(shift.name, "shift-" + size, { _tag: "Input", input: size })
          const all = yield* hands("running", 31)
          held.add(worker.name)
          for (const hand of all) yield* engine.send(worker.name, hand.instance_id, Finish.make({}))
          yield* hands("done", 31)
          return held
        }),
      )
      const counts = yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* closed.register()
          return yield* Effect.forEach(sizes, (size) =>
            Effect.gen(function* () {
              let queries = 0
              const count: Statement.Transformer = (statement) =>
                Effect.sync(() => {
                  queries++
                  return statement
                })
              const once = Effect.suspend(() => {
                queries = 0
                return SM.migrateTree({
                  declaration: close,
                  rootId: "shift-" + size,
                  child: SM.noChildren,
                }).pipe(Effect.provideService(Statement.CurrentTransformer, count))
              })
              expect((yield* once.pipe(settle)).committed).toHaveLength(1)
              return queries
            }),
          )
        }),
      )
      expect(counts[1]).toBe(counts[0])
      held.clear()
    }).pipe(Effect.provide(db("roll_many"))),
  15000,
)
for (const [order, runs] of [
  ["old, new", false],
  ["new, old", false],
  ["new", true],
] as const)
  it.live(
    "a machine that the new release has started is " +
      (runs ? "" : "not ") +
      "migrated if the sources are: " +
      order,
    () => {
      const prefix = "roll_current_" + order.replace(", ", "_")
      return Effect.gen(function* () {
        const old = yield* counted.registration(undefined, version(one))
        const current = yield* counted.registration(undefined, version(two, one))
        const sources = order.split(", ").map((name) => (name === "old" ? old : current))
        const run = application(prefix, sources)
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* engine.register(current)
            yield* engine.start(counted.name, "box")
            const declaration = Migration.make({
              from: counted,
              to: counted,
              migrationId: "seven",
              rejection: Schema.Never,
              migrate: () =>
                counted.restore({ _tag: "Running", configuration: [new Counted({ value: 7 })] }),
            })
            yield* SM.migrateTree({ declaration, rootId: "box", child: SM.noChildren }).pipe(settle)
            const frame = yield* engine.snapshot(counted.name, "box")
            expect(frame.states[0]).toMatchObject({ value: runs ? 7 : 0 })
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
const dropLater = Migration.make({
  from: calm,
  to: retired,
  migrationId: "boss-alone-later",
  rejection: Schema.Never,
  migrate: (s) =>
    retired.restore({
      _tag: "Running",
      configuration: [new Retired()],
      dispositions: [Migration.cancel(Option.getOrThrow(s.child(quiet)))],
    }),
})
for (const how of ["this call", "an earlier call", "a drop that stopped halfway"])
  it.live(
    "an upgraded parent does not go on waiting for a child that " + how + " cancels",
    () => {
      const prefix = "roll_waits_" + how.split(" ").slice(0, 2).join("_")
      return Effect.gen(function* () {
        const second = yield* calm.registration(undefined, version(two, one))
        const run = application(prefix, [yield* worker.registration(), yield* wide.registration(), second])
        const kid = yield* run(kept(false))
        const upgrade = (child: typeof SM.noChildren) =>
          SM.migrateTree({ declaration: calmDown, rootId: boss.instanceId, child }).pipe(settle)
        const drop = SM.migrateTree({
          declaration: dropLater,
          rootId: boss.instanceId,
          child: SM.noChildren,
        }).pipe(settle)
        const release = Effect.gen(function* () {
          yield* quiet.register()
          yield* (yield* Engine.StatechartEngine).register(second)
        })
        const alone = yield* run(Effect.andThen(release, upgrade(SM.noChildren)))
        expect(alone.committed.map((c) => c.chartName)).toEqual([calm.name])
        if (how === "an earlier call")
          yield* run(
            Effect.gen(function* () {
              yield* release
              const epoch = "stopped"
              yield* SM.beginMigrationFence({ target: boss, sourceSeq: 2, migrationId: epoch, epoch })
              const end = { declaration: ending("Cancelled"), instanceId: kid.instanceId }
              yield* SM.migrate({ ...end, migrationEpoch: epoch }).pipe(settle)
              yield* SM.abort({ epoch })
            }),
          )
        const next = Effect.andThen(quiet.register(), retired.register())
        if (how === "a drop that stopped halfway")
          yield* run(
            Effect.gen(function* () {
              yield* next
              const store = yield* driverStorage
              const commit = store.commitMigration.bind(store)
              store.commitMigration = () => Effect.die("stopped")
              yield* drop.pipe(
                Effect.exit,
                Effect.andThen(head(kid, () => true)),
                Effect.repeat({ ...poll, until: (row) => row?.status === "cancelled" }),
              )
              store.commitMigration = commit
              expect(yield* links(kid)).toEqual([{ open: 0 }])
            }),
          )
        const now = how === "this call"
        const end: SM.Child<never, never> = SM.child(ending("Cancelled"))
        yield* run(
          Effect.gen(function* () {
            yield* release
            for (let i = 0; i < 2; i++)
              expect(
                yield* Effect.flip(upgrade(now ? () => Option.some(end) : SM.noChildren)),
              ).toMatchObject({ _tag: "ChildMigrationAcknowledgementMismatch", ...boss })
            expect(yield* head(boss, () => true)).toMatchObject({ status: "running", seq: 2 })
            // The step that would have cancelled the child is not saved.
            expect(yield* head(kid, () => true)).toMatchObject({ status: now ? "running" : "cancelled" })
          }),
        )
        // The way out is a migration of the parent that drops the child.
        yield* run(
          Effect.gen(function* () {
            yield* next
            expect((yield* drop).committed.map((c) => c.chartName)).toEqual([retired.name])
            expect(yield* links(kid)).toEqual([{ open: 0 }])
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    20000,
  )
for (const [before, after] of [
  ["done", "Cancelled"],
  ["cancelled", "Interrupted"],
] as const)
  it.live(
    "a parent keeps a child that was " +
      before +
      " and became " +
      after.toLowerCase() +
      " only if its result is still on the way",
    () => {
      const prefix = "roll_rewritten_" + before
      return Effect.gen(function* () {
        const run = application(prefix, [yield* worker.registration(), yield* wide.registration()])
        const done = before === "done" ? yield* run(unheard) : undefined
        const kid = done?.kid ?? (yield* run(kept(true)))
        yield* run(
          Effect.gen(function* () {
            yield* quiet.register()
            yield* calm.register()
            const epoch = "rewrite"
            yield* SM.beginMigrationFence({ target: boss, sourceSeq: 1, migrationId: epoch, epoch })
            const rewrite = { declaration: ending(after), instanceId: kid.instanceId }
            yield* SM.migrate({ ...rewrite, migrationEpoch: epoch }).pipe(settle)
            yield* SM.abort({ epoch })
            expect(yield* head(kid, () => true)).toMatchObject({ status: after.toLowerCase() })
            const upgrade = SM.migrateTree({ ...alone, declaration: calmDown }).pipe(settle)
            if (!done) {
              expect(yield* Effect.flip(upgrade)).toMatchObject({
                _tag: "ChildMigrationAcknowledgementMismatch",
                ...boss,
              })
              expect(yield* head(boss, () => true)).toMatchObject({ status: "running", seq: 1 })
              return
            }
            expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([calm.name])
            done.held.clear()
            const engine = yield* Engine.StatechartEngine
            expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
              _tag: "Done",
              seq: 3,
            })
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
it.live(
  "a parent drops a child only if the cancellation answers for this child",
  () =>
    Effect.gen(function* () {
      const run = application("roll_answer", [yield* worker.registration(), yield* wide.registration()])
      const kid = yield* run(kept(true))
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* retired.register()
          const drop = { declaration: retire, rootId: boss.instanceId, child: SM.noChildren }
          const wrong = SM.migrateTree({
            ...drop,
            cancelChild: ({ birth }) =>
              Effect.succeed({
                status: "cancelled" as const,
                birth: { ...birth, attempt: birth.attempt + 1 },
              }),
          }).pipe(settle)
          expect(yield* Effect.flip(wrong)).toMatchObject({
            _tag: "ChildMigrationAcknowledgementMismatch",
            ...kid,
          })
          expect(yield* links(kid)).toEqual([{ open: 1 }])
          expect((yield* SM.migrateTree(drop).pipe(settle)).committed).toHaveLength(1)
        }),
      )
    }).pipe(Effect.provide(db("roll_answer"))),
  15000,
)
class Post extends State.Compound<Post>()("Post") {
  static states = States.make(() => [Manned, Left])
}
class Manned extends State.Atomic<Manned>()("Manned", { calls: zero }) {
  static rules = Rules.of<typeof Post>()(this, ({ on, spawn }) => [
    spawn(worker),
    on(worker.emits.Alpha),
    on(worker.emits.Beta),
    on(Go).update(Manned, ({ target }) => ({ calls: target.calls + 1 })),
    on(worker.Done, Left, ({ state }) => state.calls),
  ])
}
class Left extends State.Done<Left>()("Left", Schema.Int) {}
const post = Statechart.make(Post, { accepts: [Go] })
it.live(
  "a parent keeps a child whose result waits in line behind an event that the parent holds",
  () =>
    Effect.gen(function* () {
      const old = [
        yield* worker.registration({}, version(one)),
        yield* post.registration(undefined, version(one)),
      ]
      const run = application("roll_line", old)
      const target = { chartName: post.name, instanceId: "post" }
      const kid = yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          for (const chart of old) yield* engine.register(chart)
          yield* engine.start(target.chartName, target.instanceId)
          const kid = yield* born(worker.name)
          const held = yield* withhold
          held.add(worker.name)
          yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
          yield* head(kid, (status) => status === "done")
          return { ...kid, held }
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* worker.register({}, version(two, one))
          yield* post.register(undefined, version(two, one))
          const engine = yield* Engine.StatechartEngine
          // This server cannot open the old parent yet, so it keeps what arrives in order.
          yield* engine.send(target.chartName, target.instanceId, Go.make({}), { discard: true })
          kid.held.clear()
          yield* owed(target).pipe(
            Effect.repeat({ ...poll, until: (rows) => rows.some((row) => row.kind === "ChildOutcome") }),
          )
          expect(yield* owed(kid)).toEqual([])
          const declaration = Migration.make({
            from: post,
            to: post,
            migrationId: "post-two",
            rejection: Schema.Never,
            migrate: (s) =>
              post.restore({
                _tag: "Running",
                configuration: [new Post(), new Manned({})],
                dispositions: [Migration.retain(Option.getOrThrow(s.child(worker)), worker)],
              }),
          })
          const upgrade = { declaration, rootId: target.instanceId, child: SM.noChildren }
          expect((yield* SM.migrateTree(upgrade).pipe(settle)).committed).toHaveLength(1)
          expect(yield* engine.awaitTerminal(target.chartName, target.instanceId)).toMatchObject({
            _tag: "Done",
            value: 1,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_line"))),
  15000,
)
class Chief extends State.Atomic<Chief>()("Chief") {
  static rules = Rules.of<typeof Chief>()(this, ({ on, spawn }) => [spawn(post), on(post.Done)])
}
const chief = Statechart.make(Chief)
for (const earlier of [true, false])
  it.live(
    "a parent cannot keep a cancelled child that holds the result of its own child" +
      (earlier ? ", also if the parent was upgraded before" : ""),
    () => {
      const prefix = "roll_middle_" + earlier
      return Effect.gen(function* () {
        const old = [
          yield* worker.registration({}, version(one)),
          yield* post.registration(undefined, version(one)),
        ]
        const top = yield* chief.registration(undefined, version(one))
        const latest = yield* chief.registration(undefined, version(two, one))
        const run = application(prefix, [...old, top])
        const root = { chartName: chief.name, instanceId: "chief" }
        const middle = yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of [...old, earlier ? latest : top]) yield* engine.register(chart)
            yield* engine.start(root.chartName, root.instanceId)
            const middle = yield* born(post.name)
            const kid = yield* born(worker.name)
            const held = yield* withhold
            held.add(worker.name)
            held.add(post.name)
            yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
            yield* head(kid, (status) => status === "done")
            return middle
          }),
        )
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* worker.register({}, version(two, one))
            yield* post.register(undefined, version(two, one))
            yield* engine.register(latest)
            // Only a machine that was parked keeps what arrives. Put the result in its line.
            const { db } = yield* driverStorage
            yield* db.sql`UPDATE ${db.table("duties")}
              SET chart_name=${middle.chartName},instance_id=${middle.instanceId},source='Held'
              WHERE kind='ChildOutcome'`
            const keep = Migration.make({
              from: chief,
              to: chief,
              migrationId: "chief-two",
              rejection: Schema.Never,
              migrate: (s) =>
                chief.restore({
                  _tag: "Running",
                  configuration: [new Chief()],
                  dispositions: [Migration.retain(Option.getOrThrow(s.child(post)), post)],
                }),
            })
            const cancel = Migration.make({
              from: post,
              to: post,
              migrationId: "post-two",
              rejection: Schema.Never,
              migrate: (s) =>
                post.restore({
                  _tag: "Cancelled",
                  configuration: [new Post(), new Manned({})],
                  dispositions: [Migration.cancel(Option.getOrThrow(s.child(worker)))],
                }),
            })
            const upgrade = SM.migrateTree({
              declaration: keep,
              rootId: root.instanceId,
              child: ({ chartName }) =>
                chartName === post.name ? Option.some(SM.child(cancel)) : Option.none(),
            })
            // That result is for the cancelled child. The parent would wait for ever.
            expect(yield* Effect.flip(upgrade.pipe(settle))).toMatchObject({
              _tag: "ChildMigrationAcknowledgementMismatch",
              ...root,
            })
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
it.live(
  "a parent cannot keep a cancelled child that is parked",
  () =>
    Effect.gen(function* () {
      const broken = yield* worker.registration({ emits: { Alpha: () => Effect.die("offline") } })
      const run = application("roll_parked_child", [broken, yield* wide.registration()])
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(broken)
          yield* wide.register()
          yield* engine.start(boss.chartName, boss.instanceId)
          const kid = yield* born(worker.name)
          const held = yield* withhold
          held.add(worker.name)
          yield* engine.send(worker.name, kid.instanceId, Go.make({}))
          const epoch = "stopped"
          yield* SM.beginMigrationFence({ target: boss, sourceSeq: 1, migrationId: epoch, epoch })
          const cancel = Migration.make({
            from: worker,
            to: worker,
            migrationId: "worker-cancelled",
            rejection: Schema.Never,
            migrate: (s) =>
              worker.restore({ _tag: "Cancelled", configuration: s.snapshot.states as never }),
          })
          yield* SM.migrate({
            declaration: cancel,
            instanceId: kid.instanceId,
            migrationEpoch: epoch,
          }).pipe(settle)
          yield* SM.abort({ epoch })
          // It fails while it passes on its last event.
          held.clear()
          yield* head(kid, (status) => status === "parked")
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* calm.register()
          const keep = SM.migrate({ declaration: calmDown, instanceId: boss.instanceId })
          expect(yield* Effect.flip(keep.pipe(settle))).toMatchObject({
            _tag: "ChildMigrationAcknowledgementMismatch",
            ...boss,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_parked_child"))),
  15000,
)
it.live(
  "a repeated upgrade says that a parked parent waits for a cancelled child",
  () =>
    Effect.gen(function* () {
      const second = yield* calm.registration(undefined, version(two, one))
      const run = application("roll_parked_parent", [
        yield* worker.registration(),
        yield* wide.registration(),
        second,
      ])
      const kid = yield* run(kept(false))
      yield* run(
        Effect.gen(function* () {
          yield* quiet.register()
          yield* (yield* Engine.StatechartEngine).register(second)
          const upgrade = SM.migrateTree({
            declaration: calmDown,
            rootId: boss.instanceId,
            child: SM.noChildren,
          }).pipe(settle)
          yield* upgrade
          const epoch = "stopped"
          yield* SM.beginMigrationFence({ target: boss, sourceSeq: 2, migrationId: epoch, epoch })
          yield* SM.migrate({
            declaration: ending("Cancelled"),
            instanceId: kid.instanceId,
            migrationEpoch: epoch,
          }).pipe(settle)
          yield* SM.abort({ epoch })
          const { db } = yield* driverStorage
          yield* db.sql`UPDATE ${db.table("heads")} SET status='parked',incident_id='incident'
            WHERE instance_id=${boss.instanceId}`
          expect(yield* Effect.flip(upgrade)).toMatchObject({
            _tag: "ChildMigrationAcknowledgementMismatch",
            ...boss,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_parked_parent"))),
  15000,
)
/** A parent has saved its first step, and its server stops before the child has started. */
const unstarted = (target: Target) =>
  Effect.gen(function* () {
    const held = yield* withhold
    held.add(target.chartName)
    yield* (yield* Engine.StatechartEngine).start(target.chartName, target.instanceId)
    return held
  })
it.live(
  "a tree upgrade does not wait for a child that has not started",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_unstarted", old)
      const held = yield* run(Effect.andThen(first, unstarted(order)))
      yield* run(
        Effect.gen(function* () {
          const engine = yield* second
          expect((yield* tree().pipe(settle)).committed.map((c) => c.chartName)).toEqual([parent.name])
          expect((yield* tree().pipe(settle)).committed).toEqual([])
          held.clear()
          const review = yield* born(child.name)
          expect((yield* tree().pipe(settle)).committed).toEqual([])
          yield* engine.send(child.name, review.instanceId, { _tag: "Begin" })
          yield* usable(review)
        }),
      )
    }).pipe(Effect.provide(db("roll_unstarted"))),
  15000,
)
it.live(
  "a tree upgrade reaches a child that an old server started below its upgraded parent",
  () =>
    Effect.gen(function* () {
      const { old, first, second } = yield* orders
      const run = application("roll_late_child", old)
      const held = yield* run(Effect.andThen(first, unstarted(order)))
      yield* run(Effect.andThen(second, tree().pipe(settle)))
      held.clear()
      const review = yield* run(Effect.andThen(first, born(child.name)))
      yield* run(
        Effect.gen(function* () {
          yield* second
          yield* tree().pipe(settle)
          yield* usable(review)
        }),
      )
    }).pipe(Effect.provide(db("roll_late_child"))),
  15000,
)
it.live(
  "a child that has not started keeps its new name in the upgraded parent",
  () =>
    Effect.gen(function* () {
      const sources = [yield* worker.registration(), yield* firstPlace.registration()]
      const run = application("roll_unstarted_name", sources)
      const held = yield* run(
        Effect.gen(function* () {
          yield* worker.register()
          yield* firstPlace.register()
          return yield* unstarted(boss)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          yield* worker.register()
          yield* secondPlace.register()
          const { committed } = yield* SM.migrateTree({
            declaration: renamePlace,
            rootId: boss.instanceId,
            child: SM.noChildren,
          }).pipe(settle)
          expect(committed.map((c) => c.chartName)).toEqual([secondPlace.name])
          held.clear()
          const kid = yield* born(worker.name)
          const engine = yield* Engine.StatechartEngine
          yield* engine.send(worker.name, kid.instanceId, Finish.make({}))
          expect(yield* engine.awaitTerminal(boss.chartName, boss.instanceId)).toMatchObject({
            _tag: "Done",
            seq: 3,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_unstarted_name"))),
  15000,
)
class Urgent extends State.Atomic<Urgent>()("Review", { reason: Schema.String }) {}
const urgent = Statechart.make(Urgent, {
  input: Schema.String,
  init: ({ input }) => [new Urgent({ reason: input })],
})
class Rush extends State.Atomic<Rush>()("Order") {
  static rules = Rules.of<typeof Rush>()(this, ({ spawn }) => [spawn(urgent, () => "spawned")])
}
const rush = Statechart.make(Rush)
const hurry = Migration.make({
  from: parent,
  to: rush,
  migrationId: "order-rush",
  rejection: Schema.Never,
  migrate: (s) =>
    rush.restore({
      _tag: "Running",
      configuration: [new Rush()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(child)), urgent, "first")],
    }),
})
const again = (reason: string) =>
  Migration.make({
    from: rush,
    to: rush,
    migrationId: "order-" + reason,
    rejection: Schema.Never,
    migrate: (s) =>
      rush.restore({
        _tag: "Running",
        configuration: [new Rush()],
        dispositions: [Migration.retain(Option.getOrThrow(s.child(urgent)), urgent, reason)],
      }),
  })
for (const upgrades of [1, 2])
  it.live(
    "a child that has not started gets the input of the last of " + upgrades + " upgrades",
    () => {
      const prefix = "roll_input_" + upgrades
      const three = { release: "3", build: "app-3" }
      const only = { rootId: order.instanceId, child: SM.noChildren }
      return Effect.gen(function* () {
        const { old, first } = yield* orders
        const current = version(two, one)
        const second = [
          yield* urgent.registration(undefined, current),
          yield* rush.registration(undefined, current),
        ]
        const run = application(prefix, [...old, ...second])
        const held = yield* run(Effect.andThen(first, unstarted(order)))
        const started = (reason: string) =>
          Effect.gen(function* () {
            held.clear()
            const review = yield* born(urgent.name)
            const { states } = yield* (yield* Engine.StatechartEngine).snapshot(
              urgent.name,
              review.instanceId,
            )
            expect(states).toMatchObject([{ reason }])
            expect(yield* settled(order)).toEqual([])
            expect(yield* head(order, () => true)).toMatchObject({ status: "running", incident_id: null })
          })
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of second) yield* engine.register(chart)
            const upgrade = SM.migrateTree({ ...only, declaration: hurry }).pipe(settle)
            expect((yield* upgrade).committed).toHaveLength(1)
            expect((yield* upgrade).committed).toEqual([])
            if (upgrades === 1) yield* started("first")
          }),
        )
        // If it has started, another input is only for its next attempt.
        yield* run(
          Effect.gen(function* () {
            yield* urgent.register(undefined, version(three, one, two))
            yield* rush.register(undefined, version(three, one, two))
            const upgrade = SM.migrateTree({
              ...only,
              declaration: again("second"),
              child: () =>
                Option.some(
                  SM.child(
                    Migration.make({
                      from: urgent,
                      to: urgent,
                      migrationId: "review-three",
                      rejection: Schema.Never,
                      migrate: (s) =>
                        urgent.restore({ _tag: "Running", configuration: s.snapshot.states as never }),
                    }),
                  ),
                ),
            }).pipe(settle)
            expect((yield* upgrade).committed).toHaveLength(3 - upgrades)
            yield* started(upgrades === 1 ? "first" : "second")
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
for (const locked of [false, true])
  it.live(
    "a child starts with its saved input if an upgrade changes that " +
      (locked ? "just before the first step is saved" : "after the start has read it"),
    () => {
      const prefix = "roll_start_" + (locked ? "locked" : "read")
      return Effect.gen(function* () {
        const second = [
          yield* urgent.registration(undefined, version(two, one)),
          yield* rush.registration(undefined, version(two, one)),
        ]
        const run = application(prefix, second)
        const held = yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of second) yield* engine.register(chart)
            return yield* unstarted(order)
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* urgent.register(undefined, version({ release: "3", build: "app-3" }, one, two))
            yield* rush.register(undefined, version({ release: "3", build: "app-3" }, one, two))
            const store = yield* driverStorage
            const paused = yield* Deferred.make<void>()
            const go = yield* Deferred.make<void>()
            const pause = Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(go))
            const take = store.duties.take.bind(store.duties)
            const commit = store.commit.bind(store)
            if (locked)
              store.commit = (who, change) =>
                Effect.andThen(who.chartName === urgent.name ? pause : Effect.void, commit(who, change))
            else store.duties.take = (...args) => Effect.andThen(pause, take(...args))
            held.clear()
            yield* Deferred.await(paused)
            const upgrade = yield* SM.migrateTree({
              declaration: again("second"),
              rootId: order.instanceId,
              child: SM.noChildren,
            }).pipe(Effect.retry({ ...poll, while: () => true }), Effect.forkScoped)
            yield* Effect.sleep("500 millis")
            // The upgrade waits for the locks of the start. SQLite has one transaction at a time.
            const between = postgres && !locked
            expect(upgrade.pollUnsafe() !== undefined).toBe(between)
            yield* Deferred.succeed(go, undefined)
            expect((yield* Fiber.join(upgrade)).committed).toHaveLength(1)
            const review = yield* born(urgent.name)
            const { states } = yield* (yield* Engine.StatechartEngine).snapshot(
              urgent.name,
              review.instanceId,
            )
            const reason = between ? "second" : "spawned"
            expect(states).toMatchObject([{ reason }])
            const { sql, table } = { sql: store.db.sql, table: store.db.table("births") }
            expect(
              yield* sql`SELECT input_json FROM ${table} WHERE child_instance=${review.instanceId}`,
            ).toEqual([{ input_json: JSON.stringify(reason) }])
          }).pipe(Effect.scoped),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
class Quit extends State.Atomic<Quit>()("Order") {}
const quit = Statechart.make(Quit)
const giveUp = Migration.make({
  from: rush,
  to: quit,
  migrationId: "order-quit",
  rejection: Schema.Never,
  migrate: (s) =>
    quit.restore({
      _tag: "Running",
      configuration: [new Quit()],
      dispositions: [Migration.cancel(Option.getOrThrow(s.child(urgent)))],
    }),
})
it.live(
  "a parent can drop a child that got another input and has not started",
  () =>
    Effect.gen(function* () {
      const { old, first } = yield* orders
      const second = [
        yield* urgent.registration(undefined, version(two, one)),
        yield* rush.registration(undefined, version(two, one)),
      ]
      const run = application("roll_input_drop", [...old, ...second])
      const held = yield* run(Effect.andThen(first, unstarted(order)))
      const only = { rootId: order.instanceId, child: SM.noChildren }
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          for (const chart of second) yield* engine.register(chart)
          yield* SM.migrateTree({ ...only, declaration: hurry }).pipe(settle)
        }),
      )
      yield* run(
        Effect.gen(function* () {
          const three = version({ release: "3", build: "app-3" }, one, two)
          yield* urgent.register(undefined, three)
          yield* quit.register(undefined, three)
          const upgrade = SM.migrateTree({ ...only, declaration: giveUp }).pipe(settle)
          expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([quit.name])
          expect((yield* upgrade).committed).toEqual([])
          held.clear()
          expect(yield* settled(order)).toEqual([])
          const review = yield* born(urgent.name)
          expect(yield* head(review, () => true)).toMatchObject({ status: "cancelled", seq: 1 })
          expect(yield* links(review)).toEqual([{ open: 0 }])
          expect(yield* head(order, () => true)).toMatchObject({
            status: "running",
            incident_id: null,
            seq: 3,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_input_drop"))),
  15000,
)
class Strict extends State.Atomic<Strict>()("Worker") {}
const strict = Statechart.make(Strict, { input: Schema.Int, init: () => [new Strict()] })
it.live(
  "a parent can drop a child that the new release cannot start",
  () =>
    Effect.gen(function* () {
      const run = application("roll_unstartable", [
        yield* worker.registration(),
        yield* wide.registration(),
      ])
      const held = yield* run(
        Effect.gen(function* () {
          yield* worker.register()
          yield* wide.register()
          return yield* unstarted(boss)
        }),
      )
      held.clear()
      yield* run(
        Effect.gen(function* () {
          yield* strict.register()
          yield* retired.register()
          // The new server tries to start the child, and cannot read its input.
          yield* owed(boss).pipe(Effect.repeat({ ...poll, until: ([birth]) => birth!.attempts > 1 }))
          const upgrade = SM.migrateTree({ ...alone, declaration: retire }).pipe(settle)
          expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual([retired.name])
          expect((yield* upgrade).committed).toEqual([])
          expect(yield* settled(boss)).toEqual([])
          expect(yield* head(yield* born(worker.name), () => true)).toMatchObject({ status: "cancelled" })
          expect(yield* head(boss, () => true)).toMatchObject({
            status: "running",
            incident_id: null,
            seq: 2,
          })
        }),
      )
    }).pipe(Effect.provide(db("roll_unstartable"))),
  15000,
)
it.live(
  "a child that the new release cannot start parks its upgraded parent",
  () =>
    Effect.gen(function* () {
      const { old, first } = yield* orders
      const run = application("roll_unreadable", old)
      const held = yield* run(Effect.andThen(first, unstarted(order)))
      held.clear()
      yield* run(
        Effect.gen(function* () {
          yield* requiresInput.register(undefined, version(two, one))
          yield* parent.register(undefined, version(two, one))
          expect((yield* tree().pipe(settle)).committed.map((c) => c.chartName)).toEqual([parent.name])
          expect(yield* head(order, (status) => status === "parked")).toMatchObject({ seq: 2 })
          const [incident] = yield* (yield* Engine.StatechartOps).listParked(order.chartName)
          expect(incident!.duties).toMatchObject([{ kind: "Birth", state: "Failed" }])
        }),
      )
    }).pipe(Effect.provide(db("roll_unreadable"))),
  15000,
)
class Numbered extends State.Atomic<Numbered>()("Job", { value: Schema.Int }) {}
const numbered = Statechart.make(Numbered, {
  input: Schema.Int,
  init: ({ input }) => [new Numbered({ value: input })],
})
class Named extends State.Atomic<Named>()("Job", { value: Schema.String }) {}
const named = Statechart.make(Named, {
  input: Schema.String,
  init: ({ input }) => [new Named({ value: input })],
})
class OldShop extends State.Atomic<OldShop>()("Shop") {
  static rules = Rules.of<typeof OldShop>()(this, ({ spawn }) => [spawn(numbered, () => 1)])
}
const oldShop = Statechart.make(OldShop)
class NewShop extends State.Atomic<NewShop>()("Shop") {
  static rules = Rules.of<typeof NewShop>()(this, ({ spawn }) => [spawn(named, () => "spawned")])
}
const newShop = Statechart.make(NewShop)
const rename = Migration.make({
  from: oldShop,
  to: newShop,
  migrationId: "shop-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newShop.restore({
      _tag: "Running",
      configuration: [new NewShop()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(numbered)), named, "new")],
    }),
})
for (const versioned of [true, false])
  it.live(
    "a child whose new input an old server cannot read " +
      (versioned ? "waits for a new server" : "parks its parent without versions, until a redrive"),
    () => {
      const prefix = "roll_input_" + versioned
      return Effect.gen(function* () {
        const [first, second] = versioned ? [version(one), version(two, one)] : []
        const shop = { chartName: oldShop.name, instanceId: "shop" }
        const old = [
          yield* numbered.registration(undefined, first),
          yield* oldShop.registration(undefined, first),
        ]
        const run = application(prefix, old)
        const held = yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of old) yield* engine.register(chart)
            return yield* unstarted(shop)
          }),
        )
        yield* run(
          Effect.gen(function* () {
            // The parent is upgraded, and its child still belongs to an old server.
            yield* (yield* Engine.StatechartEngine).register(old[0]!)
            yield* newShop.register(undefined, second)
            yield* SM.migrateTree({
              declaration: rename,
              rootId: shop.instanceId,
              child: SM.noChildren,
            }).pipe(settle)
            held.clear()
            const tried = yield* owed(shop).pipe(
              Effect.repeat({
                ...poll,
                until: (rows) => !rows.length || rows[0]!.attempts > 1 || rows[0]!.status === "failed",
              }),
            )
            expect(tried).toMatchObject([{ kind: "Birth" }])
            expect(yield* head(shop, () => true)).toMatchObject({
              status: versioned ? "running" : "parked",
            })
          }),
        )
        yield* run(
          Effect.gen(function* () {
            yield* named.register(undefined, second)
            yield* newShop.register(undefined, second)
            const ops = yield* Engine.StatechartOps
            for (const { incidentId } of yield* ops.listParked(shop.chartName))
              yield* ops.redriveParked({
                target: shop,
                expectedIncidentId: incidentId,
                requestId: "old-servers-have-stopped",
              })
            const job = yield* born(named.name)
            const frame = yield* (yield* Engine.StatechartEngine).snapshot(job.chartName, job.instanceId)
            expect(frame.states).toMatchObject([{ value: "new" }])
            expect(yield* settled(shop)).toEqual([])
            expect(yield* head(shop, (status) => status === "running")).toMatchObject({
              incident_id: null,
            })
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
class Recounted extends State.Atomic<Recounted>()("Box", { value: zero, more: zero }) {}
const recounted = Statechart.make(Recounted)
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ spawn }) => [spawn(counted)])
}
const shelf = Statechart.make(Shelf)
class NewShelf extends State.Atomic<NewShelf>()("Shelf") {
  static rules = Rules.of<typeof NewShelf>()(this, ({ spawn }) => [spawn(recounted)])
}
const newShelf = Statechart.make(NewShelf)
const sameBox = Migration.make({
  from: counted,
  to: counted,
  migrationId: "box-two",
  rejection: Schema.Never,
  migrate: () => counted.restore({ _tag: "Running", configuration: [new Counted({ value: 100 })] }),
})
const otherBox = Migration.make({
  from: counted,
  to: recounted,
  migrationId: "box-two",
  rejection: Schema.Never,
  migrate: () => recounted.restore({ _tag: "Running", configuration: [new Recounted({ value: 100 })] }),
})
const sameShelf = SM.migrateTree({
  declaration: Migration.make({
    from: shelf,
    to: shelf,
    migrationId: "shelf-two",
    rejection: Schema.Never,
    migrate: (s) =>
      shelf.restore({
        _tag: "Running",
        configuration: [new Shelf()],
        dispositions: [Migration.retain(Option.getOrThrow(s.child(counted)), counted)],
      }),
  }),
  rootId: "shelf",
  child: () => Option.some(SM.child(sameBox)),
}).pipe(settle)
const otherShelf = SM.migrateTree({
  declaration: Migration.make({
    from: shelf,
    to: newShelf,
    migrationId: "shelf-two",
    rejection: Schema.Never,
    migrate: (s) =>
      newShelf.restore({
        _tag: "Running",
        configuration: [new NewShelf()],
        dispositions: [Migration.retain(Option.getOrThrow(s.child(counted)), recounted)],
      }),
  }),
  rootId: "shelf",
  child: () => Option.some(SM.child(otherBox)),
}).pipe(settle)
for (const [versioned, changed] of [
  [true, false],
  [false, false],
  [false, true],
] as const)
  it.live(
    "a repeated upgrade does not migrate a child that the new release started, " +
      (versioned ? "with" : "without") +
      " versions and with " +
      (changed ? "another" : "the same") +
      " chart",
    () => {
      const prefix = `roll_again_${versioned}_${changed}`
      return Effect.gen(function* () {
        const [first, second] = versioned ? [version(one), version(two, one)] : []
        const old = [
          yield* counted.registration(undefined, first),
          yield* shelf.registration(undefined, first),
        ]
        const current = changed
          ? [
              yield* recounted.registration(undefined, second),
              yield* newShelf.registration(undefined, second),
            ]
          : [yield* counted.registration(undefined, second), yield* shelf.registration(undefined, second)]
        const run = application(prefix, old)
        const held = yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of old) yield* engine.register(chart)
            return yield* unstarted({ chartName: shelf.name, instanceId: "shelf" })
          }),
        )
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            for (const chart of current) yield* engine.register(chart)
            const upgrade = Effect.map(changed ? otherShelf : sameShelf, ({ committed }) =>
              committed.map((c) => c.chartName),
            )
            expect(yield* upgrade).toEqual([shelf.name])
            held.clear()
            const box = yield* born(counted.name)
            for (let i = 0; i < 2; i++) {
              expect(yield* upgrade).toEqual([])
              const { states } = yield* engine.snapshot(box.chartName, box.instanceId)
              expect(states).toMatchObject([{ value: 0 }])
            }
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )
for (const changed of [false, true])
  it.live(
    "without versions a repeated upgrade " +
      (changed
        ? "finds a child that an old server started if"
        : "leaves out a child that an old server started unless") +
      " its chart has changed",
    () => {
      const prefix = "roll_unfound_" + changed
      return Effect.gen(function* () {
        const old = [yield* counted.registration(), yield* shelf.registration()]
        const current = changed
          ? [yield* recounted.registration(), yield* newShelf.registration()]
          : [yield* counted.registration(), yield* shelf.registration()]
        const run = application(prefix, old)
        const upgrade = Effect.map(changed ? otherShelf : sameShelf, ({ committed }) =>
          committed.map((c) => c.chartName),
        )
        const register = (charts: readonly Registration[]) =>
          Effect.flatMap(Engine.StatechartEngine, (engine) =>
            Effect.forEach(charts, (chart) => engine.register(chart)),
          )
        const held = yield* run(
          Effect.andThen(register(old), unstarted({ chartName: shelf.name, instanceId: "shelf" })),
        )
        yield* run(Effect.andThen(register(current), upgrade))
        held.clear()
        const box = yield* run(Effect.andThen(register(old), born(counted.name)))
        yield* run(
          Effect.gen(function* () {
            yield* register(current)
            // With the same chart nobody can tell that it is old. The new release
            // can have started it, and then its data would change twice.
            expect(yield* upgrade).toEqual(changed ? [counted.name] : [])
            const engine = yield* Engine.StatechartEngine
            const { states } = yield* engine.snapshot(box.chartName, box.instanceId)
            expect(states).toMatchObject([{ value: changed ? 100 : 0 }])
          }),
        )
      }).pipe(Effect.provide(db(prefix)))
    },
    15000,
  )

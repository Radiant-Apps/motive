import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Statechart } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  alone,
  bank,
  borrower,
  close,
  desk,
  dismiss,
  idle,
  Lease,
  lender,
  reader,
  readOn,
  setup,
  stop,
  target,
} from "../../motive/test/migration-owed.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage, type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const storage = () =>
  IndexedDbStorage.layer({ database: "owed", namespace: "migration", indexedDB: new IDBFactory() })
const host = (current: readonly Registration[], ...migrationSources: Registration[]) =>
  BrowserStatechartEngine.layer(
    Layer.effectDiscard(
      Effect.flatMap(Engine.StatechartEngine, (engine) =>
        Effect.forEach(current, engine.register, { discard: true }),
      ),
    ),
    { beforeReady: Effect.void, migrationSources },
  )
/** The worker can take a machine over while a migration runs. */
const settled = <A, E extends { readonly _tag: string }, R>(body: Effect.Effect<A, E, R>) =>
  Effect.retry(body, {
    while: (error) => error._tag === "MigrationSourceChanged",
    schedule: Schedule.spaced("20 millis"),
    times: 40,
  })
/** Wait until nothing is due, or until the machine parks. Return what is parked. */
const finish = (who: Target) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const store = yield* IndexedDbStorageService
    const read = Effect.all({ parked: ops.listParked(who.chartName), due: store.listDuties(who) })
    const { parked } = yield* read.pipe(
      Effect.tap(Effect.sleep(10)),
      Effect.repeat({ until: ({ parked, due }) => parked.length > 0 || !due.length }),
      Effect.timeout("10 seconds"),
    )
    return parked.flatMap((p) => p.duties.map((d) => [d.kind, d.state]))
  })
const begin = Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start("Writer", target.instanceId))

it.live(
  "cleans up an Activity cancelled by the migration that stops using its providers",
  () =>
    Effect.gen(function* () {
      const { calls, stopped, lease, file, old } = yield* setup()
      const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
      yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host([old]), { local: true }))
      yield* Effect.gen(function* () {
        expect((yield* settled(BrowserMigration.migrate(stop)))._tag).toBe("Migrated")
        expect(yield* finish(target)).toEqual([])
        expect(calls).toContain("releaseGrant Cancelled")
      }).pipe(Effect.provide(host([next], old), { local: true }))
    }).pipe(Effect.provide(storage())),
  15_000,
)

for (const [what, missing, hook] of [
  ["a lease", "Lease", "releaseGrant"],
  ["a preparation", "File", "abandon"],
  ["a publication", "File", "settle"],
] as const)
  it.live(
    "refuses a chart that lost the handlers for " + what,
    () =>
      Effect.gen(function* () {
        const { calls, stopped, lease, file, old } = yield* setup(hook === "settle" ? "settle" : "prepare")
        const bare = idle.registration()
        const partial = yield* missing === "Lease"
          ? bare.pipe(Effect.provide(file))
          : bare.pipe(Effect.provide(lease))
        const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
        yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host([old]), { local: true }))
        const migrate = settled(BrowserMigration.migrate(stop))
        const refused = yield* Effect.flip(migrate).pipe(
          Effect.provide(host([partial], old), { local: true }),
        )
        expect(refused).toMatchObject({
          _tag: "CheckpointIncompatible",
          phase: "BeforeCommit",
          artifact:
            `The provider "${missing}" still owes work that the new chart cannot finish. ` +
            `Supply its ${hook} handler with the new chart, or let the old release finish the work first.`,
        })
        expect(calls.filter((name) => !name.endsWith("Succeeded"))).toEqual([])
        yield* Effect.gen(function* () {
          expect((yield* migrate)._tag).toBe("Migrated")
          expect(yield* finish(target)).toEqual([])
          // A worker that stops during a call repeats it.
          expect(calls).toContain(hook === "settle" ? "settle" : "releaseGrant Cancelled")
        }).pipe(Effect.provide(host([next], old), { local: true }))
      }).pipe(Effect.provide(storage())),
    15_000,
  )

it.live(
  "an upgrade that needs the new handlers fails while they cannot be made",
  () =>
    Effect.gen(function* () {
      const { calls, stopped, file, old } = yield* setup()
      let broken = true
      const lease = Lease.toLayer(
        Effect.suspend(() => {
          if (broken) return Effect.die(new Error("no connection"))
          return Effect.succeed(
            Lease.of({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: ({ disposition }) =>
                Effect.sync(() => void calls.push("releaseGrant " + disposition)),
            }),
          )
        }),
      )
      const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
      yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host([old]), { local: true }))
      yield* Effect.gen(function* () {
        const migrate = settled(BrowserMigration.migrate(stop))
        expect(yield* Effect.flip(migrate)).toMatchObject({
          _tag: "InvalidRegistrable",
          reason: "ActivationFailed",
        })
        broken = false
        const later = Effect.retry(migrate, {
          while: (error) => error._tag === "InvalidRegistrable",
          schedule: Schedule.spaced("50 millis"),
          times: 100,
        })
        expect((yield* later)._tag).toBe("Migrated")
        expect(yield* finish(target)).toEqual([])
        expect(calls).toContain("releaseGrant Cancelled")
      }).pipe(Effect.provide(host([next], old), { local: true }))
    }).pipe(Effect.provide(storage())),
  15_000,
)

it.live(
  "settles a publication once if its machine of an earlier release was interrupted",
  () =>
    Effect.gen(function* () {
      const { calls, stopped, lease, file, old } = yield* setup("settle")
      const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
      yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host([old]), { local: true }))
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).interrupt(target.chartName, target.instanceId)
        expect(yield* finish(target)).toEqual([])
        expect(calls.filter((name) => name === "settle")).toHaveLength(1)
      }).pipe(Effect.provide(host([next], old), { local: true }))
    }).pipe(Effect.provide(storage())),
  15_000,
)

it.live(
  "refuses to drop the handlers of a provider while another machine holds its lease",
  () =>
    Effect.gen(function* () {
      const { calls, lease } = yield* setup()
      const holding = yield* Deferred.make<void>()
      const open = yield* bank
        .registration(undefined, { access: [desk.authorize({ input: () => true })] })
        .pipe(Effect.provide(lease))
      const closed = yield* bank.registration()
      const kept = yield* bank.registration().pipe(Effect.provide(lease))
      const holder = yield* borrower.registration(
        {
          activities: {
            Borrow: () => Effect.andThen(Deferred.succeed(holding, undefined), Effect.never),
          },
        },
        { slots: { Shared: desk.instance(Statechart.id("bank")) } },
      )
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start("Bank", "bank")
        yield* engine.start("Borrower", "borrower")
        yield* Deferred.await(holding)
      }).pipe(Effect.provide(host([open, holder]), { local: true }))
      const migrate = settled(BrowserMigration.migrate(close))
      // Without the borrower's chart. Its work would run here, find no handler for the lease and park it.
      const refused = yield* Effect.flip(migrate).pipe(Effect.provide(host([closed]), { local: true }))
      expect(refused).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: expect.stringContaining('"Lease" still owes work'),
      })
      yield* Effect.gen(function* () {
        expect((yield* migrate)._tag).toBe("Migrated")
        yield* (yield* Engine.StatechartEngine).interrupt("Borrower", "borrower")
        expect(yield* finish({ chartName: "Borrower", instanceId: "borrower" })).toEqual([])
        // A machine that restarts during the call repeats it.
        expect(new Set(calls)).toEqual(new Set(["releaseGrant Interrupted"]))
      }).pipe(Effect.provide(host([kept, holder]), { local: true }))
    }).pipe(Effect.provide(storage())),
  15_000,
)

for (const [what, migrate] of [
  ["cancels a child that holds a lease", Effect.asVoid(BrowserMigration.migrate(dismiss))],
  [
    "upgrades a child in the same tree",
    BrowserMigration.migrateTree({
      declaration: dismiss.declaration,
      rootId: dismiss.instanceId,
      child: () => Option.some(BrowserMigration.child(readOn)),
    }).pipe(Effect.asVoid),
  ],
] as const)
  it.live(
    "refuses before it " + what,
    () =>
      Effect.gen(function* () {
        const { lease } = yield* setup()
        const holding = yield* Deferred.make<void>()
        const child = yield* reader.registration({
          activities: { Borrow: () => Effect.andThen(Deferred.succeed(holding, undefined), Effect.never) },
        })
        const open = yield* lender.registration().pipe(Effect.provide(lease))
        const bare = yield* alone.registration()
        yield* Effect.gen(function* () {
          yield* (yield* Engine.StatechartEngine).start("Lender", "lender")
          yield* Deferred.await(holding)
        }).pipe(Effect.provide(host([child, open]), { local: true }))
        expect(
          yield* Effect.flip(settled(migrate)).pipe(
            Effect.provide(host([child, bare], open), { local: true }),
          ),
        ).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: expect.stringContaining('"Lease" still owes work'),
        })
        const { heads, receipts } = yield* (yield* IndexedDbStorageService).migration!.family({
          chartName: "Lender",
          instanceId: "lender",
        })
        expect(receipts).toEqual([])
        expect(heads.find((row) => row.chartName === "Reader")).toMatchObject({ status: "running" })
      }).pipe(Effect.provide(storage())),
    15_000,
  )

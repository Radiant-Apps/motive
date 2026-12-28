import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { Statement } from "effect/sql"
import { Migration, State, Statechart } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import {
  Bank,
  Lease,
  alone,
  bank,
  borrower,
  close,
  desk,
  dismiss,
  idle,
  lender,
  reader,
  setup,
  stop,
  target,
} from "../../motive/test/migration-owed.js"
import { one, two, version } from "../../motive/test/message-release.js"
import { layerSingle } from "../src/index.js"

const host = (prefix: string, current: Registration, ...migrationSources: Registration[]) =>
  Layer.effectDiscard(Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(current))).pipe(
    Layer.provideMerge(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 100, migrationSources }),
    ),
  )
/** A machine can commit once more while its last host stops. */
const settled = <A, E extends { readonly _tag: string }, R>(body: Effect.Effect<A, E, R>) =>
  Effect.retry(body, {
    while: (error) => error._tag === "MigrationSourceChanged",
    schedule: Schedule.spaced("50 millis"),
    times: 20,
  })
const migrate = settled(StatechartMigration.migrate(stop))
/** Wait until nothing is due, or until the machine parks. Return what is parked. */
const finish = Effect.gen(function* () {
  const ops = yield* Engine.StatechartOps
  const store = yield* driverStorage
  const read = Effect.all({ parked: ops.listParked("Writer"), due: store.duties.list(target) })
  const { parked } = yield* read.pipe(
    Effect.tap(Effect.sleep(10)),
    Effect.repeat({ until: ({ parked, due }) => parked.length > 0 || !due.length }),
    Effect.timeout("10 seconds"),
  )
  return parked.flatMap((p) => p.duties.map((d) => [d.kind, d.state]))
})
const begin = Effect.gen(function* () {
  yield* (yield* Engine.StatechartEngine).start("Writer", target.instanceId)
})

for (const lost of [false, true]) {
  const prefix = lost ? "mo_lost" : "mo_cancel"
  it.live(
    "cleans up an Activity cancelled by the migration that stops using its providers" +
      (lost ? ", even if the commit is not confirmed" : ""),
    () =>
      Effect.gen(function* () {
        const { calls, stopped, lease, file, old } = yield* setup()
        const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
        yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host(prefix, old), { local: true }))
        yield* Effect.gen(function* () {
          const store = yield* driverStorage
          const commit = store.commitMigration.bind(store)
          if (lost)
            store.commitMigration = (who, change) =>
              Effect.andThen(commit(who, change), Effect.die("connection lost"))
          const result = yield* Effect.exit(migrate)
          expect(result._tag).toBe(lost ? "Failure" : "Success")
          store.commitMigration = commit
          expect((yield* migrate)._tag).toBe("AlreadyMigrated")
          expect(yield* finish).toEqual([])
          expect(calls.toSorted()).toEqual(["abandon", "releaseGrant Cancelled"])
        }).pipe(Effect.provide(host(prefix, next, old), { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    30_000,
  )
}

for (const [prefix, what, missing, hook] of [
  ["mo_release", "a lease", "Lease", "releaseGrant"],
  ["mo_abandon", "a preparation", "File", "abandon"],
  ["mo_publish", "a publication", "File", "settle"],
] as const) {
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
        yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host(prefix, old), { local: true }))
        const refused = yield* Effect.flip(migrate).pipe(
          Effect.provide(host(prefix, partial, old), { local: true }),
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
          expect(yield* finish).toEqual([])
          // A host that stops during a call repeats it.
          expect(new Set(calls)).toEqual(
            new Set(
              hook === "settle"
                ? ["releaseGrant Succeeded", "settle"]
                : ["abandon", "releaseGrant Cancelled"],
            ),
          )
        }).pipe(Effect.provide(host(prefix, next, old), { local: true }))
      }).pipe(Effect.provide(database({ prefix }))),
    30_000,
  )
}

for (const known of [true, false])
  it.live(
    "settles a publication once if its machine of an earlier release was interrupted" +
      (known ? "" : ", even if no registration of that release is left"),
    () => {
      const prefix = "mo_ended_" + known
      return Effect.gen(function* () {
        const { calls, stopped, lease, file, old } = yield* setup("settle")
        const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
        yield* Effect.andThen(begin, stopped).pipe(Effect.provide(host(prefix, old), { local: true }))
        const engine = Engine.StatechartEngine
        const { duties } = yield* driverStorage
        const claim = duties.claim.bind(duties)
        duties.claim = () => Effect.succeed([])
        yield* Effect.flatMap(engine, (e) => e.interrupt("Writer", target.instanceId)).pipe(
          Effect.provide(host(prefix, next, old), { local: true }),
        )
        duties.claim = claim
        expect(
          yield* finish.pipe(Effect.provide(host(prefix, next, ...(known ? [old] : [])), { local: true })),
        ).toEqual([])
        expect(calls.filter((name) => name === "settle")).toHaveLength(1)
      }).pipe(Effect.provide(database({ prefix })))
    },
    30_000,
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
      const both = (current: Registration) =>
        Layer.effectDiscard(
          Effect.flatMap(Engine.StatechartEngine, (engine) =>
            Effect.andThen(engine.register(current), engine.register(holder)),
          ),
        ).pipe(Layer.provideMerge(layerSingle({ clusterPrefix: "mo_foreign_c" })))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start("Bank", "bank")
        yield* engine.start("Borrower", "borrower")
        yield* Deferred.await(holding)
      }).pipe(Effect.provide(both(open), { local: true }))
      const refused = yield* Effect.flip(settled(StatechartMigration.migrate(close))).pipe(
        Effect.provide(both(closed), { local: true }),
      )
      expect(refused).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: expect.stringContaining('"Lease" still owes work'),
      })
      yield* Effect.gen(function* () {
        expect((yield* settled(StatechartMigration.migrate(close)))._tag).toBe("Migrated")
        yield* (yield* Engine.StatechartEngine).interrupt("Borrower", "borrower")
        const store = yield* driverStorage
        yield* store.duties
          .list({ chartName: "Borrower", instanceId: "borrower" })
          .pipe(
            Effect.tap(Effect.sleep(10)),
            Effect.repeat({ until: (due) => !due.length }),
            Effect.timeout("10 seconds"),
          )
        // A machine that restarts during the call repeats it.
        expect(new Set(calls)).toEqual(new Set(["releaseGrant Interrupted"]))
      }).pipe(Effect.provide(both(kept), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mo_foreign" }))),
  30_000,
)

it.live(
  "refuses before it cancels a child that holds a lease",
  () =>
    Effect.gen(function* () {
      const { lease } = yield* setup()
      const holding = yield* Deferred.make<void>()
      const child = yield* reader.registration({
        activities: { Borrow: () => Effect.andThen(Deferred.succeed(holding, undefined), Effect.never) },
      })
      const open = yield* lender.registration().pipe(Effect.provide(lease))
      const bare = yield* alone.registration()
      const both = (current: Registration, ...sources: Registration[]) =>
        Layer.effectDiscard(
          Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(child)),
        ).pipe(Layer.provideMerge(host("mo_child", current, ...sources)))
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start("Lender", "lender")
        yield* Deferred.await(holding)
      }).pipe(Effect.provide(both(open), { local: true }))
      const refused = yield* settled(StatechartMigration.migrate(dismiss)).pipe(
        Effect.flip,
        Effect.provide(both(bare, open), { local: true }),
      )
      expect(refused).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: expect.stringContaining('"Lease" still owes work'),
      })
      const { db } = yield* driverStorage
      expect(yield* db.sql`SELECT open FROM ${db.table("ownership")} WHERE chart_name='Reader'`).toEqual([
        { open: 1 },
      ])
    }).pipe(Effect.provide(database({ prefix: "mo_child" }))),
  30_000,
)

it.live(
  "upgrades a chart with a Resource from a release without a version to later ones that have one",
  () =>
    Effect.gen(function* () {
      const { lease } = yield* setup()
      const first = yield* bank.registration().pipe(Effect.provide(lease))
      const providers = { [first.program.mounts[first.program.providers[0]!]!.id]: "1" }
      const release = ({ lineage }: ReturnType<typeof version>) =>
        bank.registration(undefined, { lineage: { ...lineage, providers } }).pipe(Effect.provide(lease))
      const second = yield* release(version(one))
      const third = yield* release(version(two, one))
      const upgrade = (migrationId: string) =>
        settled(
          StatechartMigration.migrate({
            instanceId: "bank",
            declaration: Migration.make({
              from: bank,
              to: bank,
              migrationId,
              rejection: Schema.Never,
              migrate: (source) =>
                bank.restore({
                  _tag: "Running",
                  configuration: [new Bank()],
                  dispositions: [
                    Migration.retain(Option.getOrThrow(source.resourceProvider(Lease)), Lease),
                  ],
                }),
            }),
          }),
        )
      const open = Effect.flatMap(Engine.StatechartEngine, (e) => e.start(bank.name, "bank"))
      yield* open.pipe(Effect.provide(host("mo_version", first), { local: true }))
      expect(
        yield* upgrade("to-one").pipe(Effect.provide(host("mo_version", second, first), { local: true })),
      ).toMatchObject({ _tag: "Migrated", seq: 2 })
      expect(
        yield* upgrade("to-two").pipe(
          Effect.provide(host("mo_version", third, first, second), { local: true }),
        ),
      ).toMatchObject({ _tag: "Migrated", seq: 3 })
    }).pipe(Effect.provide(database({ prefix: "mo_version" }))),
  30_000,
)

it.live("batches saved provider checks and reports invalid profiles in declaration order", () =>
  Effect.gen(function* () {
    class Bare extends State.Atomic<Bare>()("Writer") {}
    const bare = Statechart.make(Bare)
    const { lease, file } = yield* setup()
    const next = yield* idle.registration().pipe(Effect.provide(Layer.merge(lease, file)))
    yield* Effect.gen(function* () {
      yield* begin
      const { check } = yield* StatechartMigration.MigrationParticipant
      const store = yield* driverStorage
      const { sql } = store.db
      const head = (yield* store.head(target))!
      const request = { target, head, store, migrationId: "check", epoch: "epoch" }
      const queries: string[] = []
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          queries.push(statement.compile()[0])
          return statement
        })
      const added = check!({ ...request, from: bare, to: idle }).pipe(
        Effect.provideService(Statement.CurrentTransformer, capture),
      )
      yield* added
      expect(queries).toHaveLength(3)
      queries.length = 0
      yield* check!({ ...request, from: idle, to: bare }).pipe(
        Effect.provideService(Statement.CurrentTransformer, capture),
      )
      expect(queries).toHaveLength(1)
      const rows = yield* sql<{
        provider_id: string
        ledger_json: string
      }>`SELECT provider_id,ledger_json FROM mo_batch_provider_ledgers ORDER BY provider_id`
      expect(rows).toHaveLength(2)
      const problem = (tag: string) => ({
        _tag: "CheckpointIncompatible",
        artifact: 'The new chart cannot read what is saved for its provider "' + tag + '".',
      })
      const broken = rows.map((row) => ({
        provider_id: row.provider_id,
        ledger_json: JSON.stringify({ ...JSON.parse(row.ledger_json), profile: "invalid" }),
      }))
      yield* sql`UPDATE mo_batch_provider_ledgers AS l SET ledger_json=b.ledger_json
        FROM (${store.db.rows(broken, { provider_id: "text", ledger_json: "text" })}) AS b WHERE l.provider_id=b.provider_id`
      // File sorts first in SQL, but the author declared Lease first.
      expect(yield* Effect.flip(added)).toMatchObject(problem("Lease"))
      const last = rows[1]!
      yield* sql`UPDATE mo_batch_provider_ledgers SET ledger_json=${last.ledger_json} WHERE provider_id=${last.provider_id}`
      expect(yield* Effect.flip(added)).toMatchObject(problem("File"))
      // File's invalid revision must neither mask Lease nor lose its own attribution.
      const fileRow = rows[0]!
      yield* sql`UPDATE mo_batch_provider_ledgers SET ledger_json=${fileRow.ledger_json},revision=9007199254740992
        WHERE provider_id=${fileRow.provider_id}`
      yield* sql`UPDATE mo_batch_provider_ledgers SET ledger_json=${broken[1]!.ledger_json} WHERE provider_id=${last.provider_id}`
      expect(yield* Effect.flip(added)).toMatchObject(problem("Lease"))
      yield* sql`UPDATE mo_batch_provider_ledgers SET ledger_json=${last.ledger_json} WHERE provider_id=${last.provider_id}`
      expect(yield* Effect.flip(added)).toMatchObject(problem("File"))
    }).pipe(Effect.provide(host("mo_batch", next)))
  }).pipe(Effect.provide(database({ prefix: "mo_batch" }))),
)

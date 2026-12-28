import { legacyIncident } from "./legacy-incident.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Logger, Option } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import {
  again,
  evict,
  home,
  inOrder,
  Leave,
  lodgers,
  rooms,
  setup,
  waitFor,
} from "../../motive/test/release-grandchild.js"
import { ClusterMigration, layerSingle } from "@radiantops/motive-cluster"

const live = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(database({ prefix })),
  )
const { instanceId } = home
type Declaration = ReturnType<typeof evict>
const start = (cleanup?: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const test = yield* setup(cleanup)
    const engine = yield* Engine.StatechartEngine
    for (const registration of test.registrations) yield* engine.register(registration)
    yield* engine.start(home.chartName, instanceId)
    yield* test.used("lodger")
    const { db } = yield* driverStorage
    const { sql } = db
    const head = (chartName: string) =>
      Effect.map(
        sql<{ id: string; status: string; incident: string | null }>`SELECT instance_id AS id,status,
          incident_id AS incident FROM ${db.table("heads")} WHERE chart_name=${chartName}`,
        (rows) => rows[0]!,
      )
    return { ...test, db, engine, head, sql }
  })

for (const flats of ["cancel", "keep"] as const)
  it.live(
    flats === "cancel"
      ? "a migration gives back the permit of a machine far below the child that it cancels"
      : "a migration cannot give back the permit of a machine far below a child that it keeps",
    () =>
      Effect.gen(function* () {
        const { calls, head, used } = yield* start()
        const migrate = StatechartMigration.migrate({ instanceId, declaration: evict(flats) }).pipe(again)
        if (flats === "keep") {
          const exit = yield* Effect.exit(migrate)
          expect(String(exit)).toContain("MigrationResourceGrantReleaseRequiresCancelledSubtree")
          expect(calls).toEqual(["use lodger"])
          expect(yield* head(lodgers)).toMatchObject({ status: "running" })
          return
        }
        expect((yield* migrate)._tag).toBe("Migrated")
        yield* used("house")
        expect(calls).toEqual(inOrder)
        expect(yield* head(lodgers)).toMatchObject({ status: "cancelled" })
      }).pipe(Effect.provide(live("release_" + flats))),
    20_000,
  )

for (const [name, run] of [
  [
    "migrate",
    (declaration: Declaration, instanceId: string) =>
      StatechartMigration.migrate({ instanceId, declaration }),
  ],
  [
    "migrateTree",
    (declaration: Declaration, rootId: string) =>
      Effect.map(
        StatechartMigration.migrateTree({ rootId, declaration, child: StatechartMigration.noChildren }),
        (tree) => tree.root,
      ),
  ],
] as const) {
  it.live(
    `${name} waits for a holder whose parent has just left it`,
    () => {
      const logs: unknown[] = []
      return Effect.gen(function* () {
        const { calls, db, engine, head, sql, used } = yield* start(Effect.sleep("150 millis"))
        // As if the lodger were being migrated itself, so that its `Stop` waits until the house is migrated.
        const fences = db.table("migration_fences")
        const { id } = yield* head(lodgers)
        yield* sql`INSERT INTO ${fences}
          (chart_name,instance_id,migration_epoch,root_chart,root_instance,migration_id,status,created_at,updated_at)
          VALUES (${lodgers},${id},'lodger',${home.chartName},${instanceId},'lodger','open',0,0)`
        yield* engine.send(rooms, (yield* head(rooms)).id, Leave.make({}))
        const left = Effect.gen(function* () {
          yield* sql`UPDATE ${fences} SET status='closed' WHERE migration_epoch='lodger'`
          const [edge] = yield* sql`SELECT open FROM ${db.table("ownership")} WHERE instance_id=${id}`
          expect(edge).toEqual({ open: 0 })
          expect((yield* head(lodgers)).status).toBe("running")
        }).pipe(Effect.orDie)
        let first = true
        const once = Effect.suspend(() => {
          if (!first) return Effect.void
          first = false
          return left
        })
        expect((yield* again(run(evict("cancel", once), instanceId)))._tag).toBe("Migrated")
        yield* used("house")
        expect(calls).toEqual(inOrder)
        // The late `Stop` finds that the lodger has ended.
        yield* waitFor(
          Effect.map(
            sql`SELECT id FROM ${db.table("duties")} WHERE kind<>'Activity'`,
            (duties) => !duties.length,
          ),
        )
        const ends = yield* sql`SELECT DISTINCT status,incident_id FROM ${db.table("heads")}
          WHERE chart_name<>${home.chartName}`
        expect(ends).toEqual([{ status: "cancelled", incident_id: null }])
        expect(calls).toEqual(inOrder)
        expect(logs).toEqual([])
      }).pipe(
        Effect.provide(
          live("leaving_" + name.toLowerCase()).pipe(
            Layer.provideMerge(
              Logger.layer([
                Logger.make(({ logLevel, message }) => {
                  if (logLevel !== "Debug" && logLevel !== "Trace") logs.push(message)
                }),
              ]),
            ),
          ),
        ),
      )
    },
    20_000,
  )
  it.live(
    `${name} refuses to give back a permit that is used below a parked machine`,
    () =>
      Effect.gen(function* () {
        const { calls, head } = yield* start()
        const { id } = yield* head(rooms)
        yield* legacyIncident({ chartName: rooms, instanceId: id })
        const { incident } = yield* head(rooms)
        const error = yield* Effect.flip(run(evict("cancel"), instanceId))
        if (name === "migrate")
          expect(error).toMatchObject({
            _tag: "InstanceParked",
            chartName: rooms,
            instanceId: id,
            incidentId: incident,
          })
        else
          expect(error).toMatchObject({ _tag: "MigrationParkedInstance", chartName: rooms, instanceId: id })
        // Nothing has been stopped.
        for (const chart of ["Flat", lodgers])
          expect(yield* head(chart)).toMatchObject({ status: "running" })
        expect(calls).toEqual(["use lodger"])
      }).pipe(Effect.provide(live("parked_" + name.toLowerCase()))),
    20_000,
  )
}

it.live(
  "a cancelChild of your own cannot give back the permit of a machine that still runs",
  () =>
    Effect.gen(function* () {
      const { calls, head } = yield* start()
      yield* legacyIncident({ chartName: rooms, instanceId: (yield* head(rooms)).id })
      const error = yield* Effect.flip(
        StatechartMigration.migrate({
          instanceId,
          declaration: evict("cancel"),
          // Written before `holders` existed.
          cancelChild: ({ birth, child, epoch }) => ClusterMigration.cancelChild({ birth, child, epoch }),
        }),
      )
      expect(error).toMatchObject({ _tag: "ChildMigrationAcknowledgementMismatch" })
      expect(yield* head(lodgers)).toMatchObject({ status: "running" })
      expect(calls).toEqual(["use lodger"])
    }).pipe(Effect.provide(live("own_cancel"))),
  20_000,
)

it.live(
  "a migration that is given up while a holder cleans up can be repeated",
  () =>
    Effect.gen(function* () {
      const tidy = yield* Deferred.make<void>()
      const { calls, head, used } = yield* start(Deferred.await(tidy))
      const migrate = StatechartMigration.migrate({ instanceId, declaration: evict("cancel") })
      const given = yield* again(migrate).pipe(Effect.timeoutOption("500 millis"))
      expect(Option.isNone(given)).toBe(true)
      expect(yield* head(lodgers)).toMatchObject({ status: "cancelled" })
      expect(calls).toEqual(["use lodger"])
      yield* Effect.forkChild(Effect.andThen(Effect.sleep("300 millis"), Deferred.succeed(tidy, undefined)))
      expect((yield* again(migrate))._tag).toBe("Migrated")
      yield* used("house")
      expect(calls).toEqual(inOrder)
    }).pipe(Effect.provide(live("given_up"))),
  20_000,
)

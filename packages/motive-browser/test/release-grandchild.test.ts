import { legacyIncident } from "./legacy-incident.js"
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Engine } from "@radiantops/motive/driver"
import {
  again,
  evict,
  home,
  inOrder,
  Leave,
  lodgers,
  rooms,
  setup,
} from "../../motive/test/release-grandchild.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { IndexedDbDatabase, type HeadRow, type OwnershipRow } from "@radiantops/motive-browser/internal"

const { instanceId } = home
type Test = Effect.Success<ReturnType<typeof setup>>
/** Every machine and every link, also those that a parent has let go. */
const everything = (options: IndexedDbDatabase.Options) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* IndexedDbDatabase.openExisting(options)
      return yield* IndexedDbDatabase.transaction(
        handle,
        ["heads", "ownership"],
        "readonly",
        "strict",
        function* (tx): IndexedDbDatabase.Program<{ heads: HeadRow[]; ownership: OwnershipRow[] }> {
          const heads = yield* IndexedDbDatabase.request(tx.objectStore("heads").getAll())
          return {
            heads,
            ownership: yield* IndexedDbDatabase.request(tx.objectStore("ownership").getAll()),
          }
        },
        (cause) => IndexedDbDatabase.accessError(options, "fixture", "Failed", cause),
      )
    }),
  )
const start = (test: Test, options: IndexedDbDatabase.Options) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const open = (instanceId: string) =>
      Effect.andThen(engine.start(home.chartName, instanceId), test.used("lodger"))
    yield* open(instanceId)
    const image = everything(options)
    const head = (chartName: string) =>
      Effect.map(image, ({ heads }) => heads.findLast((row) => row.chartName === chartName)!)
    return { ...test, engine, head, image, open }
  })
const live = <E, R>(
  database: string,
  body: (test: Effect.Success<ReturnType<typeof start>>) => Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    const options = { database, namespace: "migration", indexedDB: new IDBFactory() }
    const test = yield* setup(Effect.sleep("100 millis"))
    const host = BrowserStatechartEngine.layer(
      Layer.effectDiscard(
        Effect.flatMap(Engine.StatechartEngine, (engine) =>
          Effect.forEach(test.registrations, (registration) => engine.register(registration)),
        ),
      ),
      { beforeReady: Effect.void },
    )
    yield* Effect.flatMap(start(test, options), body).pipe(
      Effect.provide(Layer.provideMerge(host, IndexedDbStorage.layer(options))),
    )
  })

it.live(
  "a migration gives back the permit of a machine far below the child that it cancels",
  () =>
    live("release", ({ calls, head, used }) =>
      Effect.gen(function* () {
        const migrate = BrowserMigration.migrate({ instanceId, declaration: evict("cancel") })
        expect((yield* again(migrate))._tag).toBe("Migrated")
        yield* used("house")
        expect(calls).toEqual(inOrder)
        expect(yield* head(lodgers)).toMatchObject({ status: "cancelled" })
      }),
    ),
  20_000,
)

it.live(
  "a migration cannot give back the permit of a machine far below a child that it keeps",
  () =>
    live("keep", ({ calls, head }) =>
      Effect.gen(function* () {
        const migrate = BrowserMigration.migrate({ instanceId, declaration: evict("keep") })
        const exit = yield* Effect.exit(again(migrate))
        expect(String(exit)).toContain("MigrationResourceGrantReleaseRequiresCancelledSubtree")
        expect(calls).toEqual(["use lodger"])
        expect(yield* head(lodgers)).toMatchObject({ status: "running" })
      }),
    ),
  20_000,
)

it.live(
  "a migration waits for a holder whose parent has just left it",
  () =>
    live("leaving", ({ calls, engine, image, open, used }) =>
      Effect.gen(function* () {
        let met = 0
        // The lodger still runs, but its room has left it. The fence of the migration holds back its `Stop`.
        const look = image.pipe(
          Effect.map(({ heads, ownership }) => {
            const left = new Set(ownership.flatMap((row) => (row.open ? [] : [row.instanceId])))
            for (const row of heads)
              if (row.chartName === lodgers && row.status === "running" && left.has(row.instanceId)) met++
          }),
          Effect.orDie,
        )
        // The `Stop` is quick, so try until the migration was quicker.
        for (let i = 0; met < 3; i++) {
          const id = i ? "home-" + i : instanceId
          if (i) {
            calls.length = 0
            yield* open(id)
          }
          const { heads } = yield* image
          const room = heads.find((row) => row.chartName === rooms && row.status === "running")!
          yield* engine.send(rooms, room.instanceId, Leave.make({}))
          const migrate = BrowserMigration.migrate({ instanceId: id, declaration: evict("cancel", look) })
          expect((yield* again(migrate))._tag).toBe("Migrated")
          yield* used("house")
          expect(calls).toEqual(inOrder)
        }
        const { heads } = yield* image
        const ends = heads.flatMap((row) => (row.chartName === home.chartName ? [] : [row.status]))
        expect(new Set(ends)).toEqual(new Set(["cancelled"]))
      }),
    ),
  20_000,
)

it.live(
  "a migration refuses to give back a permit that is used below a parked machine",
  () =>
    live("parked", ({ calls, head }) =>
      Effect.gen(function* () {
        const { instanceId: id } = yield* head(rooms)
        yield* legacyIncident({ chartName: rooms, instanceId: id })
        const { incidentId } = yield* head(rooms)
        const error = yield* Effect.flip(
          BrowserMigration.migrate({ instanceId, declaration: evict("cancel") }),
        )
        expect(error).toMatchObject({
          _tag: "InstanceParked",
          chartName: rooms,
          instanceId: id,
          incidentId,
        })
        // Nothing has been stopped.
        for (const chart of ["Flat", lodgers])
          expect(yield* head(chart)).toMatchObject({ status: "running" })
        expect(calls).toEqual(["use lodger"])
      }),
    ),
  20_000,
)

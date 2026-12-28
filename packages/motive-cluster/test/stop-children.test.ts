import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import {
  StatechartMigration,
  StatechartStorage,
  type Storage,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import {
  dismiss,
  leave,
  Record,
  stopChildren,
  stopped,
  stopsLater,
  target,
} from "../../motive/test/stop-children.js"
import { layerSingle } from "../src/index.js"

/** The same storage, but a `Stop` of this chart waits until the first delivery fails,
 * or for ever. */
const lateStop = (record: Record, chart: string, never = false) =>
  Layer.effect(
    StatechartStorage,
    Effect.map(driverStorage, (store) => {
      const duties: Storage["duties"] = Object.create(store.duties)
      duties.claim = (grant, now, ...rest) =>
        Effect.gen(function* () {
          const jobs = yield* store.duties.claim(grant, now, ...rest)
          if (grant.chartName !== chart || (record.failed.size && !never)) return jobs
          const stops = jobs.filter((job) => job.kind === "Stop")
          yield* Effect.forEach(stops, (job) => store.duties.release(grant, job, now + 20))
          return jobs.filter((job) => job.kind !== "Stop")
        })
      const view: Storage = Object.create(store, { duties: { value: duties } })
      return storageService(view)
    }),
  )
const runner = ({ charts }: Record, prefix: string) =>
  charts.pipe(
    // A runner finds a Stop that it has put off when it looks for work again.
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 })),
  )
let count = 0
stopChildren((_, record, late) => {
  const prefix = "stop_children_" + ++count
  return runner(record, prefix).pipe(
    Layer.provideMerge(lateStop(record, late)),
    Layer.provideMerge(database({ prefix })),
  )
}, StatechartMigration.migrate(dismiss))

stopsLater(
  "a new runner stops the child while a release is pending",
  (record) => runner(record, "stops_later").pipe(Layer.provide(lateStop(record, target.chartName, true))),
  (record) => runner(record, "stops_later"),
  database({ prefix: "stops_later" }),
)

// Only PostgreSQL can record the failure while another transaction takes its Stop.
it.runIf(postgres)("a Stop that is on its way when a delivery fails is not sent again", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      let sent = 0
      const duties: Storage["duties"] = Object.create(store.duties)
      duties.claim = (...args) =>
        Effect.tap(store.duties.claim(...args), (jobs) =>
          Effect.sync(() => {
            sent += jobs.filter((job) => job.kind === "Stop" && job.chart_name === target.chartName).length
          }),
        )
      duties.take = (id, ...rest) =>
        Effect.gen(function* () {
          const [stop] = yield* sql`SELECT 1 FROM ${store.db.table("duties")}
              WHERE id=${id} AND kind='Stop' AND chart_name=${target.chartName}`
          if (stop) yield* record.until("desk failure", () => record.failed.has("desk"))
          return yield* store.duties.take(id, ...rest)
        })
      const view: Storage = Object.create(store, { duties: { value: duties } })
      const record = new Record()
      yield* leave(record, "ends", "desk").pipe(
        Effect.flatMap((children) => stopped(record, "desk", children)),
        Effect.provide(runner(record, "stop_once")),
        Effect.provideService(StatechartStorage, storageService(view)),
      )
      expect(sent).toBe(1)
    }).pipe(Effect.provide(database({ prefix: "stop_once" }))),
  ),
)

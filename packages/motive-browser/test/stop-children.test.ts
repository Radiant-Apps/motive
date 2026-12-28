import { expect, it } from "@effect/vitest"
import { Effect, Layer, Logger } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { IDBFactory } from "fake-indexeddb"
import {
  dismiss,
  leave,
  parks,
  Record,
  stopChildren,
  stopped,
  stopsLater,
  target,
} from "../../motive/test/stop-children.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

/** The same storage, but a `Stop` of this chart waits until the first delivery fails,
 * or for ever. The step that a `Stop` takes in the clerk can fail too. */
const lateStop = (record: Record, chart: string, { never = false, failures = 0 } = {}) =>
  Layer.effect(
    IndexedDbStorageService,
    Effect.map(IndexedDbStorageService, (store): DatabaseService => ({
      ...store,
      claimDuties: (grant, now, ...rest) =>
        Effect.gen(function* () {
          const jobs = yield* store.claimDuties(grant, now, ...rest)
          if (grant.chartName !== chart || (record.failed.size && !never)) return jobs
          const stops = jobs.filter((job) => job.kind === "Stop")
          yield* Effect.forEach(stops, (job) => store.releaseDuty(grant, job, now + 20))
          return jobs.filter((job) => job.kind !== "Stop")
        }),
      commitStep: (input) =>
        Effect.suspend(() =>
          input.target.chartName === parks("clerk") && input.status === "cancelled" && failures-- > 0
            ? Effect.fail(
                new Engine.StorageError({
                  ...input.target,
                  operation: "commitStep",
                  phase: "BeforeCommit",
                  evidence: [],
                }),
              )
            : store.commitStep(input),
        ),
    })),
  )
const worker = ({ charts }: Record) => BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void })
stopChildren(
  (test, record, late) =>
    worker(record).pipe(
      Layer.provideMerge(lateStop(record, late)),
      Layer.provideMerge(
        IndexedDbStorage.layer({ database: "stop", namespace: test, indexedDB: new IDBFactory() }),
      ),
    ),
  BrowserMigration.migrate(dismiss),
)

it.live("a Stop that fails during a release is logged once and tried again", () =>
  Effect.suspend(() => {
    const record = new Record()
    const told: unknown[] = []
    const logger = Logger.make(({ logLevel, message }) => {
      told.push([logLevel, Array.isArray(message) ? message[0] : message])
    })
    const options = { database: "stop", namespace: "fails", indexedDB: new IDBFactory() }
    return leave(record, "ends", "desk").pipe(
      Effect.flatMap((children) => stopped(record, "desk", children)),
      Effect.tap(() =>
        Effect.sync(() =>
          expect(told).toEqual([["Warn", "The database failed, so this work is tried again."]]),
        ),
      ),
      Effect.provide(
        worker(record).pipe(
          Layer.provide(lateStop(record, target.chartName, { failures: 2 })),
          Layer.provide(IndexedDbStorage.layer(options)),
          Layer.provideMerge(Logger.layer([logger])),
        ),
      ),
    )
  }),
)

stopsLater(
  "a new worker stops the child while a release is pending",
  (record) => worker(record).pipe(Layer.provide(lateStop(record, target.chartName, { never: true }))),
  worker,
  IndexedDbStorage.layer({ database: "stop", namespace: "later", indexedDB: new IDBFactory() }),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

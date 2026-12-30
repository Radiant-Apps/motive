import { Engine } from "@radiantops/motive/driver"
import {
  BrowserInspect,
  BrowserMigration,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "@radiantops/motive-browser"
import { Effect, Layer, Option, Result } from "effect"
import {
  bindings,
  declaration,
  destination,
  original,
  registration,
  stamp,
  type Revision,
} from "./orders.js"

const target = { chartName: "Order", instanceId: "order-42" }
const { chartName, instanceId } = target

export function activate(indexedDB: IDBFactory, key: Revision) {
  return Effect.gen(function* () {
    const database = "motive-release-lab-" + crypto.randomUUID()
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        indexedDB.deleteDatabase(database)
      }),
    )
    const storage = IndexedDbStorage.layer({ database, namespace: "demo", indexedDB })
    const previous = BrowserStatechartEngine.layer(original.toLayer(bindings, { lineage: stamp }), {
      beforeReady: Effect.void,
    }).pipe(Layer.provide(storage))
    const before = yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(chartName, instanceId)
      return yield* engine.snapshot(chartName, instanceId)
    }).pipe(Effect.provide(previous, { local: true }))
    const source = yield* original.registration(bindings, { lineage: stamp })
    const generation = (release?: typeof stamp) =>
      BrowserStatechartEngine.layer(registration(key, release), {
        beforeReady: Effect.void,
        migrationSources: [source],
      }).pipe(Layer.provide(storage))
    const attempt = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const inspect = yield* BrowserInspect
      const read = yield* Effect.result(engine.snapshot(chartName, instanceId))
      const write = Result.isFailure(read)
        ? yield* Effect.result(engine.send(chartName, instanceId, { _tag: "Dispatch" }))
        : undefined
      const head = Option.getOrThrow(yield* inspect.headCheckpoint(target))
      return { read, write, head }
    })
    // The type change intentionally reuses V1's stamp to isolate the codec check.
    // Close that probe before registering the distinct release used for migration.
    const probe =
      key === "type" ? yield* attempt.pipe(Effect.provide(generation(), { local: true })) : undefined
    const release = destination(key)
    const context = yield* Layer.build(generation(release))
    return yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const inspect = yield* BrowserInspect
      const snapshot = engine.snapshot(chartName, instanceId)
      const activation = probe ?? (yield* attempt)
      const migrate = Effect.gen(function* () {
        if (key === "control") return yield* Effect.die("The control opens directly.")
        const receipt = yield* BrowserMigration.migrate({ declaration: declaration(key), instanceId })
        const migrated = Option.getOrThrow(yield* inspect.headCheckpoint(target))
        return { receipt, after: yield* snapshot, release, migrated }
      }).pipe(Effect.provide(context))
      const dispatch = Effect.gen(function* () {
        const ack = yield* engine.send(chartName, instanceId, { _tag: "Dispatch" })
        return { ack, shipped: yield* snapshot }
      })
      return { before, ...activation, migrate, dispatch }
    }).pipe(Effect.provide(context))
  })
}
export type Run = Effect.Success<ReturnType<typeof activate>>

import { sources } from "./sources.js"

// The Playground copies these programs as text. The site never evaluates host imports.
const registration = `
const registration = DocumentChart.toLayer({
  emits: {
    IndexRequested: ({ event, idempotencyKey }) =>
      Effect.log("Index edition", event.edition, idempotencyKey),
  },
})
`
const publish = `
export const publish = Effect.gen(function* () {
  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  return yield* client.send.Publish({ request: "guide-1", edition: 1 })
}).pipe(Effect.provide(live), Effect.scoped)
`

export const memory = `import { StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
${sources.document}${registration}
const live = registration.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
${publish}`

export const cluster = `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { Effect, Layer } from "effect"
${sources.document}${registration}
// Choose one store. Both supply the SqlClient used by layerSingle.
export const postgres = (config: Parameters<typeof StatechartStorage.layerPostgres>[0]) =>
  StatechartStorage.layerPostgres(config)
const storage = StatechartStorage.layerSqlite({ filename: "documents.sqlite" })
const engine = ClusterStatechartEngine.layerSingle().pipe(Layer.provideMerge(storage))
const live = registration.pipe(Layer.provideMerge(engine))
${publish}
await Effect.runPromise(publish)
`

export const resident = `import {
  BrowserStatechartClient, BrowserStatechartEngine, IndexedDbStorage,
  runResident, type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
${sources.document}${registration}
const storage = IndexedDbStorage.layer({
  database: "documents", namespace: "guide", durability: "strict",
})
const generation = BrowserStatechartEngine.layer(registration, {
  beforeReady: Effect.log("Recovered the guide"),
}).pipe(Layer.provideMerge(storage))

// Call from the SharedWorker entry point with its global scope.
export const serve = (worker: SharedWorkerHostLike) =>
  Effect.runFork(runResident(generation, {
    worker, locks: navigator.locks,
  }))

// In each tab, provide this Layer to the client program.
// Give each build's worker its own URL, or a tab can join an earlier one.
const live = BrowserStatechartClient.layerResident({
  workerUrl: "/documents.worker.js", workerName: "documents",
})
${publish}`

export const readiness = `import { Rules, State, Statechart } from "@radiantops/motive"
import { ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import { StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import { Deferred, Effect, Layer, Schema } from "effect"

const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", {})
const rules = Rules.of<typeof Order>()
class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ entry }) => [entry().emit(ReceiptRequested)])
}
const OrderChart = Statechart.make(Order)
const target = { chartName: OrderChart.name, instanceId: "order-42" }

// Run in a fresh directory. Keep the SQL file across both engine scopes.
const storage = StatechartStorage.layerSqlite({ filename: "orders.sqlite" })
const host = () => ClusterStatechartEngine.layerSingle().pipe(Layer.provideMerge(storage))

const recover = Effect.gen(function* () {
  const entered = yield* Deferred.make<void>()
  yield* Effect.gen(function* () {
    yield* OrderChart.register({
      emits: {
        ReceiptRequested: () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
      },
    })
    const order = (yield* OrderChart.client)(Statechart.id(target.instanceId))
    yield* order.start()
    yield* Deferred.await(entered)
  }).pipe(Effect.provide(host(), { local: true }))

  // The successor can scan and serve even if delivery never returns.
  return yield* Effect.gen(function* () {
    yield* OrderChart.register({ emits: { ReceiptRequested: () => Effect.never } })
    const recovery = yield* RecoveryReadiness
    yield* recovery.awaitReady
    const inspect = yield* StatechartInspect
    const head = yield* inspect.headCheckpoint(target)
    const jobs = yield* inspect.outboxPending(target)
    return {
      ready: true,
      seq: head?.seq,
      pending: jobs.map(({ destination, status, seq }) => ({ destination, status, seq })),
    }
  }).pipe(Effect.provide(host(), { local: true }))
})

const report = await Effect.runPromise(recover.pipe(Effect.timeout("20 seconds")))
console.log(JSON.stringify(report))
`

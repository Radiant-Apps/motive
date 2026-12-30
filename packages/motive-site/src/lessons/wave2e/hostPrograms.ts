import { sources } from "./sources.js"

// The Playground copies these programs as text. The site never evaluates host imports.
export const memory = `import { StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"

${sources.document}

const registration = DocumentChart.toLayer({
  emits: {
    IndexRequested: ({ event, idempotencyKey, stamp }) =>
      Effect.log("Index edition", event.edition, { idempotencyKey, seq: stamp.seq }),
  },
})

const live = registration.pipe(
  Layer.provideMerge(
    StatechartEngine.layerMemoryWith({
      timelineRetention: 100,
      mailboxCapacity: 4096,
    }),
  ),
)

export const publish = Effect.gen(function* () {
  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  const ack = yield* client.send.Publish({ request: "guide-1", edition: 1 })
  const history = yield* client.timeline({ fromSeq: 1, limit: 10 })
  return { ack, steps: history.entries.length }
}).pipe(Effect.provide(live), Effect.scoped)
`

export const cluster = `import { ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import { ProviderFence, StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import { Effect, Layer } from "effect"

${sources.document}

// Single-node SQLite store. Supplies StatechartStorage, StatechartInspect, and the shared SqlClient.
const storage = StatechartStorage.layerSqlite(
  { filename: "documents.sqlite" },
  { stepRetention: 100, redeliveryWindowMs: 600_000 },
)

// For multi-runner PostgreSQL, swap \`storage\` for \`postgresStore(config)\` with max >= 3 connections
// and pass \`{ runnerStorage: "sql", fence }\` to \`ClusterStatechartEngine.layerSingle\`.
export const postgresStore = (config: Parameters<typeof StatechartStorage.layerPostgres>[0]) =>
  StatechartStorage.layerPostgres(config, { stepRetention: 100, redeliveryWindowMs: 600_000 })

export const fencedEmit = (
  fence: ProviderFence,
  upsertOnce: (edition: number, key: string) => Effect.Effect<void, unknown>,
) =>
  DocumentChart.toLayer({
    emits: {
      IndexRequested: ({ event, idempotencyKey }) =>
        fence.current(Effect.orDie(upsertOnce(event.edition, idempotencyKey))).pipe(
          Effect.catchTag("StorageError", (err) =>
            err.operation === "StaleProviderEpoch"
              ? Effect.logWarning("Dropped stale runner write", { edition: event.edition })
              : Effect.die(err),
          ),
          Effect.orDie,
        ),
    },
  })

const registration = DocumentChart.toLayer({
  emits: {
    IndexRequested: ({ event, idempotencyKey, redelivery }) =>
      Effect.log("Index edition", event.edition, { idempotencyKey, redelivery }),
  },
})

// layerSingle installs TimelySqlMessageStorage on the same SqlClient supplied by \`storage\`.
const engine = ClusterStatechartEngine.layerSingle({
  recoveryIntervalMillis: 2_000,
  rediscoverMillis: 1_000,
}).pipe(Layer.provideMerge(storage))

const live = registration.pipe(Layer.provideMerge(engine))

export const publish = Effect.gen(function* () {
  const readiness = yield* RecoveryReadiness
  yield* readiness.awaitReady

  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  const ack = yield* client.send.Publish({ request: "guide-1", edition: 1 })

  const inspect = yield* StatechartInspect
  const head = yield* inspect.headCheckpoint({
    chartName: DocumentChart.name,
    instanceId: "guide",
  })
  return { ack, headSeq: head?.seq ?? 0 }
}).pipe(Effect.provide(live), Effect.scoped)

await Effect.runPromise(publish)
`

export const resident = `import {
  BrowserInspect,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"

${sources.document}

// --- Worker entry point (documents.worker.ts) ---
const registration = DocumentChart.toLayer({
  emits: {
    IndexRequested: ({ event, idempotencyKey, redelivery }) =>
      Effect.log("Index edition", event.edition, { idempotencyKey, redelivery }),
  },
})

const storage = IndexedDbStorage.layer({
  database: "documents",
  namespace: "guide",
  durability: "strict",
  retention: 100,
})

const generation = BrowserStatechartEngine.layer(registration, {
  beforeReady: Effect.log("Recovered guide store"),
}).pipe(Layer.provideMerge(storage))

// Call from the SharedWorker entry point with \`self\`.
// Motive derives the Web Lock automatically from database + namespace.
export const serve = (worker: SharedWorkerHostLike) =>
  Effect.runPromise(
    runResident(generation, {
      worker,
      locks: navigator.locks,
      maximumRequestsPerTab: 1024,
      maximumStreamsPerTab: 256,
      inboxCapacity: 4096,
    }),
  ).finally(() => worker.close?.())

// --- Tab entry point (app.ts) ---
// Give each release its own workerUrl so new tabs never join an older sealed vocabulary.
const tabLive = BrowserStatechartClient.layerResident({
  workerUrl: "/documents.worker.js",
  workerName: "documents",
})

export const publishFromTab = Effect.gen(function* () {
  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  const ack = yield* client.send.Publish({ request: "guide-1", edition: 1 })

  const inspect = yield* BrowserInspect
  const pending = yield* inspect.outboxPending({
    chartName: DocumentChart.name,
    instanceId: "guide",
  })
  return { ack, pendingDuties: pending.length }
}).pipe(Effect.provide(tabLive), Effect.scoped)
`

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

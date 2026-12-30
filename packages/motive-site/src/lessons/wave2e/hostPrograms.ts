import { sources } from "./sources.js"

// The Playground copies these programs as text. The site never evaluates host imports.
export const memoryWiring = `const registration = DocumentChart.toLayer({
  emits: {
    IndexRequested: ({ event }) => Effect.log("Index edition", event.edition),
  },
})

const live = registration.pipe(
  Layer.provideMerge(
    StatechartEngine.layerMemoryWith({
      timelineRetention: 25,
      mailboxCapacity: 512,
    }),
  ),
)`

export const memory = `import { StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"

${sources.document}

${memoryWiring}

export const publish = Effect.gen(function* () {
  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  const ack = yield* client.send.Publish({ request: "guide-1", edition: 1 })
  const history = yield* client.timeline({ fromSeq: 1, limit: 10 })
  return { ack, steps: history.entries.length }
}).pipe(Effect.provide(live), Effect.scoped)
`

export const clusterWiring = `const storage = StatechartStorage.layerSqlite({
  filename: "documents.sqlite",
})
const engine = ClusterStatechartEngine.layerSingle().pipe(
  Layer.provideMerge(storage),
)
const live = registration.pipe(
  Layer.provideMerge(engine),
)`

export const fenceWiring = `const fencedEmit = (fence: ProviderFence, sql: SqlClient.SqlClient) =>
  DocumentChart.toLayer({
    emits: {
      IndexRequested: ({ event, idempotencyKey }) =>
        Effect.gen(function* () {
          const grant = yield* Effect.serviceOption(CurrentGrant)
          if (Option.isNone(grant)) return yield* Effect.die("Missing activation grant")
          const write = sql\`INSERT INTO editions (delivery, edition)
            VALUES (\${idempotencyKey}, \${event.edition})
            ON CONFLICT (delivery) DO NOTHING\`
          yield* fence.mutate(grant.value, write)
        }).pipe(Effect.orDie),
    },
  })`

export const cluster = `import { ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import { CurrentGrant, ProviderFence, StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import { Effect, Layer, Option, Schedule } from "effect"
import { SqlClient } from "effect/sql"

${sources.document}

${fenceWiring}

// The index uses the same SQLite database and fence as the engine.
const registration = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql\`CREATE TABLE IF NOT EXISTS editions (
      delivery TEXT PRIMARY KEY, edition INTEGER NOT NULL
    )\`
    return fencedEmit((yield* StatechartStorage).fence, sql)
  }),
)

// For multiple runners, use layerPostgres with maxConnections >= 3.
// Set runnerStorage: "sql" on layerSingle. Give each shardingConfig a distinct
// runnerAddress and the same shardsPerGroup. Share both table prefixes.
${clusterWiring}

export const publish = Effect.gen(function* () {
  yield* (yield* RecoveryReadiness).awaitReady
  const client = (yield* DocumentChart.client)(Statechart.id("guide"))
  yield* client.start()
  const ack = yield* client.send.Publish({ request: "guide-1", edition: 1 })
  const inspect = yield* StatechartInspect
  const head = yield* inspect.headCheckpoint({
    chartName: DocumentChart.name,
    instanceId: "guide",
  })

  // The receipt confirms the commit. Wait separately for delivery.
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ edition: number }>\`SELECT edition FROM editions\`.pipe(
    Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("10 seconds"),
  )
  return { outcome: ack.outcome, headSeq: head?.seq, indexed: rows.map(row => row.edition) }
}).pipe(Effect.provide(live), Effect.scoped)

console.log(JSON.stringify(await Effect.runPromise(publish)))
`

export const residentWiring = `const storage = IndexedDbStorage.layer({
  database: "documents",
  namespace: "editor",
  durability: "strict",
  retention: 25,
})

const generation = BrowserStatechartEngine.layer(registration, {
  beforeReady: Effect.log("Recovered editor store"),
}).pipe(Layer.provideMerge(storage))`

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

${residentWiring}

// Call from the SharedWorker entry point with \`self\`.
// Motive derives the Web Lock automatically from database + namespace.
export const serve = (worker: SharedWorkerHostLike) =>
  Effect.runPromise(
    runResident(generation, {
      worker,
      locks: navigator.locks,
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

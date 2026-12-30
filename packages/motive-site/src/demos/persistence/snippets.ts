export const storage = `import { ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import {
  SqlStatechartStorage,
  StatechartInspect,
  StatechartStorage,
} from "@radiantops/motive-storage"
import { Effect, Layer } from "effect"
import type { SqlClient, SqlError } from "effect/sql"
import { OrderChart } from "./order.js"

// Share an existing SqlClient Layer across Motive storage, Cluster,
// and your own application tables.
export const clusterOverSharedSql = (
  sqlLayer: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>,
) => {
  const storage = SqlStatechartStorage.layerWith({
    prefix: "orders",
    stepRetention: 100,
    redeliveryWindowMs: 600_000,
    receiptTtlMs: 86_400_000,
  }).pipe(Layer.provideMerge(sqlLayer))

  return ClusterStatechartEngine.layerSingle({
    runnerStorage: "sql",
  }).pipe(Layer.provideMerge(storage))
}

// Supply a read-only SqlClient for the existing orders tables.
export const inspectOrders = Effect.gen(function* () {
  const inspect = yield* StatechartInspect
  const target = { chartName: OrderChart.name, instanceId: "order-42" }
  const head = yield* inspect.headCheckpoint(target)
  const pending = yield* inspect.outboxPending(target)
  return { seq: head?.seq, pendingCount: pending.length }
}).pipe(Effect.provide(StatechartInspect.layerWith({ prefix: "orders" })))

// Disposable local demo only. Logging acknowledges the duty without
// writing a receipt to the ledger. Never point this at live orders.
export const singleRunnerSqlite = ClusterStatechartEngine.layerSingle().pipe(
  Layer.provideMerge(
    StatechartStorage.layerSqlite(
      { filename: "orders-demo.sqlite" },
      { prefix: "orders", stepRetention: 100, receiptTtlMs: 86_400_000 },
    ),
  ),
)

export const bootDemo = Effect.gen(function* () {
  yield* OrderChart.register({
    emits: {
      ReceiptRequested: ({ event }) => Effect.logInfo("demo receipt", event),
    },
  })
  yield* (yield* RecoveryReadiness).awaitReady
}).pipe(Effect.provide(singleRunnerSqlite))`

export const receiver = `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import {
  CurrentGrant,
  ProviderFence,
  StatechartStorage,
  type Failure,
} from "@radiantops/motive-storage"
import { Effect, Layer, Option } from "effect"
import type { SqlClient } from "effect/sql"
import { OrderChart } from "./order.js"

// fence.current() reads CurrentGrant from context and checks
// (epoch, startId) in the same SQL transaction as the write.
export const writeReceiptOnce = (
  fence: ProviderFence,
  receiptSql: SqlClient.SqlClient,
  orderId: string,
  approvalId: string,
  approver: string,
  idempotencyKey: string,
) =>
  fence.current(
    receiptSql\`
      INSERT INTO order_receipts (idempotency_key, order_id, approval_id, approver)
      VALUES (\${idempotencyKey}, \${orderId}, \${approvalId}, \${approver})
      ON CONFLICT (idempotency_key) DO NOTHING
    \`,
  )

export const fencedApprovalHost = (
  receiptSql: SqlClient.SqlClient,
  chartStorage: Layer.Layer<StatechartStorage | SqlClient.SqlClient, Failure>,
) => {
  // May point at a separate SQL database from the chart store.
  const fence = new ProviderFence(receiptSql, { prefix: "receipts" })

  const initReceiver = Layer.effectDiscard(
    Effect.gen(function* () {
      yield* fence.initialize()
      yield* receiptSql\`
        CREATE TABLE IF NOT EXISTS order_receipts (
          idempotency_key TEXT PRIMARY KEY,
          order_id TEXT NOT NULL,
          approval_id TEXT NOT NULL,
          approver TEXT NOT NULL
        )
      \`
    }),
  )

  const registration = OrderChart.toLayer({
    emits: {
      ReceiptRequested: ({ event, idempotencyKey }) =>
        Effect.gen(function* () {
          // Cluster injects CurrentGrant into each activation's runtime context.
          // Reading it with serviceOption keeps CurrentGrant out of static Layer requirements.
          const grant = yield* Effect.serviceOption(CurrentGrant)
          if (Option.isNone(grant)) {
            return yield* Effect.die("Missing activation grant")
          }
          yield* writeReceiptOnce(
            fence,
            receiptSql,
            event.orderId,
            event.approvalId,
            event.approver,
            idempotencyKey,
          ).pipe(Effect.provideService(CurrentGrant, grant.value))
        }).pipe(Effect.orDie),
    },
  })

  const engine = ClusterStatechartEngine.layerSingle({
    runnerStorage: "sql",
    fence,
  }).pipe(Layer.provideMerge(chartStorage))

  return registration.pipe(Layer.provideMerge(engine), Layer.provide(initReceiver))
}`

export const worker = `import {
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { OrderChart } from "./order.js"

declare const self: SharedWorkerHostLike

const storage = IndexedDbStorage.layer({
  database: "motive-orders",
  namespace: "approvals",
  durability: "strict",
  retention: 100,
})

// Demo only. A real ledger must persist the receipt before acknowledging.
export const generation = BrowserStatechartEngine.layer(
  OrderChart.toLayer({
    emits: { ReceiptRequested: ({ event }) => Effect.logInfo(event) },
  }),
  { beforeReady: Effect.void },
).pipe(Layer.provideMerge(storage))

Effect.runFork(
  runResident(generation, {
    worker: self,
    locks: navigator.locks,
  }),
)`

export const rpc = `import { View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Effect, Schema } from "effect"
import { Approve, OrderChart, selectApproval } from "./order.js"

const ApprovalSummary = Schema.Struct({
  approvalId: Schema.NonEmptyString,
  approver: Schema.NonEmptyString,
})

export const OrderSurface = View.make(OrderChart)
  .withView("approval", selectApproval, {
    schema: ApprovalSummary,
    error: Schema.Never,
  })
  .withSend(Approve)

export const OrderRpc = ViewRpc.make(OrderSurface)

export const approveAndRead = (handle: ReturnType<typeof OrderRpc.client>) =>
  Effect.gen(function* () {
    const ack = yield* handle.send.Approve({
      approvalId: "appr-order-42-v1",
      approver: "Ada Chen",
    })
    // Wait until the projected read is at or past the committed approval.
    return yield* handle.read("approval", { after: ack.position })
  })`

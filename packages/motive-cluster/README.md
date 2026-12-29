# @radiantops/motive-cluster

Durable Effect Cluster runner for Motive state machines on SQLite or PostgreSQL 18.4, with atomic checkpoint + outbox commits, shard failover, timely deadline wakes, and operator recovery.

```sh
pnpm add @radiantops/motive-cluster @radiantops/motive-storage @radiantops/motive effect@~4.2.1
```

Requires matching `@radiantops/motive` and `@radiantops/motive-storage` versions and `effect@~4.2.1`. Because this package reads Effect Cluster's lock table and indexes its message table, validate new Effect patch releases in a test cluster before production rollout.

## Start a runner

```ts
import { Effect, Layer } from "effect"
import { State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage } from "@radiantops/motive-storage"
import { layerSingle, RecoveryReadiness } from "@radiantops/motive-cluster"

class Draft extends State.Atomic<Draft>()("Draft") {}
const chart = Statechart.make(Draft)
const storage = StatechartStorage.layerSqlite({ filename: "drafts.sqlite" })
const live = layerSingle().pipe(Layer.provideMerge(storage))

const program = Effect.gen(function* () {
  yield* chart.register()
  yield* (yield* RecoveryReadiness).awaitReady
  const driver = yield* Engine.StatechartEngine
  return yield* driver.start(chart.name, "42")
})
await Effect.runPromise(program.pipe(Effect.provide(live)))
```

- **Single vs. multi-runner:** Use `layerMemory()` for tests, `layerSingle()` with SQLite for one runner, or `layerSingle({ runnerStorage: "sql", shardingConfig })` with shared PostgreSQL 18.4, matching shard counts, matching storage/`clusterPrefix`, and distinct `runnerAddress` values across runners.
- **PostgreSQL requirements:** `runnerStorage: "sql"` requires `maxConnections >= 3` (`SqlRunnerStorageNeedsThreeConnections`) because shard leases and `LISTEN` each hold a connection. Put the owning schema first in `search_path`, enable `keepAlive`, and configure `idle_in_transaction_session_timeout` above your longest step so a frozen runner releases locks promptly.
- **Shard failover:** Healthy runners take over a dead runner's shards once its lease expires (35 seconds by default via `shardingConfig.shardLockExpiration`).

### `layerSingle` defaults

| Option                                 | Default    | Purpose                                                              |
| -------------------------------------- | ---------- | -------------------------------------------------------------------- |
| `runnerStorage`                        | `"memory"` | Runner registry backend (`"sql"` required for multi-runner clusters) |
| `shardingConfig.shardsPerGroup`        | `16`       | Total shards distributed across runners                              |
| `mailboxCapacity`                      | `4,096`    | In-memory entity mailbox cap (overflow waits in SQL)                 |
| `recoveryIntervalMillis`               | `2,000`    | Background recovery scan interval                                    |
| `maximumDynamicOccurrencesPerInstance` | `4,096`    | Combined `.each` + `.batch` member cap per instance                  |
| `trace`                                | `true`     | Persist executed rule traces for inspection                          |

## Sharing an app with Effect Cluster

Effect memoizes `Sharding.layer` per layer graph. If your application also runs Effect Cluster entities or workflows, **provide `ClusterStatechartEngine.layerSingle()` to your entities and workflows** instead of building a second `Sharding.layer`:

```ts
import { Effect, Layer } from "effect"
import { ClusterSchema, Entity } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"

const Orders = Entity.make("Orders", [Rpc.make("Place").annotate(ClusterSchema.Persisted, true)])
const orders = Orders.toLayer({ Place: () => Effect.log("Placed") })
const app = orders.pipe(
  Layer.provideMerge(ClusterStatechartEngine.layerSingle()),
  Layer.provide(StatechartStorage.layerMemory()),
)

const program = Effect.gen(function* () {
  const client = yield* Orders.client
  yield* client("42").Place()
})
await Effect.runPromise(program.pipe(Effect.provide(app)))
```

If you must keep a separate Cluster for your own entities, isolate it with `Layer.fresh(cluster)`, give it a distinct SQL table prefix, bind its clients on that Cluster, and keep workflows on Motive's Cluster:

```ts
import { Context, Effect, Layer } from "effect"
import {
  ClusterSchema,
  Entity,
  RunnerHealth,
  Runners,
  RunnerStorage,
  Sharding,
  ShardingConfig,
  SqlMessageStorage,
} from "effect/cluster"
import { Digest } from "effect/crypto"
import { Rpc } from "effect/rpc"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"

const Orders = Entity.make("Orders", [Rpc.make("Place").annotate(ClusterSchema.Persisted, true)])
class OrdersClient extends Context.Service<OrdersClient, Effect.Success<typeof Orders.client>>()(
  "OrdersClient",
) {}

const cluster = Sharding.layer.pipe(
  Layer.provide(Runners.layerNoop),
  Layer.provide([
    SqlMessageStorage.layerWith({ prefix: "orders" }),
    RunnerStorage.layerMemory,
    RunnerHealth.layerNoop,
  ]),
  Layer.provide([ShardingConfig.layer(), Digest.layerWebCrypto]),
)
const orders = Layer.merge(
  Orders.toLayer({ Place: () => Effect.log("Placed") }),
  Layer.effect(OrdersClient, Orders.client),
).pipe(Layer.provide(Layer.fresh(cluster)))
const app = Layer.merge(ClusterStatechartEngine.layerSingle(), orders).pipe(
  Layer.provide(StatechartStorage.layerMemory()),
)

const program = Effect.gen(function* () {
  const client = yield* OrdersClient
  yield* client("42").Place()
})
await Effect.runPromise(program.pipe(Effect.provide(app)))
```

Never point two Clusters at the same SQL tables. Running two Motive storages in one process also requires wrapping the second engine in `Layer.fresh(...)`.

## Idempotent retries

To safely retry after a lost reply, give each distinct business command a `PrimaryKey` (or `messageId` on `engine.send`) and resend the exact same event address, key, and payload:

```ts
import { Effect, PrimaryKey, Schema } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import { layerMemory } from "@radiantops/motive-cluster"

class Pay extends Schema.TaggedClass<Pay>()("Pay", {
  paymentId: Schema.String,
  cents: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.paymentId
  }
}
const rules = Rules.of<typeof Invoice>()
class Invoice extends State.Atomic<Invoice>()("Invoice", {
  paid: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Pay).update(Invoice, ({ state, event }) => ({ paid: state.paid + event.cents })),
  ])
}
const chart = Statechart.make(Invoice, { accepts: [Pay] })

const program = Effect.gen(function* () {
  yield* chart.register()
  const invoice = (yield* chart.client)(Statechart.id("42"))
  const payment = { paymentId: crypto.randomUUID(), cents: 1_999 }
  yield* invoice.send.Pay(payment)
  // The same key again, so the invoice still has one payment.
  yield* invoice.send.Pay(payment)
})
await Effect.runPromise(program.pipe(Effect.provide(layerMemory())))
```

- **Valid receipt, same bytes:** Returns the original committed position.
- **Valid receipt, different bytes:** Fails with `Conflict`.
- **Expired receipt (`receiptTtlMs`):** Fails with `ReceiptExpired` so stale retries never duplicate work.
- **Refused commands:** Leave no receipt and evaluate fresh on retry.

## Shutdown and execution boundaries

Provide shared infrastructure layers (such as database pools) beneath the engine and register charts above it so incoming traffic stops first while in-flight work finishes draining:

```ts fragment
const Orders = OrderChart.toLayer(
  Effect.gen(function* () {
    const pool = yield* Pool
    return { activities: { Charge: () => pool.charge } }
  }),
)
export const app = Orders.pipe(Layer.provideMerge(EngineLive), Layer.provide(PoolLive))
```

Allow more than `shardingConfig.entityTerminationTimeout` (15 seconds default) before `SIGKILL`. Keep decision hooks (guards, producers, codecs, timer resolvers) fast and replayable; run external I/O inside Activities and Resource handlers.

| Boundary   | Rules                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| Activation | Runs per instance load; failing setup isolates only that machine (`InvalidRegistrable`) without parking it.  |
| Decision   | Runs inside the joint SQL transaction (`READ COMMITTED`); awaiting own or peer mailboxes fails fast.         |
| Read       | Decodes checkpoints in a read transaction; View projection and `authorize` run after the transaction closes. |
| Worker     | Runs outside the claim transaction; Activities and Resource hooks can await peers and retry on crash.        |

## Recovery, Views, and operations

- **Joint transactions:** State checkpoints, member deltas, receipts, outbox duties, and Cluster replies commit through one shared `SqlClient` (`JointTransactionRequiresSharedSqlClient`).
- **Views & causal reads:** `readView` with `{ after: position }` waits up to 30 seconds by default (`readAfterTimeoutMillis`) before failing with `PositionMismatch`; live observations share batched polling queries and continue waiting.
- **Resource publication & fencing:** Cancelled holders finish cleanup and `releaseGrant` before the next waiter starts; pair `CurrentGrant` with [`ProviderFence`](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-storage/README.md) and monotonic [`order`](https://motive.radiantops.com/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) for external stores.
- **Parking & outbox redrive:** Only roots park (`StatechartOps.listParked`, `redriveParked`, `interruptParked`). Failed outbound notifications, `abandon`, `releaseGrant`, and settlements retry independently (default: 10 attempts, 200 ms to 30 s) and can be inspected via `outboxPending` and requeued via `redriveOutbox`.

### What will a redrive repeat?

Inspect the failed duty in `listParked`. Call `redriveParked` with the current `expectedIncidentId` and a fresh `requestId`. If the answer is `Queued`, follow `ops.disposition(target, requestId)` to the final outcome.

- **Root Activity.** Repair the handler and redrive the failed Activity. If its replay commits and clears the incident, the disposition is `ReplayCommitted`.
- **Child defect.** The child has already committed its outcome. Redrive delivers that same `ChildOutcome` to the parent. With no recovery rule the result is `StillParked`, even if you repaired the child. Give the parent an `on(Child.Defect, NeedsReview)` rule and a way to start a fresh child if appropriate.

A machine can reach `Done` or `Error` while the provider still owes compensation. Check `outboxPending` for pending and exhausted settlements before treating external cleanup as complete.

## Upgrade a running machine

The [Account migration](https://motive.radiantops.com/docs/versioning-and-migrations/migrations#successor-registration) keeps an existing review deadline when new accounts get a longer delay.

1. Recreate the old registration with `AccountV1.registration(bindingsV1, { lineage: previous })`. Keep the original release and build identifiers. Pass that registration to `layerSingle({ migrationSources: [original] })` on the same store.
2. Register the successor with `AccountV2.register(bindingsV2, { lineage })`. Give it a distinct build and list compatible senders in `readsMessagesFrom`. Run `StatechartMigration.migrate` to convert the checkpoint.
3. In the migration, look up each original occurrence. For `spawn(peers.Step)`, use `source.child(peers.Step)`. Looking up `source.child(StepChart)` can miss the token because the closed implementation is a different handle. For a timer, `Review.as("BalanceReview")` changes its runtime name. Retain the old token against that new occurrence to keep the original deadline.

See [OPERATIONS.md](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md) for deep runbooks on rolling deployments, held events, setup failures, viewer polling, resident memory caps, and PostgreSQL message limits.

# @radiantops/motive-cluster

Run the Motive driver and operator interfaces on persisted Effect Cluster entities. This Node.js package requires matching `@radiantops/motive` and `@radiantops/motive-storage` versions and a 4.2 release of Effect, 4.2.1 or later. It reads Effect Cluster's lock table and indexes its message table, so test a new Effect patch release before you deploy it.

```sh
pnpm add @radiantops/motive-cluster @radiantops/motive-storage @radiantops/motive effect@~4.2.1
```

## Start one runner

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

Keep the layer alive for as long as the runner should handle work. Registration supplies the executable chart and its bindings. Register child and provider charts too. `RecoveryReadiness.awaitReady` requests a scan over the local registrations and assignments. A change during the scan triggers another pass. Its completion means the scan succeeded. Jobs, timers and external effects can still be pending. The runner also scans on a schedule. A scan that fails is logged, and the next one still runs.

Use `layerMemory()` for an ephemeral runner and SQL database. For multiple runners, give each a separate `StatechartStorage.layerPostgres` connected to the same database and storage prefix. Use `layerSingle({ runnerStorage: "sql", shardingConfig })` with the same shard count on all participants. The Cluster tables take the storage prefix followed by `_cluster`, unless you give a `clusterPrefix`. The storage saves the Cluster prefix it first runs with, and a process with another one is refused at startup. Assign each participant its own `shardingConfig.runnerAddress`. Each layer hosts one runner. Persisted requests and replies travel through SQL with the no-op network transport. The default uses in-memory runner registration, suitable for a single runner. The lower-level `layerWith` accepts an existing `Sharding` service. That host is responsible for the joint transaction and deadline index provided by `TimelySqlMessageStorage.layerWith`. If your app has a Cluster of its own, see [An app with its own Cluster](#an-app-with-its-own-cluster). If `TimelySqlMessageStorage.layerWith` also made the `Sharding`, the engine takes the runner address, the Cluster prefix and `runnerStorage` from it. If you build or wrap `Sharding` yourself, give `layerWith` the same `clusterPrefix` and `runnerStorage` as the host. If its `runnerStorage` is `"sql"` and that of the host is not, the engine can take the shards for lost. Requests then wait, and the log repeats `Defect in entity, restarting` with the address of the machine.

With `runnerStorage: "sql"`, each runner holds a lease on its shards and keeps renewing it. After a crash, a runner with a different `runnerAddress` can take those shards over only once the lease has ended, by default 35 seconds after the last renewal. Their machines then continue by themselves, after a little more time for reassignment and recovery. A replacement with the same address does not have to wait for the lease. Reuse an address only after the old runner has stopped. A lower `shardingConfig.shardLockExpiration` shortens the wait, but makes it more likely that another runner takes over while a paused one is still alive. While a call such as `start()` waits for a machine that this runner does not hold, the runner logs a warning after about five seconds and then once a minute. It names each runner that holds the lease and says when that runner last renewed it.

A runner that freezes in the middle of a database transaction keeps its locks until it wakes up or its connection ends. Meanwhile the other runners may get none of the free shards, even after its lease has ended. PostgreSQL ends such a transaction if you set `idle_in_transaction_session_timeout`, for example with `ALTER ROLE app SET idle_in_transaction_session_timeout = '60s'`. It is off by default. The other runners then take the shards over about 60 seconds after the freeze, and never before the lease has ended. The setting applies to every connection that the role opens from then on, so also to other transactions of your app and to its migration tools. It does not limit how long a single statement runs. **Set it well above the longest time that a step of your app can wait between two queries,** for example in a codec, a policy or a timer binding. A healthy runner whose step waits longer loses its transaction too. An awaited send then fails with `StorageError`. An event sent with `{ discard: true }` is dropped if that happens in 100 tries.

On PostgreSQL, `runnerStorage: "sql"` needs a pool of at least three connections. The leases and `LISTEN` keep one each. A `PgClient.layer` with a smaller `maxConnections` fails at startup with `SqlRunnerStorageNeedsThreeConnections`. A runner that waits for its tables to be prepared also logs a warning. A connection that stops answering without closing can hold a call up for a long time, and sometimes for good. Set `keepAlive` in the PostgreSQL configuration to find such connections sooner.

On PostgreSQL, put the schema that owns this app's Cluster tables first in `search_path`. Give the storage in each independent schema its own prefix or isolate their search paths. With `search_path = tenant, public`, two engines using the same queue can apply commands to the wrong machine. Before migration or polling, `TimelySqlMessageStorage.layerWith` checks that every visible Cluster table it needs belongs to the current schema. If you supply your own `Sharding` to `layerWith`, check its storage isolation before starting it. Motive cannot inspect the tables behind an external service.

`layerSingle` uses these defaults:

| Option                                 | Default    | What it sets                                                             |
| -------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| `runnerStorage`                        | `"memory"` | Where runners register. With several runners, use `"sql"`                |
| `shardingConfig.shardsPerGroup`        | 16         | The number of shards that the runners share                              |
| `mailboxCapacity`                      | 4,096      | How many messages one machine holds in memory. More wait in the database |
| `recoveryIntervalMillis`               | 2,000      | The pause between two scans for work that was missed                     |
| `maximumDynamicOccurrencesPerInstance` | 4,096      | How many `.each` and `.batch` members one machine can have               |
| `trace`                                | `true`     | Whether each saved step also lists the rules it took, for inspection     |

## An app with its own Cluster

This is about apps that use Effect's `Sharding.layer` themselves, for example for entities or workflows. Effect builds that layer once in each layer graph, so such an app and its machines share one Cluster. The one that is built first decides which:

- **Yours:** Motive refuses to start with "Another Effect Cluster runs in this layer graph". No event has been accepted and no machine opened by then.
- **Motive's:** your entities run on it, and their messages are in its tables. The settings of your own Cluster have no effect.

With `Layer.merge`, which one is first can change from one start to the next. It can also depend on the database, so an app can start on SQLite in development and be refused on PostgreSQL. **So change such an app even if it starts today.**

**Run your entities on the Cluster of the machines.** Remove your own `Sharding.layer`, and provide the layer of the engine to your entities, their clients and your workflows:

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

**Two Clusters are harder to get right,** so keep your own only if you need its settings or tables. The types do not show a mistake here, and it can lose messages:

- **Give your Cluster other tables,** as `prefix` does below.
- **Make every client of your entities on your Cluster,** as `OrdersClient` does below. `layerSingle` provides its own `Sharding`, so `Orders.client` anywhere else in the app sends to Motive's Cluster, which does not know `Orders`. That call ends with `Entity type 'Orders' not registered`, up to two minutes after the start and later at once, and its message is lost.
- **Run your workflows on the Cluster of the machines,** also if your entities stay on yours. Effect starts a workflow on the `Sharding` of the code that calls `execute`, not on that of `ClusterWorkflowEngine.layer`, and later calls follow the first one. With your workflows on your Cluster, one call from elsewhere in the app can send all of them to Motive's, where they are lost too.
- **Use `Layer.fresh(cluster)` in one place only.** Each use starts another Cluster on the same tables.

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

**Never give two Clusters the same tables.** By default, each one starts to answer messages for entities that it does not know with an error one or two minutes after it starts, and they are lost. Before you change the layers, look for messages of your entities that still wait, and for workflows that have paused, in the tables of both, with your prefix in place of `cluster`. Effect's own prefix is `cluster` by default. That of Motive is described above.

```sql
SELECT m.entity_type, COUNT(*) FROM cluster_messages m
LEFT JOIN cluster_replies r ON r.id = m.last_reply_id
WHERE (m.processed = false OR r.payload LIKE '%"Suspended"%')
  AND m.entity_type NOT LIKE 'Statechart/%' GROUP BY m.entity_type;
```

If there are some, keep your entities and workflows on the Cluster with that table, or let the old version finish them first.

An app with two storages needs two Clusters of Motive, also without a Cluster of its own. Put the second engine in `Layer.fresh`, as in `Layer.fresh(ClusterStatechartEngine.layerSingle(second))`. Without it, startup fails with `StorageAlreadyUsesAnotherClusterPrefix` or `JointTransactionRequiresSharedSqlClient`.

## Shut down

Keep each registration open for the life of the app. Build the server on top of the chart Layer and provide services such as a database pool below the engine. The server then stops accepting requests first and the pool stays open while the engine finishes its work.

```ts fragment
const Orders = OrderChart.toLayer(
  Effect.gen(function* () {
    const pool = yield* Pool
    return { activities: { Charge: () => pool.charge } }
  }),
)
export const app = Orders.pipe(Layer.provideMerge(EngineLive), Layer.provide(PoolLive))
```

Each step uses the newest open registration when it begins. Once the last registration closes, new starts and sends fail with `RuntimeStopped`. Saved work waits for the next registration. Allow more than `shardingConfig.entityTerminationTimeout` (15 seconds by default) before killing the process. Activity cleanup can take longer. Keep it short and independent of services that are shutting down.

See [registration lifetimes and shutdown](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#shut-down) for overlapping registrations, request scopes and work in flight.

## When a machine cannot be set up

The setup of a machine is the Effect that you pass to `register` or `toLayer`, together with the Effects behind its Resources and Ports. It runs for each machine that the runner loads, and again when you register the chart again. **If it fails or does not end, only that machine waits,** together with work of other machines that needs one of its Resources. All others go on, also those of the same chart. The machine does not park.

| What reaches the machine                                                        | While its setup fails                                             | While its setup runs           |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------ |
| `start`, and a `send` that waits for its result                                 | Fails with `InvalidRegistrable` and the reason `ActivationFailed` | Waits                          |
| A `send` with `{ discard: true }`                                               | Is accepted and held, in order                                    | Is accepted and held, in order |
| `interrupt`, `redriveParked`, `interruptParked` and reads                       | Work                                                              | Work                           |
| A migration, unless it needs the setup itself                                   | Works                                                             | Works                          |
| Its timers, Activities, emitted events and the results of its work and children | Wait                                                              | Wait                           |

A `send` that repeats an earlier one with the same key and content gets its receipt in both cases, as long as the receipt is valid.

Use a timeout on the setup Effect if a service can stall. Retry an awaited send only for the failure you intended to handle.

```ts fragment
engine.send(chart.name, id, event, { messageId }).pipe(
  Effect.retry({
    while: (error) => error._tag === "InvalidRegistrable" && error.reason === "ActivationFailed",
    schedule: Schedule.spaced("1 second"),
  }),
)
```

A registration change can interrupt an old setup. Before purging a machine, stop sending to it and wait for open calls to finish. A caller still waiting for setup can otherwise start a new machine under the same ID. See [setup failures and retries](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#when-a-machine-cannot-be-set-up) for pending Resources, cleanup and emitted events.

## Commit and recovery

Persisted unary decisions run with `ClusterSchema.WithTransaction`. The decision, member deltas, receipt, obligations, intent rows, persisted wakeups and Cluster reply use one Effect SQL client. Constructing the bundled message layer with a different client fails, and so does an engine whose storage has another client than its Cluster. The error is `JointTransactionRequiresSharedSqlClient`. Build one storage layer and provide it to both, because each call of `StatechartStorage.layerPostgres` makes a client of its own. The worker claims a cohort in a separate transaction, releases it, then runs handlers. Use fast, replayable codec, policy and timer bindings during a decision. Perform external I/O in Activities and provider handlers. They can run again after failure. Deduplicate at the destination and install a cooperating provider fence for cross-process authority. On PostgreSQL, a decision runs at the isolation level Read Committed. Entities of your own that you register beside the machines keep the level of the client.

The engine schedules the earliest absolute deadline in each committed batch and discovers earlier deadlines on local commits, PostgreSQL notifications and reassignment. Durable SQL scans backstop missed notifications. Active keyed rosters update after commit. A cold activation reads the current roster, and a full `.each` mapping can still do work proportional to its size.

An awaited send reports the result of the step. With `{ discard: true }`, success means the event was stored. Later work for the machine can wait behind an outage, migration, missing registration, failed setup or parked instance. Held events have no expiry or queue limit. A decision failure, an expired receipt or a key conflict can cause the runner to drop a stored event. Use awaited sends when the caller needs the result. See [held events, retries and drops](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#commit-and-recovery).

After a crash a new runner can repeat an Activity or outbound delivery. Forward the handler's `idempotencyKey` to the destination. For `settle` and `releaseGrant` use `commit.id` to recognize repeats. For `abandon` use the provider and grant. Keep database copies isolated from production destinations because they can reuse those keys. See [deliveries and deadlines](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#deliveries-and-deadlines).

### Events that only the new release knows

Migrate running machines before sending new events. An older runner holds an accepted event it cannot decode. Later events, timers and messages between parent and child can wait behind it. An awaited send can fail with `CheckpointIncompatible` and artifact `Event`. Inspect `StatechartInspect.outboxPending` for duties of kind `Send` with source `Held`. A rollback can leave every runner unable to read the event. See [rolling deployments and rollback](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#events-that-only-the-new-release-knows).

If the stored checkpoint of a machine does not match the registered chart, an awaited send that needs to open it fails with `CheckpointIncompatible`. The machine's due Activities, timers and other work that needs the checkpoint stay pending and unparked while other machines on the runner continue. Migrate the machine, or start a runner with the matching release, and the work resumes. The recovery scan retries it with growing pauses of up to a minute.

On PostgreSQL, use the same `maxMessageSize` on every client. An oversized checkpoint leaves the last good step intact. An oversized reply can fail after commit. See [message limits and recovery](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#postgresql-message-limits).

## Repeating a send

If a reply is lost, the machine may already have applied the event. **Use the same key and encoded content from the first send through every retry.** For example, give each payment its own payment ID. An order ID would give two payments on the same order the same key.

- With `client.send`, including a View's client, define a `PrimaryKey` on the event class as in `Pay` below. The client has no `messageId` option.
- With `engine.send`, Motive uses the event's `PrimaryKey` automatically. If you also pass `messageId`, it must match or the send fails with `MalformedEvent`. For events without a `PrimaryKey`, pass `messageId` on every attempt.

**While updating Motive one server at a time, pass the key as `messageId` on the first `engine.send` and every retry.** Older senders omit the key unless you supply it. Older runners already honor a key in the request. Once every sender is updated, you can omit `messageId` for events with a `PrimaryKey`.

Each unkeyed request counts separately, including one still in the queue. If the first attempt might have gone out without a key, check what happened before retrying. A snapshot alone cannot rule out a pending request.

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

### What a retry returns

The machine saves a receipt for each keyed event it handles. A refused event leaves no receipt and can be handled later. For the same machine, event name and key, an awaited send checks the receipt before taking another step.

- **Valid receipt, same content.** You get the original position. `engine.send` returns a receipt without `result` or `meta`. Check `"result" in ack` before reading either field.
- **Valid receipt, different content.** The send fails with `Conflict`. Motive compares the encoded JSON, ignoring the order of object fields.
- **Expired receipt.** The send fails with `ReceiptExpired`, even if the content differs. Receipts have no expiry unless you set `receiptTtlMs`.
- **Purged receipt or machine.** The event can count again and may recreate a purged machine. Avoid retries if either may have been purged.

An awaited retry can also meet a machine that takes no step now, for example while [its setup](#when-a-machine-cannot-be-set-up) runs or fails. If its receipt is still valid and the content is the same, you get the original position then too. Any other retry can wait for the setup, or fail with `InvalidRegistrable`. If the chart has no open registration, any retry can fail with `RuntimeStopped`. Neither error tells whether an earlier try was applied, so send again later with the same key.

With `{ discard: true }`, a successful send tells you the request was stored. The runner [logs and drops](#commit-and-recovery) a later conflict or an event whose receipt has expired.

### When a send fails with `CheckpointIncompatible`

Look at the `phase` of the error:

- **`Reply`.** The event was handled and saved. Only its result could not be read, usually because the server that runs the machine has another release of the chart. This is normal during a rolling update with several servers, whichever of the two has the newer release. It ends when all servers and machines are on one release. Repeat the send only with the key of the first send. You then get its receipt. Without a key, first check on a server that can read the machine whether it has the event.
- **`BeforeCommit` or `Read`.** This send did not apply the event. If it was a repeat, an earlier try can still have applied it, so keep using the same key.

### When app releases disagree

Keep the key and encoded content stable across releases, including the fields used to derive the key. If you need to change how you derive it, use a new event name for new events. Changing the name on a retry also bypasses the original receipt.

- **Awaited sends.** A retry with the original key recovers the receipt, `Conflict` or `ReceiptExpired` even when the runner derives a different key. Without a record under the submitted key, a mismatched `PrimaryKey` gives `MalformedEvent`. A send that needs the checkpoint can fail with `CheckpointIncompatible`.
- **Discarded sends.** A runner checks the accepted key first. If the runner applies the event under a different key, it records both keys with the same position and expiry. A retry that supplies only a new key cannot identify an earlier submission recorded only under the old key.

### What the sender checks

For a plain encoded event, `engine.send` decodes it on the sending server before storing the request if you omit `messageId` or use `{ discard: true }`. This includes events without a `PrimaryKey`. An awaited send with an explicit `messageId` leaves decoding to the runner. The runner decodes the event before applying it.

- **Handle failures where you send.** An unknown event name gives `EventTagMustBelongToChartAlphabet`. A missing or non-string `_tag` or invalid fields give `MalformedEvent`. A key that is too long gives `KeyTooLong`. A request rejected by the sender never reaches the runner's `ErrorReporter`.
- **Register the chart on every runner.** A runner sends with its newest open registration. If it never registered the chart, the send fails with `ChartNotRegistered`. If all registrations have closed, it fails with `RuntimeStopped`. On a client-only node with `shardingConfig.runnerAddress` set to `Option.none()`, use `yield* engine.declare(chart)` or `yield* chart.client`. The runner that holds the shard handles the command.
- **Provide the schema's services when you declare or register the chart.** If a machine uses a Resource from another chart through `slots`, declare that provider chart on the client before reading the machine. Motive sets no timeout for the sender's decoder. Keep it fast and safe to run twice.
- **Both servers decode the JSON representation.** Object fields with value `undefined` disappear. Array holes and `undefined` entries become `null`. Even with `{ discard: true }`, the sender rejects the event if the schema rejects that JSON.

## Resource publication and cleanup

Before each external `prepare`, the runner records the attempt, provider and a digest of the field path while the Activity claim is current. The marker contains no material or prepared key. Preparation runs after that transaction commits. The provider must make repeated calls under the same grant and path safe. A recovered handler can run again while the attempt is still live.

The decision that stops the attempt commits each prepared path to publication or assigns one keyless `abandon` per unused provider scope. The latter gets an empty path and the original grant. Deduplicate cleanup by grant, and publication by commit. A different set of paths for the same provider on redelivery can leave material outside the proposed manifest. The runner refuses that publication and retains the attempt for operator recovery.

A lost reply is inconclusive. Committed path evidence remains available after settlement and diary pruning. Cancellation can suppress the outcome while the provider still owes publication. A pending cleanup survives a crash; a failing cleanup follows the outbound redelivery policy, appears in `StatechartInspect.outboxPending`, and is requeued via `Engine.StatechartOps.redriveOutbox`. A new owner installs its grant before resuming external work. A cooperating provider must fence delayed writes and remember its own deduplication results.

A cancelled Activity frees its slot in the ledger at once, but the next holder's handler waits. The runner calls `releaseGrant` after the old handler has stopped and finished its cleanup, and starts the next holder after that call is recorded. A machine on another runner checks again at least every second. To find what is holding a slot, look for a `Release` duty on the machines that used it. `StatechartInspect.outboxPending` shows waiting, running and exhausted deliveries. A start that has waited for five seconds also logs a warning with the provider and the machines it waits for. A failed `releaseGrant` follows the outbound redelivery policy. If it exhausts its attempts, repair the handler and pass the row ID to `redriveOutbox`. The next holder waits until a successful release is recorded, so make the handler succeed when there is nothing left to release. A machine parked for a decision defect still runs its `Release` duties.

When a runner dies or loses its shard during cleanup, the next owner calls `releaseGrant` and hands the slot on. The old handler may still be running on the lost runner. Have the resource refuse it with `CurrentGrant` and a [`ProviderFence`](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-storage/README.md). A paused runner can wake up after its work has moved. It checks that it still owns the work before it starts a handler that was waiting. A small window remains, and in that window only the fence lets the resource refuse the older runner.

Expiry follows the retained provider and generation across owner exit, child cancellation and restart. Recovery also checks overdue keys whose expiry job is missing. Acknowledgement or consumption removes the exact scheduled job in its transaction. Duplicate alarms cannot end a later generation in the ledger. Calls to `settle` can still arrive out of order, so a store must [compare `order`](https://motive.radiantops.com/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) before one replaces a value or deletes one that can come back. That holds for one provider's lifetime, so do not reuse an instance ID after a purge. A closed child can retire an owed delivery or expire a retained key. Its parent's Stop takes priority over the ordinary held queue after Park resolves.

## Calls from a binding

An awaited `engine.send` to the current mailbox fails before admission with `RequestRoutingUnavailable` and operation `AwaitedOwnMailboxSend`. Use a raised event within the decision, a discarded send for a later turn or the Activity's supplied `send` for acknowledged progress.

The SQL transaction adds one restriction. A timer resolver that awaits a peer send gets `AwaitedPeerMailboxSendDuringTransaction`. The peer cannot rely on seeing the caller's uncommitted envelope. Even a resolver run before taking locks could commit that peer command and then repeat it after a conflict, or leave it committed when this decision rolls back. Put the call in a handler when the peer must acknowledge it. That introduces an extra turn and makes the peer response unavailable to the current decision.

| Boundary   | What can run here                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Activation | Scoped chart, Port and Resource builders run beside the turns of a machine, when a runner loads it and again when it changes to a newer registration. They can wait for the answer of another machine. If that machine waits for this one too, neither goes on. A failed build releases acquisitions with the failing exit. Everything that waits shares one build.                  |
| Decision   | Initialization, guards, producers, route selection, timer and expiry resolvers, key and scope checks, provider access policies, child retry evaluation, codecs and plan encoding can repeat under the decision locks. Keep them fast and replayable. Awaited driver commands, reads and operator calls using the transaction fail promptly with an operation-specific routing error. |
| Read       | Decoding and checkpoint validation, including historical ledger reconstruction, run inside the read transaction with the same wait restriction. View projection and authorization run after it closes.                                                                                                                                                                               |
| Worker     | Activity handlers, Activity retry evaluation, emit delivery, acquisition, release, preparation, abandonment and settlement run outside the claim transaction. They can await peers. A supplied Activity send carries its own delivery cursor.                                                                                                                                        |

## Replies, views and operations

A unary View read with an `after` position waits up to 30 seconds for that position, then fails with `PositionMismatch`. Set `readAfterTimeoutMillis` on the runner to change the limit. Live observations continue waiting.

See [resident machines](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#resident-machines) for memory limits and [stored requests and replies](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/OPERATIONS.md#stored-requests-and-replies) for retention and missing replies.

- After a lost reply, follow [Repeating a send](#repeating-a-send). A failure decoding the remote result can occur after commit. Check `CheckpointIncompatible.phase` and `StorageError.phase` before retrying.
- `readView` and `observeView` accept an inclusive position floor. Authorization runs for every eligible frame before equal projected values are suppressed. An unreachable floor gives `PositionMismatch`. Privileged `changes({ after })` resumes strictly after a cursor. On `ChangesHistoryGap` take a current snapshot and resubscribe. Reads and streams use SQL outside the mailbox.
- **Waiting viewers share a query.** This includes `observe`, `observeView`, `changes`, `awaitTerminal` and a `readView` waiting for its floor. A server checks up to 1,000 viewers per query and pauses 20 ms between passes. Even one idle viewer can cause about fifty queries a second. New waits trigger extra checks. A local step wakes viewers of that machine directly and prompts a check of Resource ledgers. Each viewer reads its own machine with its own permissions. This works without `LISTEN`.
- **An ordinary `observe` selection follows the steps in order.** Like `changes`, it goes through the retained steps. A Resource ledger selection follows the latest ledger and can skip intermediate steps. It also sees changes made by other machines.
- **If a shared query fails, viewers read for themselves.** The server requests cancellation after five seconds. A second after failure it wakes the viewers still waiting for an answer from that pass. Repeated immediate failures can delay a step from another server by about two seconds. A stalled query or a backlog can take longer. The server logs at most one warning per minute. If a viewer's own read fails, it ends with that error.
- **A viewer can end with `CheckpointIncompatible` even when its machine has taken no step.** Another release may have changed a Resource the machine uses to a form this server cannot read. Ledger viewers use the frequent checks. For the others the server pauses ten seconds between checks. The server compares Resource versions in batches. When a version changes, each affected viewer reads its own machine again, even for ordinary Resource use. The server spreads these reads out so that other machines can still make progress. A local step can wake a viewer before its turn. Ten seconds is the pause between passes. A backlog or a busy database adds to the delay.
- `Engine.StatechartOps` lists parked roots and reads incidents and dispositions. A child reports a decision defect to its parent. Failed outbound deliveries have separate retry budgets. An incident holds no error text, because it can be private. The runner logs the original error with its stack and the incident ID. If a child's failure parked its parent, the parent's entry names the child, and the child's entry has the error. A runner that takes the work over can log it again. Authorize operator actions in the host. Supply the current `expectedIncidentId` and a stable `requestId` to redrive or interrupt. A redrive can select one failed `dutyId` and leave other failures parked. Interruption applies to the entire instance. It preserves a previously committed terminal result and leaves committed notifications, messages to a parent, resource wakes and provider settlements due. An event that the interrupt itself emits [can be dropped](#when-a-machine-cannot-be-set-up) if this release has no handler for it. A queued redrive can fail again. Check its recorded disposition. A redrive ends when none of the work it selected remains. Until then the machine refuses awaited sends that need a new step with `InstanceParked`, and holds events sent with `{ discard: true }`. While a root is parked, a new awaited send or interrupt to a child fails with `InstanceParked` naming the root and its `incidentId`. A discarded send to the child waits in line during an open redrive and otherwise fails with `InstanceParked`. A second redrive of the same root gives `ParkIncidentConflict`. Repeat the first request with its `requestId` to read its disposition. An interrupt with a new `requestId` can replace a queued redrive, whose disposition becomes `Superseded`. If a redrive needs a checkpoint this release cannot open, its disposition becomes `StillParked` and a new incident takes further requests. Other work selected with it may not have run. Use `redriveOutbox` separately for notifications and settlements. Held deliveries drain in order before fresh commands can pass them.
- **An incident does not hold back the `Stop` of a child that the machine has left.** The child stops while the machine is still parked, whether the machine has ended or goes on. If the child used a Resource, its handler stops first and `releaseGrant` follows.
- **An interrupt ends the machine.** Check outstanding deliveries separately. A notification, `abandon`, `releaseGrant` or settlement can still be due. Set `redelivery: { maxAttempts, schedule }` in the registration options to override ten attempts with exponential delays from 200 ms to 30 seconds. The schedule receives a zero-based failure index and returns milliseconds. Inspect `outboxPending` for exhausted rows and their redacted `last_error`. Use `redriveOutbox(chartName, instanceId, [id])` to requeue a repaired delivery with its original idempotency key.
- If an Activity finishes while a machine above it is parked, its result is not saved. If it is still current after the redrive, it can run again. Use its `idempotencyKey`, so that its outside effects do not happen twice.
- A handler that a redrive runs must not wait for a step of a machine below, for example for a report from its Activity. That step waits for the redrive, so the redrive stays `Queued`. `interruptParked` gets you out: it ends the machine, and the redrive becomes `Superseded`. With a time limit of its own, the handler fails instead, and the machine stays parked.
- A retained diary is optional. When a remote caller needs a full decision whose exact frame has already been pruned, the driver reports an after-commit storage failure. Receipt replay remains independent of diary retention.

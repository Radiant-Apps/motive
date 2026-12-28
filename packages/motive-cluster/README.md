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

Provide the services that your handlers use last, below the engine. The engine then closes first, and no handler fails because its connection pool has closed. An Activity that still runs is interrupted, and the next runner starts it again. A timer binding that waits for a service can hold the runner open until `shardingConfig.entityTerminationTimeout` ends its machine, after 15 seconds by default. So can one that waits for its own setup to close, because the runner first stops its machines and then closes what their setup has opened. The cleanup of an Activity must not wait for that, because the runner waits for the cleanup without a limit. The whole shutdown then takes a little longer. With Effect 4.2.1, a machine that failed just before, for example because its database connection dropped, can hold the runner open for the same time. Nothing that was saved is lost, and the next runner goes on with the machine. **Set your platform to wait longer than this timeout before it kills the process.**

```ts fragment
const Orders = OrderChart.toLayer(
  Effect.gen(function* () {
    const pool = yield* Pool
    return { activities: { Charge: () => pool.charge } }
  }),
)
export const app = Orders.pipe(Layer.provideMerge(EngineLive), Layer.provide(PoolLive))
```

With `@radiantops/motive-alchemy/node`, leave the service open in `registrations` and provide it to the host:

```ts fragment
const app = Motive.make({ name: "orders", registrations: Orders, rpc: [] })
Node.run(app, options).pipe(Effect.provide(PoolLive))
```

If a service closes earlier, one rule protects your machines: **a registration lives as long as the scope it was made in.** With `chart.toLayer(...)`, that is the scope of the Layer. With `chart.register(...)` or `chart.registration(...)`, it is the scope that you call it in. Once it closes:

- **Nothing new starts.** A new `start` or `send` fails with `RuntimeStopped` and changes nothing. Timers, retries, emitted events and accepted sends stay saved.
- **Running work goes on.** If it succeeds, its result is saved, unless the step that follows the result fails. If it fails, the runner keeps the work and does not record the failure, because the cause can be a closed service. An Activity's error does not reach the chart then. The runner logs the original error once, as a warning. Another runner can log it again. If reading an accepted event fails while its registration closes, the runner logs only the machine and the name of the event. Register the chart again. The saved event then runs without another send.
- **The next runner continues.** So does this one, if you register the chart again.

An Activity that failed before that moment keeps its failure, even if its cleanup ends or fails later. An Activity that uses another chart's Resource depends on both registrations. Motive cannot tell which service made it fail, so it runs again when either one has closed. New work that needs the other chart's handlers waits until that chart has an open registration, and looks again with pauses of up to a minute. Its `authorize` handler can still run after the close, because it belongs to the step of the machine that asks.

The rule knows only this scope, so a service must live at least as long as the registration that uses it. It does not help if you close a pool by hand, merge its Layer beside the chart with `Layer.merge`, or call `chart.register(...)` in a scope that outlives the pool.

If you get `RuntimeStopped` while the engine is still running, the chart was probably registered in a scope that has ended, for example with `Effect.scoped(chart.register(...))`, or in a request handler, whose scope ends with the request. Register it in the scope of the app, and keep that scope open through the last start or send.

You can register a chart while an entity of your own handles a request, if you keep the scope of the app: `chart.register(handlers).pipe(Scope.provide(appScope))`. Handlers get the services that are present where you register. They do not get what belongs to that request alone: the address of the entity, its keep-alive latch, its current span, and an open transaction of the engine's SQL client. So their writes do not depend on whether the request succeeds. Motive cannot recognise a transaction of another SQL client, so do not register a chart inside one. Annotations for spans and logs that are set around the registration stay with the handlers, because an app can set those as well.

If an Effect makes the handlers, as in `chart.toLayer(Effect.gen(...))`, it runs later, for each machine, and does not see the request either. Motive cannot look into a service that was built earlier in the request and kept its context, for example with `Effect.context()`. Such a service goes on using the transaction. Build it with the app, or in the Effect that makes the handlers.

You can register a chart again while an earlier registration is open. **Each step, and each piece of work, uses the newest open registration of a chart, and keeps it from its beginning to its end.** So a machine in memory changes to a newer one with its next step, and goes back to an older one if the newer one closes. Work begins when the runner takes it, which can be before it gets a slot of a Resource. If its registration closes while it waits, it does not start, and the next registration runs it. Handlers that a machine no longer uses are closed once nothing runs with them, together with what they opened. See [below](#when-a-machine-cannot-be-set-up) for a newer registration whose handlers cannot be made.

If the newest registration belongs to another release and cannot read a machine, calls to the machine fail with `CheckpointIncompatible` and its work waits. The machine does not park. It goes on after a migration, or when the newest registration can read it again, here or on another runner. An Activity of the older release that still runs goes on. If it ends before the migration, its result cannot be saved, and the Activity runs again after the migration. This is also what happens when a new runner takes the machine over.

While a chart has no open registration, `interrupt`, `redriveParked` and `interruptParked` fail with `RuntimeStopped` for a machine that is not in memory, because its handlers cannot be built. Nothing has changed then. Register the chart and call again. If the runner that holds the machine is closing, wait until another one has taken over.

Build whatever sends to your machines, such as an HTTP server, on top of the chart's Layer. It then closes before the chart, and its last requests still work. With several runners, an awaited send can also reach a machine on a runner that is closing and get `RuntimeStopped`. Send it again.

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

A call that waits asks the machine again, with pauses that grow to a second. Cluster stores each of these requests and its reply, so many waiting calls mean many writes.

A migration needs the setup itself if the machine leaves work for a Resource, for example a permit to give back, and only the setup can tell whether the new chart has the handler for it. It then waits for the setup, or fails with `InvalidRegistrable`.

The machine can still send a result to its parent, stop a child and return a permit. Returning a permit needs the provider's handlers. If that setup also fails, the release waits for it.

**A machine without its setup can still end,** by an interrupt or because its parent leaves it. An event that it emits then waits for the setup, because only the setup can tell whether the event has a handler. If it has none, the runner drops the event and logs its name at level `Info`.

**A setup that still runs is interrupted once its machine has ended** and owes nothing that needs it. So a connection that the setup holds goes back. If work of another machine waits for the same setup, it goes on until that work has it.

**Keep the handler of such an event until the machines that emit it have finished.** A saved event does not tell whether an earlier release had a handler for it. If a machine is interrupted or cancelled and the runner closes before it takes up the event, the next release drops the event if it has no handler. Everything else that was emitted stays: an event that a runner has taken up before, an event of an earlier step, and any event if the machine has been migrated since it ended, or if the steps after the event are no longer saved. Without a handler, a retained event exhausts its delivery attempts. Find its row in `outboxPending`, restore the handler and pass the row ID to `redriveOutbox`.

The handler of an emitted event can run again after a restart, as an Activity can. Pass its `idempotencyKey` to every service that it changes.

To purge an interrupted machine, first stop sending to it, then wait until the open calls have returned, and only then purge it. A call that still waits for the setup sends its command again, and that can start a new machine under the same ID. If you start a new machine under the ID yourself, the setup runs again for it. It does not wait for a setup of the old one that still runs, and it gets nothing that the old one has made. That also holds if another machine has used a Resource of the old one and still keeps the old handlers in memory. Only a pause can carry over. If the setup of the old one failed last for another machine that uses its Resource, the new one waits for the rest of that pause, 10 seconds at most, and `start` fails with `InvalidRegistrable` until then. The purge also refuses while the machine still owes work, for example an event or a permit that waits. See [the storage guide](../motive-storage/README.md).

If the machine is a child, its parent goes on too. The parent gets no `Defect` for this, because the child starts once its setup works.

The runner logs the author's error with the chart and the instance, and again when the start of the error summary changes. A caller does not get its text. The runner tries again while the machine has work or somebody calls it, first after 250 ms and then with pauses that double up to 10 seconds. Callers that come together share one try. One that comes during a pause, or up to two seconds after a failure, gets that failure at once. When the setup works, the machine goes on by itself and the runner logs that too.

If a caller can wait, let it send again:

```ts fragment
engine.send(chart.name, id, event, { messageId }).pipe(
  Effect.retry({
    while: (error) => error._tag === "InvalidRegistrable" && error.reason === "ActivationFailed",
    schedule: Schedule.spaced("1 second"),
  }),
)
```

**In an Activity, `Effect.orDie` after such a call makes the error a defect of the Activity.** A rule for its `Defect` can handle that. If no rule does, the root machine parks, as after any other defect. Let the Activity send again as above, or use `{ discard: true }` if it does not need the result.

There is no limit for setup that does not end, because it can also be a slow service. After about 10 seconds the runner logs a warning, unless it has already logged that this setup fails. Set a limit yourself if you want one. The setup then fails, and the runner tries it again:

```ts fragment
OrderChart.toLayer(makeHandlers.pipe(Effect.timeout("30 seconds"), Effect.orDie))
```

**A machine that the runner has already loaded follows the same rules when you register its chart again.** It does not go back to the older registration, because that would hide a broken release. Activities that already run go on, and their results wait. If the runner closes first, such an Activity can run again on the next one with the same `idempotencyKey`, so pass that key to every service that it changes.

A new registration interrupts the old setup, also one that never ends. **It has to wait for any uninterruptible work to finish.** By default this includes acquisition in `Effect.acquireRelease`. So use a client with a connection timeout, or pass `{ interruptible: true }` if the acquisition can safely be stopped halfway:

```ts fragment
Effect.acquireRelease(connect, (client) => client.close, { interruptible: true })
```

Another machine that needs these handlers for a Resource waits only with that work. It still answers sends and `interrupt`. An Activity can prepare an Output before its machine saves the result. If the Resource expires (`Resource.expires`) and the provider's new handlers cannot be made, the result waits, even if the key already has a deadline. The log names the provider, so repair its registration. **If the runner stops before the result is saved, the Activity can run again** with the same `idempotencyKey`. Pass that key to every service that the Activity changes. Once the result is saved, the runner can repeat `settle` without running the Activity again.

If work cannot begin, the runner looks again with pauses of up to a minute, also after you register the chart again.

## Commit and recovery

Persisted unary decisions run with `ClusterSchema.WithTransaction`. The decision, member deltas, receipt, obligations, intent rows, persisted wakeups and Cluster reply use one Effect SQL client. Constructing the bundled message layer with a different client fails, and so does an engine whose storage has another client than its Cluster. The error is `JointTransactionRequiresSharedSqlClient`. Build one storage layer and provide it to both, because each call of `StatechartStorage.layerPostgres` makes a client of its own. The worker claims a cohort in a separate transaction, releases it, then runs handlers. Use fast, replayable codec, policy and timer bindings during a decision. Perform external I/O in Activities and provider handlers. They can run again after failure. Deduplicate at the destination and install a cooperating provider fence for cross-process authority. On PostgreSQL, a decision runs at the isolation level Read Committed. Entities of your own that you register beside the machines keep the level of the client.

A send with `{ discard: true }` returns once its event is stored. If the database then fails, the event waits until it can be applied.

- **How it waits.** The runner tries again with pauses of up to 5 seconds. About once a minute it logs a warning with the database's own message.
- **For how long.** There is no limit while the database is locked, unreachable, full or read-only, refuses the login or a permission, or lacks a table or column. A step that times out, or fails for a reason the runner does not know, is tried 100 times. Tries during an outage do not count.
- **What waits behind it.** All later work for the same machine, including an operator's interrupt and a migration that stops an Activity. Other machines continue.
- **Mistakes in your own SQL.** If a timer or policy binding reads a table that does not exist, the machine waits as well. Correct the database, or start a corrected release.
- **When the runner closes.** A runner that closes, or hands the machine over, gives the event up to `shardingConfig.entityTerminationTimeout`, 15 seconds by default. Then the next runner applies it. If connections to the database hang instead of failing, closing can take longer.

The events of such sends normally run in the order in which they were stored, but Motive does not guarantee it. A runner that was frozen for longer than its lease checks which machines it still has before it reads their events. But it can also freeze between this check and the read. Then the runner that has taken over can apply later events first. If the order matters, await each send or put a number into the event.

If the machine cannot take the event when its turn comes, the runner holds the event in the database. New events go behind held ones, so holding an event does not change the order. Timers that fire meanwhile wait behind them as well, except during a redrive. Held events do not expire.

A retained receipt settles a repeat under the submitted key before the event has to wait. Changed content gives a conflict and an expired receipt stays expired. Purging the receipt and its tombstone removes that protection.

- **During a migration.** An event is held while its machine, or a parent of it, is being migrated. It is applied once the migration has ended, also if that failed. It can wait a little longer, until the next new event or the next recovery scan. The scan runs every 2 seconds by default. It tries a machine that refuses to run less and less often, down to once a minute.
- **On another release.** An event is held while its machine is saved by another release than the one the runner has. A retry without its original key can wait too. Migrate the machine, or start a runner with the matching release.
- **While its machine cannot be set up.** An event is held while [the setup of its machine](#when-a-machine-cannot-be-set-up) fails or has not ended.
- **After a registration has closed.** An event is held until its chart is registered again, here or on the next runner. If its step needs the handlers of a chart that provides a Resource, it waits for that chart too. See [Shut down](#shut-down).
- **From another release.** An event is held if this release cannot read it, because it does not know the event or cannot decode its data. See [Events that only the new release knows](#events-that-only-the-new-release-knows).
- **While the machine parks.** An event is held if its machine, or a parent of it, parks after the event was stored, or while a redrive runs. The event is applied once the incident is resolved. The incident lists it among its `duties` if it waits for the parked machine itself, but not if it waits for a machine below. Interrupting the machine deletes the events that wait for it.

If an interrupt deletes held events, the runner logs one warning. It has the number of events, and the names of the first 20. It leaves out each `messageId`, because an ID can come from the data of its event.

During a redrive, the machine's own work goes before the held events: the work that you redrive, and each Activity and timer that starts meanwhile, because the redrive can depend on them. A timer that was set before the machine parked waits until the incident is resolved, so it does not limit how long redriven work takes.

A machine works off its held events in turns that it takes anyway: for a new event, for a message from a child, and for held work that a scan starts. Such a turn takes up to 16 held deliveries with it, in the same transaction. After the first two it starts no further one once 100 ms have passed. It stops earlier when none is left, when a newer registration of the chart is there, which then takes over, when the first one in line has to wait before its next try, or when it fails. The ones behind it then wait too.

If the server that sends sees that the machine or a parent of it is parked, the send fails with `InstanceParked` and the event is not stored. An awaited send that needs a new step fails in the same way. The error names the machine that you have to resolve first, which can be a parent of it. While a redrive runs, or if the server cannot read the incident at that moment, a send with `{ discard: true }` succeeds and the event is held. **An app that ignores the errors of such sends does not notice that the event was refused.** Resolve the machine, then send the event again. An Activity of another machine that turns this error into a defect, for example with `Effect.orDie`, parks its own machine as well. The handler of an emitted event runs again until the parked machine is resolved.

Nothing limits how many events are held. They pile up as long as their machine cannot take them, for example when:

- A migration has crashed and nobody calls `StatechartMigration.abort`.
- The machine is saved by another release, and nobody migrates it.
- The runner cannot read the saved machine, although the release is the right one.
- No server can read the first held event.
- The handler of a redrive never returns.
- The setup of the machine keeps failing or does not end.
- A runner stays up after a chart's registration has closed, while other runners still accept events.
- The first one in line keeps failing for a reason that the runner does not give up on, such as a table that is missing.

An awaited send that needs a new step fails in most of these cases, so watch for `MigrationFenceActive`, `CheckpointIncompatible`, `InstanceParked`, `InvalidRegistrable` and `RuntimeStopped`. It waits in the last one, and while the setup does not end. A receipt can answer a repeat without a new step.

The runner still drops an accepted event in these cases. It logs the machine and event name without the `messageId`. The entry includes the reason when available. An error that your app, a codec or the database throws is logged with its text and its fields, and these can contain the event's data. If the machine has moved to another runner meanwhile, that one decides, and only it logs. The same rules apply to a held event when its turn comes:

- The database refuses its data, or its step has used up the 100 tries.
- Its machine has not started. A machine that needs no input and has no parent starts with its first event instead. Start a machine that needs an input before you send events to it.
- Its decision fails, or its key already belongs to another event.
- An event with its key was applied before, and the receipt of that event has expired.
- On PostgreSQL, its step would make the machine's checkpoint, or something else that the step saves, exceed the client's `maxMessageSize`.
- Its step interrupts itself while the registrations it uses are open, for example because a timer binding waits for a queue that has shut down.
- Two runners use the same address, and the other one has taken over the machine.

An event that this release cannot read is not dropped, unless its machine has ended or is a child that has not started. If the machine needs an input and nobody has started it, such an event waits only until a server that can read it takes the machine over. Then it is dropped like any other.

A send is refused with `MalformedEvent` if the event does not survive JSON. For example, a field that must be present but may be `undefined` is missing afterwards. Use an optional field, or `null`.

An event for a machine that has ended is dropped without a log entry. So is one whose chart the runner has not registered, once the runner has been up for `shardingConfig.entityRegistrationTimeout`, 1 minute by default. When a release adds a chart, deploy it to all runners before anything sends to it, or set a longer time.

The entry is also missing if the step of the event stops its own fiber with `Fiber.interrupt`, or if the runner dies right after it has saved the failure.

### Events that only the new release knows

During a rolling deploy, a server of the new release can send an event to a machine that a server of the old release runs. The old server keeps the event in its place and logs a warning, `Cannot read an accepted event`, with the machine and the name of the event. If the schema of the event threw an error, the entry has that error with its stack. **The text of such an error can contain data of the event,** so protect your logs. If the schema only refused the data, or the registration closed during the read, the entry does not say why. A runner remembers its last 1,000 warnings and does not repeat those. An event counts twice if its registration closed during one read and it could not be read in another. After a restart, a warning can come again. A server that can read it applies it once and in order.

Until then the machine waits, even if it is healthy:

- **What waits.** Later events, timers that fire, and messages from its parent and its children. An awaited send does not wait for the other release. It fails with `CheckpointIncompatible` and the artifact `Event`, unless it fails for another reason first, for example because the machine is parked or is being migrated. Try it again later, with the same `messageId`.
- **What goes on.** Its Activities run and start again after a restart, and their results are applied. You can read the machine and interrupt it.
- **For how long.** A machine that has started waits until it is migrated, because a release that accepts another event is another version of the chart. One that has not started waits until a server of the new release takes it over, at the latest when the last old server has stopped. The event does not start it on the old release.
- **How soon it goes on.** With the next recovery scan, every 2 seconds by default. A runner that has already tried the machine in vain looks less and less often, down to once a minute.

To avoid the wait, send new events only after the machines are migrated.

**If you go back to the old release,** no server can read these events, and their machines keep waiting. Awaited sends to them fail as above, the log has the warnings, and `StatechartInspect.outboxPending` shows the held events as duties of kind `Send` with the source `Held`. To free the machines without ending them, deploy a version of the old release that takes the event and does nothing. List the event in `accepts` and add a rule without a target, such as `on(Refuel)`, to the root state. Give that version its own lineage, and migrate the machines that have started. An interrupt also ends the wait, but it ends the machine.

The schema of an event must always give the same answer for the same data. A filter that compares a date with the current time can accept an event when it is sent and refuse it later. The runner cannot tell that from an event of another release, so the machine waits until somebody changes the schema or interrupts the machine. A schema must also not stop its own fiber with `Fiber.interrupt`. While such an event is the first in line, Activities that the machine still owes do not start again after a restart.

A timer firing is work the machine already owes. If its step interrupts itself while the runner works through held events, the timer keeps its place. If it interrupts itself again in its own turn, the machine parks. Fix the binding, call `redriveParked` for that incident and check `disposition`. Later events wait for recovery.

If a step fails after the chart's registration has closed, the machine does not park and the event is not dropped. The event or timer waits for the next registration instead. The same holds if the step is interrupted by a queue that has shut down. It does not hold for a binding that calls `Fiber.interrupt` on its own fiber, and not if another runner has taken the machine over. See [Shut down](#shut-down).

An awaited send reports a failed step to its caller instead. If the database is away by then, the caller gets the answer once the database is back, so set your own timeout. If you stop waiting, or the runner stops first, the send can still be applied later.

A connection can drop after the database has saved a step and before the runner hears of it. The runner then asks the database whether the step was saved before it answers, logs or repeats anything. While the database is away it waits, and logs the same warning. A saved step continues as if nothing had happened. A step that was not saved runs again. If the machine restarts or leaves this runner first, the caller of an awaited send still gets the result, once the runner can read the stored reply.

If the connection drops while a send of either kind is being stored, the runner tries again for about a second, or for one more try if the database does not answer, and finds out whether it was stored. If the database still fails, the caller gets `StorageError` with phase `Unknown`. The event may have been stored, and then it is still applied. If it has a key, you can [send it again](#repeating-a-send).

If the stored checkpoint of a machine does not match the registered chart, an awaited send that needs to open it fails with `CheckpointIncompatible`. The machine's due Activities, timers and other work that needs the checkpoint stay pending and unparked while other machines on the runner continue. Migrate the machine, or start a runner with the matching release, and the work resumes. The recovery scan retries it with growing pauses of up to a minute.

The artifact `ManifestMismatch` means the saved manifest differs from the registered release. After a migration, `changes({ after })` can replay earlier steps that still decode and validate against the current chart. If an older step cannot be read, the stream fails with `ChangesHistoryGap`. Take a fresh snapshot and resume from its sequence. A timeline request that includes such a step fails with `CheckpointIncompatible` and the artifact `HistoryBeforeMigration`. Request a page starting at the migration sequence or inspect the stored steps with their original chart.

A unary View read with an `after` position waits up to 30 seconds for that position, then fails with `PositionMismatch`. Set `readAfterTimeoutMillis` on the runner to change the limit. Live observations continue waiting.

Ending a machine does not wait for its migration. If the release that saved the checkpoint is in `migrationSources`, a parent leaving the state that started the child, an interrupt or a migration that cancels the child ends it and returns its permits. What the ended machine kept in a Resource still expires. Without that source, the parent's cancellation and the expiry wait like the other work, and an interrupt or a migration that cancels the child refuses. Other reads of the ended machine still need its own release. A child that has not started has no checkpoint yet, so any release that registers its chart can end it.

An interrupt reads its reply with the caller's registrations. If the caller has neither the machine's release nor a matching source, the interrupt can commit and still fail with `CheckpointIncompatible` in phase `Reply`. Check the stored status before trying again.

One call of `migrateTree` can run your migration code twice for the same machine, if another runner takes the machine over meanwhile. Only one result is saved. This applies to `migrate`, `resolveTimer` and `cancelChild`. The function that chooses the migration of a child is asked again if the child has changed since. All of them must be safe to run again. For example, `migrate` must not send an email. If the machine is taken over once more, the call fails with `MigrationSourceChanged`. Call it again to go on.

A runner on the old release cannot open an upgraded checkpoint. Keep decoders for messages that are already on their way. An upgraded child can start new work before its parent commits. A child that the upgrade cancels ends before its parent commits, so finish an upgrade that has cancelled one.

On PostgreSQL, a checkpoint that exceeds the client's `maxMessageSize` leaves the last good step intact. An awaited command returns `StorageError` with operation `PostgresCheckpointExceedsMaxMessageSize`. A discarded command also logs a warning. For pending work on a root machine, the runner parks the root. If a child's result or emit would make a root parent's checkpoint too large, the receiving root parks, and the warning names the field. If pending work on a child (an Activity result or publication confirmation) would make the child's own checkpoint too large, the child escalates to its parent without parking. The incident records the operation name without the field contents or error message. To resume a parked root, raise `maxMessageSize` on every client, restart the runners and call `redriveParked`. The selected work can run again. To stop the machine instead, call `interruptParked`. For a machine near the limit that can need a higher one too, because leaving its states can save their history. It still owes any notifications it already committed.

Other values have the same limit, less 8 KiB. If one is too large, nothing is saved, and a warning names the machine, the kind of value and both sizes, but never the value.

| Too large                                         | What happens                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| An event or the input of a start                  | The call fails with `StorageError`, operation `PostgresMessageExceedsMaxMessageSize`                 |
| Something that a step emits, sends or starts      | The step is not saved, and the event that caused it fails in the same way                            |
| The result, the error or a message of an Activity | A root parks. An unreadable parent leaves the child Activity due for a compatible runner             |
| A result or an emit of a child                    | The receiving root parks if its new checkpoint would exceed the limit                                |
| The answer to a caller on another server          | The step is saved. The caller gets `StorageError`, operation `ReplyUnavailable`, phase `AfterCommit` |

For a parked machine, raise `maxMessageSize` on every client, restart the runners and call `redriveParked`. An Activity then runs again.

If the runners have different limits, one can meet a message or work that only another can read. An error that starts with `Cannot read the saved` is logged, the row stays saved, and everything else goes on. Work that has to come after it waits. Work for a machine on another runner is tried again, with growing pauses of up to a minute. A timer or an Activity's retry of a machine whose parent cannot be read is tried about every two seconds. Raise the limit on every runner and restart them, and it is delivered. Such an event can arrive after later ones. A caller that waits for its answer waits until then, and asks again with pauses of up to a second.

A runner with a higher limit can also save a state that this one cannot read. Calls to that machine then fail with `StorageError`, operation `PostgresMessageExceedsMaxMessageSize`, phase `Read`. The runner logs an error that starts with `Cannot read the saved state`, and other machines go on. A discarded event waits for it, and then a later call waits behind that event until the machine opens. A child needs the state of its parent when it ends or emits. If an Activity result would end the child or emit to a parent that the runner cannot read, the child waits without parking. A runner with a high enough limit can resume the work.

This also concerns entities and workflows of your own on this Cluster. Effect reads the request of a stream together with the last chunk that its caller has confirmed, so the request and each chunk have to fit together. If they do not, the stream stops after a restart, or when another runner takes it over, until you raise the limit. Everything else goes on. A result of a workflow's Activity that is too large stops that workflow in the same way when it resumes.

SQLite has no such limit.

Once the registration of the chart has closed, a checkpoint that is too large parks nothing, and an accepted event is not dropped. The next registration runs the step or the Activity again. An awaited command fails with `RuntimeStopped`, so send it again. See [Shut down](#shut-down).

Work the machine already owes does not need the checkpoint. Emitted notifications, results for a parent and grant releases still go out. Failed outbound handlers use the registration's redelivery policy. Exhausted deliveries remain visible in `outboxPending` without parking the machine. Only the event that a machine emits as it is interrupted or cancelled [can be dropped](#when-a-machine-cannot-be-set-up) if its handler is missing. Later work in the same lane waits its turn.

Stored work of a kind this release does not know, such as work left by a newer release after a rollback, also stays stored with its place in line. The runner logs a warning, and the machine's other work and other machines continue. Leaving a state, or interrupting a parked machine, still cancels the work that state started, whatever its kind. If the saved row of an Activity no longer matches its machine, for example after an edit by hand, the Activity cannot run. The runner logs a warning with the machine and the ID of the row.

A runner reserves a monotonic epoch before activating an instance. A provider can supply `fence.install` to enforce that epoch in its own store. The default uses the chart database. Every handler must forward the grant to any separate protected sink. A new Activity delivery has a fresh Begin marker and numbers its sends and emissions together. A new delivery can repeat business progress under a fresh sequence, so preserve application identity when deduplication must span deliveries.

**Call the Activity's own `send` or `emit` once, outside any SQL transaction.** Inside a transaction either call fails immediately, even with `{ discard: true }`, because the machine could need the same connection. Both calls can fail with `MalformedEvent` before taking a number. Catch it with `Effect.catchTag` to send a corrected event. If it escapes, the engine reports a `StepDefect` and the Activity's `Error` rule never sees it.

During a temporary database or routing failure the runner keeps the encoded event and retries the same number. It waits 50 ms at first and doubles the delay up to 5 seconds. It warns on the first failure and about once a minute after that. Further messages, including discarded sends, and the Activity's result wait behind it. Use a single `Effect.timeoutOption(send(event), "5 seconds")` to stop waiting. An admitted event can still arrive, and a retry loop would send another copy.

If the machine already saved the message, a repeat does nothing. An `emit` can then continue, as can a handler that discarded the answer or timed out. If a `send` still needs to know whether the machine handled or refused the event and the runner cannot recover that answer, the Activity runs again. Leaving the state, interrupting the Activity or closing the engine stops the wait.

The runner repeats a stored command in place while the database is away. If it cannot, for example because the connection drops while it claims work, it restarts that machine from its last saved step under a new epoch. A restart, a migration that cancels work and a move to another runner all interrupt the affected handlers and wait for their cleanup. The machine no longer answers them. A result or a supplied `send` that still waits for its answer is dropped, and an Activity that is still owed runs again with the same idempotency key.

If the database refuses an Activity result or times out saving it, the runner can run the Activity again. The runner logs the first refusal. The delay starts at 200 ms and doubles up to a minute. The next recovery scan can add more time. The machine can answer other commands between tries.

Fixing the cause or requesting a scan leaves the saved retry time in place. A new runner or a redrive starts a fresh count and respects that time. A refused save alone leaves the machine running, so there is no incident to redrive. The exception is a PostgreSQL checkpoint that exceeds the client's `maxMessageSize`, which parks a root machine or escalates a child to its parent. To stop the Activity now, leave its state or interrupt the machine.

An emitted event handler or a Resource hook can also run again if the database refuses its acknowledgement. Use the handler's `idempotencyKey` for Activities and emitted events. For `settle` and `releaseGrant`, use `commit.id` to recognize repeats. For `abandon`, use the provider and grant. See [Resource publication and cleanup](#resource-publication-and-cleanup) for ordering and cleanup.

Keep cleanup in handlers and scoped bindings short, and do not wait there for another machine to answer. Use `{ discard: true }` to tell it something. [Setup](#when-a-machine-cannot-be-set-up) can wait for another machine, because only its own machine waits meanwhile. With Effect 4.2.1, Cluster delivers a runner's stored messages one at a time, and a message for a restarting machine holds up the messages behind it. Other machines on the runner can therefore pause until the restart ends. That is about half a second after a first failure, more if the machine keeps failing or its cleanup is slow. Cleanup that waits for one of those machines never ends, and stops the runner.

A handler's `idempotencyKey` stays the same when its work is retried, runs again after a restart or on another runner, or is kept by a migration. Another database never repeats it, and neither does the same instance ID started again after a purge. A copy of a database is different. Its machines repeat the keys of the original, even for new work that is not the same. Do not connect a copy to the same outside systems. Treat the key as opaque. If an effect must happen once for one of your own records, use a key made from that record instead.

Some payment providers answer a repeated key with the failure they stored for it. A retry after a declined charge then needs a new key. Bind the Activity as `{ handler, includeAttempt: true }` to give each attempt that the chart declares its own key. Changing this setting also changes the keys of work that is already running.

The engine schedules the earliest absolute deadline in each committed batch and discovers earlier deadlines on local commits, PostgreSQL notifications and reassignment. Durable SQL scans backstop missed notifications. Active keyed rosters update after commit. A cold activation reads the current roster, and a full `.each` mapping can still do work proportional to its size.

A machine that is running stays in memory. In a small chart it takes about 25 KB. Do not rely on that to keep a connection or a listener open for it: the machine also leaves memory when its runner stops or its shard moves, and a later release may let idle machines leave too. Once a machine has finished and has no work left on the runner, it leaves memory about two minutes after its last message. A later message loads it again, so it still answers, and a key it kept still expires. Its scoped bindings close when it leaves, or once the last child that uses its Resources has gone. Set `shardingConfig.entityMaxIdleTime` to change the two minutes. Work that failed is tried again after at most a minute, so a shorter time than that loads the machine again for each attempt.

There is no limit on the number of machines in memory. If you set one with `shardingConfig.maxResidentEntities`, a new machine at the limit waits, without an error, until another one leaves memory. Its saved commands wait with it, and so does a migration that has to stop the work of such a machine. If a migration waits five seconds for a machine to stop its work, it logs one warning that names the machine.

Cluster stores every request and its reply in `<clusterPrefix>_messages` and `<clusterPrefix>_replies`. Once a minute one runner removes the messages that finished more than an hour ago, for each chart it has registered. It removes 200 requests at a time and rests between batches, so a first run over a large backlog takes some minutes. Repeated keyed commands are recognised by receipts and held deliveries have their own rows, so neither needs a finished message. Messages that are not finished stay, including the wakeups of pending timers. Messages of a chart that no runner registers also stay, until its machines are purged.

A caller on another runner polls for its reply. If the reply is gone by then, because the caller was paused for an hour or the machine was purged, the call fails within about a second with `StorageError`, the operation `ReplyUnavailable` and the phase `AfterCommit`. The change may have been saved, so repeat the command only as described under [Repeating a send](#repeating-a-send).

Any other `StorageError` with the phase `AfterCommit` from an awaited send means that the event was applied and only its result could not be read. `ReplyHistoryPruned` is one: another runner applied the event, and `stepRetention` no longer keeps that step.

The storage saves the first Cluster prefix it is used with, and a purge clears the messages under that prefix. Open another `StatechartStorage`, with its own storage prefix, for a second Cluster.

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

When a runner dies or loses its shard during cleanup, the next owner calls `releaseGrant` and hands the slot on. The old handler may still be running on the lost runner. Have the resource refuse it with `CurrentGrant` and a [`ProviderFence`](../motive-storage/README.md). A paused runner can wake up after its work has moved. It checks that it still owns the work before it starts a handler that was waiting. A small window remains, and in that window only the fence lets the resource refuse the older runner.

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

# @radiantops/motive-storage

A current checkpoint, work queue and optional diary for Motive on Node.js. This package needs a 4.2 release of Effect, 4.2.1 or later, and brings its PostgreSQL and SQLite clients. The Cluster engine supplies the decisions and delivery protocol.

```sh
pnpm add @radiantops/motive-storage @radiantops/motive effect@~4.2.1
```

## Open a store

```ts
import { Effect } from "effect"
import { StatechartStorage, StatechartInspect } from "@radiantops/motive-storage"

const live = StatechartStorage.layerSqlite(
  { filename: "tickets.sqlite" },
  { prefix: "tickets", stepRetention: 100 },
)
const inspect = Effect.gen(function* () {
  const reader = yield* StatechartInspect
  const target = { chartName: "Ticket", instanceId: "42" }
  return yield* reader.headCheckpoint(target)
})
await Effect.runPromise(inspect.pipe(Effect.provide(live)))
```

Use `StatechartStorage.layerPostgres(config, options)` with the options of an Effect `PgClient.layer` for PostgreSQL 18, such as `maxConnections`. Both constructors expose the SQL client alongside the two Motive services. With an existing client, build `StatechartStorage.layerWith(options)` over it using `Layer.provideMerge`. Reuse that layer object for Cluster. `StatechartStorage.layerMemory(options)` opens a private in-memory SQLite database per layer build.

The writer initializes its schema on construction. A prefix defaults to `statechart`, starts with an ASCII letter or underscore and contains only ASCII letters, digits or underscores. It must fit in 32 UTF-8 bytes. Invalid configuration fails before installation. Use a separate schema prefix for each independent workload. If you give a `clusterPrefix` too, change both together.

On SQLite, reuse the exact spelling of an existing storage, Cluster or provider prefix. SQLite resolves identifiers without regard to letter case. The installer checks the catalog for independently installed tables and rejects a case-only collision with `SQLiteNamespaceCaseCollision`. Read-only inspection also checks the spelling. PostgreSQL uses quoted identifiers and keeps different spellings distinct. The writer installs or opens a store in the first schema on its search path. An inspector checks the tables visible to it and refuses a store split across schemas.

Give the storage in each PostgreSQL schema its own prefix when their search paths overlap. The Cluster tables follow it, unless you give a `clusterPrefix`. For example, with `search_path = tenant, public`, a tenant can otherwise consume messages from `public`. The bundled Cluster runner refuses to start if any Cluster table it uses resolves outside the current schema. You can also restrict the search path to the tenant schema.

PostgreSQL reservations require `READ COMMITTED` to see retirements committed while waiting for a lock. An enclosing transaction with stricter isolation fails with `ReserveRequiresReadCommitted`. The installer checks the physical schema before adding retry fields and the provider revisions referenced by retained steps. An unknown version fails closed.

Text key columns (`chart_name`, `instance_id`, `member_key`, and related identifiers) use the PostgreSQL database's default collation in the 0.1.0 schema (catalog verification sorts with `COLLATE "C"` and publication prefix lookups use `text_pattern_ops`). Prefer a stable collation such as `C` or `C.UTF-8` when creating the database; on OS-provided glibc collations, follow standard PostgreSQL practice and reindex text indexes after OS collation upgrades.

For an existing database and a read-only SQL role, provide `StatechartInspect.layerWith({ prefix: "tickets" })` directly over the client. It issues no DDL or writes and needs no chart registration. If you grant access table by table, also grant `SELECT` on the prefixed `version`, `head_fields`, `member_fields` and `manifests` tables. It reads the head, members, step ranges, outstanding jobs, incident journal and instance status pages without waking an entity. An unborn head is absent. Inspection returns structured data and `DateTime.Utc` timestamps. For example, a pending job exposes its `payload`, `status`, `failures` and optional `lastError`. `steps` accepts inclusive sequence bounds. Other pages use the last ordered tuple as an exclusive `after` cursor. Pages default to 100 and cap at 1,000. Independent reads can straddle a commit. Use the engine for a coherent decoded snapshot and provider ledger.

## What a decision retains

- A unique head row serializes birth and advances the ownership epoch. Each decision matches both epoch and previous sequence. PostgreSQL takes a row lock with a 250 ms lock timeout within a 5 s statement timeout. A lock timeout, deadlock or serialization abort retries the entire outer transaction with jitter up to four times. The writable SQLite driver uses `BEGIN IMMEDIATE`, waits for a busy database as long as its client allows and does not retry.
- On PostgreSQL, a machine and its children take ordinary steps side by side. Parking, and starting or finishing a migration, wait for the steps below that are under way. For this, a step takes an advisory lock for each machine above its own, which ends with the transaction. A machine that ends a child waits in the same way for the steps of that child and of the machines below it.
- On PostgreSQL, the transactions of a machine run at the isolation level Read Committed, whatever the default of the database is. This includes the SQL in your timer and policy bindings. If you open the transaction for such work yourself, use this level too.
- Small checkpoints stay in the head. For larger checkpoints, the store keeps large encoded fields separately and reuses unchanged values within the machine. A field whose JSON has more than 16,384 characters, counted as `length` does in JavaScript, is saved in up to 16 pieces of the same length. Adding to the end of a long text or list usually writes only the last piece. An insertion further back also moves everything after it, and writes those pieces again. When a field outgrows its 16 pieces, they become twice as long, and the whole field is written once more. Many small properties can still make the head large.
- The description of a chart version has one row in `manifests`, which all its machines share. Each head names it by its digest. A start or a migration writes it when it is not there yet, and other steps neither write nor read it again. Purging machines leaves it, so each version you deploy adds a few KB.
- PostgreSQL's Effect client limits each reply row to `maxMessageSize` (16 MiB by default). Motive refuses a checkpoint head, family member or field that would exceed the writer's limit with `PostgresCheckpointExceedsMaxMessageSize` before writing any part of the step. A running machine leaves about 1.2 KB in the head row for parking and a redrive request, including four bytes for the change from Running to Interrupted. An interrupt writes a new checkpoint. It may need more space if the machine saves history, an exit rule changes data, a Resource pool revision gains a digit or a codec writes the same data in a longer form. The reserve covers the head alone. If the limit refuses an interrupt, the machine stays parked as it was. Raise `maxMessageSize` on every client and interrupt it again. Keep the limit the same for all clients, and well above your largest checkpoint, because a migration reads wider rows. A migration reads a head together with the description of its chart version, and that of a child also with its member row in the parent.
- The same limit applies to everything else that a machine saves for later: an event, the input of a start, the result or a message of an Activity, an emit, and an event, a result or an input between a parent and a child. Motive measures the encoded text and refuses it with `PostgresMessageExceedsMaxMessageSize` if it leaves less than 8 KiB of `maxMessageSize`, which is in bytes. Quotes and backslashes can count four times, because some values are saved as JSON inside JSON.
- A row of history holds an event beside the values that it replaced. Each can fit the limit, and the row not. Motive then reads it in pieces, so `stepRetention` needs no higher limit.
- Keyed members occupy separate rows. The large encoded fields of a member have rows of their own, as those of a checkpoint do. A step writes the changed members and only their new large fields. History keeps only the values that the step replaced, or the whole member when the step removed it. Current provider grants and retained keys also have separate rows. Pinned provider revisions let historical reads reconstruct the queue at a decision.
- `stepRetention` defaults to 100. SQL also retains at least `redeliveryWindowMs` milliseconds (ten minutes by default) and every step from the earliest still-active Activity arming, including retry waits. Choose `"all"` for unlimited history. With both numbers at zero only live Activity history is required. Pruning leaves receipts, current state and outstanding work intact.
- A handled keyed command retains its address, key, canonical SHA-256 digest and position. `receiptTtlMs` defaults to no expiration. The first lookup after expiry clears the digest, position and deadline and leaves a tombstone. A stale retry therefore cannot create a fresh command after pruning.
- Birth records and ownership edges fence descendants. Delivery cursors, retry journals, provider obligations, Park records and pending jobs survive loss of the runner. A terminal chart can still owe cleanup. Restrict inspection to trusted operators since payloads may contain application data.

The installer creates the schema and one SQL format marker (`0x4D4F5401`) in one transaction. The writer checks existing tables before startup. A separate read-only inspector checks before its first read. `UnknownFormat` reports the prefix and detected marker. Check the prefix or open the database with the Motive release that wrote it. This release cannot convert it. Recovery checks for overdue retained keys and can recreate a missing expiry job.

Committed publication evidence is independent of `stepRetention`. It retains one row per committed provider path, including after settlement. The row goes when you purge the machine that published or the one that provides the Resource. Markers for abandoned scopes retire on provider acknowledgement.

Finished machines and their receipts stay until you remove them with `Purge.purgeEndedTree(store.db, { chartName, instanceId })`, which deletes an ended machine and its children. It also removes the Cluster messages sent to those machines, with their replies, and returns how many as `purgedMessages`. The storage saves its Cluster prefix, so a process without a Cluster engine can run a purge too. If that field is missing, no Cluster engine has used this storage yet.

A purge refuses while a machine in the tree is running or parked, still has work to do, or holds a lease or a key that has not expired. It starts at a root, so a finished child cannot be purged while the machine it belongs to is running. A machine that runs for a long time therefore keeps the rows of every child it has had. If there are many, start each one as a root of its own instead, and purge it once it has finished.

Stop sending to a machine before you purge it, and let runners answer what was already sent. The purge refuses with `TreeHasUnfinishedMessages` while a command has no answer, but a command can still arrive just after that check. Such a command creates the machine again if the chart starts without input, and its work runs again. You can start a new machine under the same ID. To fence old runners, the store retains one row per purged address with its digest, last reserved epoch and a random ID for the next start. Its work gets idempotency keys of its own, so an outside system does not recognise work that the old machine already did. While a cleanup of the old machine is still running, its runner refuses the ID with `StaleEpochOrSequence`. A purge that fails or refuses removes nothing, so run it again. A caller that has not read its reply yet gets `ReplyUnavailable`. Messages these machines sent to machines outside the tree belong to the recipient.

## Upgrading saved machines

`StatechartMigration.migrateTree` upgrades a machine together with the machines below it. Each machine is committed on its own, so a call that fails can leave a part of the tree upgraded. Call it again to go on.

One call of `migrateTree` can run your migration code twice for the same machine, if another server takes the machine over meanwhile. Only one result is saved. This applies to `migrate`, `resolveTimer` and `cancelChild`. The function that chooses the migration of a child is asked again if the child has changed since. All of them must be safe to run again. For example, `migrate` must not send an email. If the machine is taken over once more, the call fails with `MigrationSourceChanged`.

## Fencing an external provider

`new ProviderFence(providerSql, { prefix })` uses the provider's database. Initialize it with `initialize()` and pass it as the Cluster engine's `fence`. On takeover the engine waits for `install(grant)` before exposing the session. Obtain `CurrentGrant` in the worker context. At the receiver, use `fence.mutate(grant, localWrite)` or `fence.current(localWrite)` when that context is available. The local write must use the same provider SQL client and transaction as the epoch comparison. It keeps the isolation level of that client. After a lock timeout, a deadlock or a serialization failure on PostgreSQL, the whole write runs again, up to four times. Keep network calls outside the transaction.

A newer installed epoch rejects the prior owner's delayed call, even before the successor's first business write. Within one epoch, deduplicate using the applicable operation identity, including the globally scoped settlement ID. Choose separate provider prefixes for independent stores. An external service that ignores the grant cannot be fenced by a chart database lock. The fence does not order settlements from different machines. Use their [`order`](../../ARCHITECTURE.md#settlement-order) for that. After a purge, the next start reserves a higher epoch and gets a fresh start ID. A runner that wakes up late cannot install its old grant over the replacement or use that grant to write. The numbers in `order` still start again.

Upgrade every runner and provider before reusing IDs. An earlier version can still install grants out of order, and purges made by earlier versions left no epoch record. For those addresses choose a fresh ID.

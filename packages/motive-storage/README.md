# @radiantops/motive-storage

Durable SQLite and PostgreSQL 18.4 storage for Motive: atomic checkpoints, receipts, pending duties, live tree migrations, external provider fencing, and read-only inspection.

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

- **PostgreSQL 18.4:** Use `StatechartStorage.layerPostgres(config, options)` (or `StatechartStorage.layerWith(options)` over an existing `SqlClient`, reusing that same layer for `@radiantops/motive-cluster`). Use `StatechartStorage.layerMemory(options)` for an ephemeral in-memory SQLite database.
- **Prefixes & schemas:** `prefix` defaults to `statechart` (ASCII letters/digits/underscores, <= 32 UTF-8 bytes). Use a distinct prefix per independent workload, keep SQLite prefix casing consistent (`SQLiteNamespaceCaseCollision`), and isolate PostgreSQL `search_path` (or give each schema its own prefix). Prefer a stable database collation (`C` or `C.UTF-8`) on PostgreSQL.
- **Read-only inspection:** `StatechartInspect.layerWith({ prefix })` runs over a read-only SQL role without DDL, writes, or chart registrations. For table-level grants, include `SELECT` on the prefixed `version`, `head_fields`, `member_fields`, and `manifests` tables.

## Checkpoints, retention, and limits

- **Concurrency & isolation:** Births serialize on a unique head row; commits match both epoch and sequence. PostgreSQL uses `READ COMMITTED` (`ReserveRequiresReadCommitted`), takes a 250 ms row lock within a 5 s statement timeout, and retries deadlocks/serialization aborts up to four times. Parent and child machines step concurrently while parking, cancellation, and migrations coordinate via ancestor advisory locks. SQLite uses `BEGIN IMMEDIATE`.
- **Delta checkpointing:** Small checkpoints live inline in the head row. Large fields (> 16,384 UTF-16 code units) are chunked and reused across commits when unchanged, and keyed family members, provider grants, and chart manifests live in dedicated rows so adding or finishing one member takes constant checkpoint writes.
- **PostgreSQL `maxMessageSize`:** Defaults to **16 MiB** per row. Oversized checkpoints fail pre-write with `PostgresCheckpointExceedsMaxMessageSize`; oversized queued events/results fail with `PostgresMessageExceedsMaxMessageSize` (leaving an 8 KiB margin). Keep the same `maxMessageSize` across all runners and clients.
- **History & receipts:** `stepRetention` defaults to `100` (or `"all"`), always keeping at least `redeliveryWindowMs` (10 minutes default) plus every step since the oldest still-active Activity armed. Keyed command receipts retain address, key, canonical SHA-256 digest, and position; `receiptTtlMs` defaults to infinite and leaves tombstones on expiry so stale retries return `ReceiptExpired` instead of re-executing.
- **Format check:** The schema records a format marker (`0x4D4F5401`) and fails closed with `UnknownFormat` on mismatch.

## Purging ended trees

Delete ended root trees and their Cluster messages with `Purge.purgeEndedTree(store.db, { chartName, instanceId })` (refuses running, parked, or unsettled trees, and commands with unanswered messages).

- Stop sending to an instance and let in-flight commands settle before purging.
- Purged addresses retain a small fence row (epoch + fresh start ID) so late runners fail with `StaleEpochOrSequence` instead of colliding with a future instance of the same ID.
- Long-lived roots keep finished child rows until the root ends; model high-volume independent jobs as their own roots so each can be purged on completion.

## Live tree migrations

`StatechartMigration.migrateTree` reserves fences top-down and commits instances bottom-up. Each instance commits atomically; if a tree upgrade stops midway, re-running resumes from the remaining nodes. Keep `migrate`, `resolveTimer`, and `cancelChild` idempotent, since concurrent shard takeovers can re-run preparation before commit (`MigrationSourceChanged`).

## Fencing an external provider

Use `ProviderFence` against your external provider's SQL database so a paused runner cannot overwrite work after a shard takeover:

- Construct `const fence = new ProviderFence(providerSql, { prefix })`, run `yield* fence.initialize()` once against the external database to create its fence table, and pass `fence` to the Cluster engine.
- Inside your provider write transaction, wrap the mutation in `fence.mutate(grant, localWrite)` or `fence.current(localWrite)` using `CurrentGrant` from the worker context.
- Within a single epoch, deduplicate by operation identity (`commit.id`) and fence out-of-order settlements with [`order`](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md#settlement-order).

See [ARCHITECTURE.md](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md) for the complete storage schema, locking, and recovery specification.

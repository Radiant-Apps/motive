# @radiantops/motive-browser Operations Guide

Detailed operational semantics for resident SharedWorker handoffs, discarded sends, rolling browser builds, live IndexedDB migrations, and recovery.

## IndexedDB storage layout and limits

`IndexedDbStorage.layer` commits the head, members, retained step, receipt, duties, births, ownership, and provider or publication changes in one IndexedDB `readwrite` transaction. Both `"strict"` and `"relaxed"` await transaction completion. Missing IndexedDB fails with `IndexedDbStoreAccessError` (`IndexedDBUnavailable`); there is no automatic fallback to memory.

- **Delta storage:** For machines over 1 KB, fields >= 512 bytes and family member payloads are stored in dedicated rows and rewritten only when changed. Fields over 16 KB are chunked so appends rewrite only the trailing chunk. Corrupt or missing field rows fail only that machine with `StorageError` (`InvalidCheckpointFields`).
- **Retention & deletion:** Steps older than `retention` (default `100`) are pruned alongside orphaned field chunks. Delete the full database with `indexedDB.deleteDatabase(name)` when retiring all local instances.
- **Schema version:** Current IndexedDB version is 9 (version 8 upgrades in place; incompatible or newer versions fail closed with `IndexedDbStoreAccessError` / `UnsupportedVersion` without modifying existing data).
- **Inspection:** `IndexedDbStore.validateNamespace` checks store integrity; `IndexedDbInspect.portable(reader)` adapts browser inspection records for `InspectRpc`.

## Worker limits

Pass these options as positive safe integers in the second argument to `runResident`. Invalid limits fail startup. Check the tab's `WorkerStartFailed.detail` for the option name.

| Option                  | Default | What counts                                                     |
| ----------------------- | ------: | --------------------------------------------------------------- |
| `maximumRequestsPerTab` |   1,024 | Unanswered requests from one tab, including queued requests     |
| `maximumStreamsPerTab`  |     256 | Open streams from one tab, including opens waiting for dispatch |
| `inboxCapacity`         |   4,096 | Requests and stream opens waiting for dispatch across all tabs  |

The worker reserves the tab's place before it checks the shared inbox. If either is full, the new operation fails immediately with `RequestCapacityExceeded`. Its `capacity` is the limit that refused it. A stream can also encounter a full inbox. The open stream limit message identifies a per-tab refusal. Close or share subscriptions to free slots. For request or inbox pressure, limit concurrent calls and retry with backoff.

Reconnecting the same tab keeps its reservations. Closing a stream works even when the inbox is full. A cancelled entry still takes up space in the inbox until dispatch reaches it.

## Fire-and-forget sends (`{ discard: true }`)

A discarded send returns once the worker persists the event. Stored events apply in admission order ahead of later commands, timers, and child messages. **An `interrupt` does not wait for blocked events** and drops remaining queued events. If an event must commit before an interrupt, await the send first:

```ts
const payAndStop = Effect.gen(function* () {
  yield* engine.send(chart.name, id, Paid.make({ amount }))
  yield* engine.interrupt(chart.name, id)
})
```

### Admission errors

| Error                                                 | Meaning                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------- |
| `InstanceParked`                                      | The machine (or an ancestor) is parked; the event is not stored         |
| `InstanceEnded`                                       | The machine has already terminated                                      |
| `InstanceNotStarted`                                  | The machine requires `start(input)` (or is a child)                     |
| `Conflict`, `ReceiptExpired`                          | The key was already handled with different bytes or its receipt expired |
| `MalformedEvent`, `EventTagMustBelongToChartAlphabet` | Event does not match the chart's accepted schema                        |

### Failure handling for stored events

- **Rule throw or self-interrupt:** Worker drops the event, logs `Dropped an accepted command` (omitting payload data), and continues.
- **Storage write failure / parked peer:** Retries with backoff up to 1 minute for 100 attempts (~1.5 hours), then drops. Commands behind it fail with `StorageError` (`BeforeCommit`).
- **Unreadable event (older build):** Held until a compatible build runs; later commands fail with `CheckpointIncompatible`. Avoid removing accepted events while queued work may still reference them, and keep event schemas time-independent so stored events never become unreadable forever.
- **Closed registration or failing setup:** Held indefinitely until registration reopens or setup succeeds; commands behind it fail with `RuntimeStopped` or `InvalidRegistrable`.

## Worker handoffs and `GenerationProtocolFailure`

Workers and tabs each hold Web Locks so tabs detect worker exit and workers drop subscriptions from closed tabs.

| Reason                    | Meaning                                                                     | Recovery                                                                    |
| ------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `AnotherWorkerActive`     | Another build's worker held the lock for 5 seconds                          | Prompt the user to close older tabs or wire `BroadcastChannel` takeover     |
| `StoreLost`               | Site storage was cleared and replaced by a new empty database               | Stop retrying on this client, drop cursors/positions, and reload            |
| `ReloadRequired`          | Worker protocol version does not match this tab                             | Preserve unsaved input and reload the page                                  |
| `WorkerNotResponding`     | No response after ~30 seconds (missing script, load error, or Firefox race) | Check worker URL/logs and retry (in Firefox, reload all open tabs if stuck) |
| `WorkerStartFailed`       | Worker initialization failed (`detail` carries the underlying tag/reason)   | Fix startup cause; next call retries worker boot                            |
| `ResidentLockUnavailable` | Browser refused tab Web Lock                                                | Retry on next call                                                          |
| `UnsupportedRequest`      | Worker build does not recognize this operation                              | Other operations continue normally                                          |
| `RequestStopped`          | Request/stream aborted inside the worker                                    | Inspect worker logs and head state before retrying                          |

- **Keyed retries:** Awaited keyed sends retry with their original encoded payload and `deriveBrowserEventPrimaryKey` header unless `StoreLost` occurred.
- **Unkeyed sends & interrupts:** Report `GenerationOutcomeUnknown` if the worker dies mid-flight; inspect head state before retrying.

## Rolling builds and active takeover

Give every build a unique worker URL (such as a content hash) so new tabs do not attach to an older build's worker. By default, a new worker waits until tabs on the previous worker close (Chromium bfcache pages are released via periodic `locks.query()`).

To allow a newer build to actively retire an older worker, include a monotonic `BroadcastChannel` check in your first release and pass `onRetire` to `runResident`:

```js
const build = 2
const builds = new BroadcastChannel("ticket-desk-builds")
const replaced = new Promise((resolve) => {
  builds.onmessage = ({ data }) => data > build && resolve()
})
builds.postMessage(build)
```

## Live browser migrations (`BrowserMigration`)

Upgrade persisted machines inside `beforeReady` before admitting tabs, supplying prior chart registrations in `migrationSources` and versioning releases with `lineage`:

```ts
const release = (name: string, ...earlier: string[]) => {
  const named = (release: string) => ({ release, build: "desk-" + release })
  return { lineage: { ...named(name), readsMessagesFrom: earlier.map(named) } }
}

const upgrade = (rootId: string) =>
  BrowserMigration.migrateTree({
    declaration: upgradeOrder,
    rootId,
    child: ({ chartName }) =>
      chartName === "Review" ? Option.some(BrowserMigration.child(upgradeReview)) : Option.none(),
  })

const upgradeAll = Effect.gen(function* () {
  const inspect = yield* BrowserInspect
  const query = { chartName: "Order", status: "running" } as const
  const ids: string[] = []
  let page = yield* inspect.instancesByStatus(query)
  while (page.length) {
    ids.push(...page.map((order) => order.instanceId))
    const last = page[page.length - 1]!
    page = yield* inspect.instancesByStatus({ ...query, after: [last.updatedAt, last.instanceId] })
  }
  for (const id of ids)
    yield* upgrade(id).pipe(
      Effect.retry({
        while: (e) =>
          e._tag === "MigrationSourceChanged" ||
          (e._tag === "StorageError" && e.operation === "MigrationProviderChanged"),
        schedule: Schedule.spaced("20 millis"),
        times: 100,
      }),
      Effect.catchCause((cause) => Effect.logError("Order upgrade deferred", id, cause)),
    )
})
```

- Pass every prior release users may upgrade from in `migrationSources`, and keep Resource Layers registered while any machine still owes a lease release, publication, or expiry.
- `migrateTree` refuses parked trees (`MigrationParkedInstance`) and resumes cleanly if interrupted midway. Abandoned reservations from a crashed worker are cleaned up automatically on the next boot (or explicitly via `BrowserMigration.abort({ epoch })`).
- Interrupting an old machine needs its chart in `migrationSources` but requires no migration.

## Setup failures, parking, and outbox redelivery

- **Isolated setup failures:** If a machine's `toLayer`/Resource/Port setup fails or stalls, only that machine (and external consumers waiting on its Resources) waits; other instances continue normally and the machine does not park.
- **Parking & redelivery:** Only roots park (`listParked`, `redriveParked`, `interruptParked`). Failed notifications, `abandon`, `releaseGrant`, and settlements retry independently (default: 10 attempts, 200 ms to 30 s exponential backoff via `redelivery: { maxAttempts, schedule }`). Inspect exhausted rows with `outboxPending` and requeue repaired handlers via `ops.redriveOutbox(chartName, instanceId, [id])`.

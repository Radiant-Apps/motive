# @radiantops/motive-browser

Keep one ticket desk in a SharedWorker. Two tabs can read the same assignment, and a new worker can recover it from IndexedDB after a reload.

```sh
pnpm add @radiantops/motive-browser @radiantops/motive effect
```

## Define the shared module

Save this as `desk.ts`. Only `Assign` and `Reassign` are public ticket commands. Each entry into `Assigned` raises `Claimed` internally, so a page cannot increment the count by sending that event. The two reviewers share an approval class and have independent command addresses.

```ts
import { Effect, Layer, PrimaryKey, Schema } from "effect"
import {
  Component,
  Query,
  Rules,
  State,
  Statechart,
  type StatechartEngine as Engine,
  States,
} from "@radiantops/motive"
import {
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type LockManagerLike,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Reassign = Schema.TaggedStruct("Reassign", { assignee: Schema.NonEmptyString })
const Claimed = Schema.TaggedStruct("Claimed", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", {
  subject: Schema.NonEmptyString,
  assignments: Schema.Int,
}) {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ on }) => [
    on(Claimed).update(Ticket, ({ state }) => ({ assignments: state.assignments + 1 })),
  ])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ entry, on }) => [
    entry().raise(Claimed),
    on(Reassign, Assigned, ({ event }) => ({ assignee: event.assignee })).reenter(),
  ])
}
export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ subject: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket({ ...input, assignments: 0 })],
  accepts: [Assign, Reassign],
})
export const assignedBanner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    const { subject, assignments } = yield* Ticket
    return { subject, assignments, assignee: (yield* Assigned).assignee }
  }),
)

export class Approve
  extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
    id: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Review = Component.make(({ namespace }) => {
  const events = namespace([Approve])
  const review = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Pending, Approved])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = review(this, ({ on }) => [
      on(events.Approve, Approved, ({ event }) => ({ id: event.id })),
    ])
  }
  class Approved extends State.Atomic<Approved>()("Approved", { id: Schema.NonEmptyString }) {}
  return Review
})
export class Desk extends State.Parallel<Desk>()("Desk") {
  static states = States.make(() => [Legal, Editorial])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()("Editorial") {}
export const DeskChart = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve],
})

export const storage = IndexedDbStorage.layer({
  database: "ticket-desk",
  namespace: "main",
  durability: "strict",
})
type Registrations =
  | Statechart.Binding<typeof Ticket, typeof TicketChart>
  | Statechart.Binding<typeof Desk, typeof DeskChart>
export const registrations: Layer.Layer<Registrations, never, Engine.StatechartEngine> = Layer.mergeAll(
  TicketChart.toLayer(),
  DeskChart.toLayer(),
)
export const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void })
export const serve = (host: SharedWorkerHostLike, locks: LockManagerLike) =>
  runResident(worker.pipe(Layer.provide(storage)), { worker: host, locks })

export const resident = BrowserStatechartClient.layerResident({
  workerUrl: "/desk.worker.js",
  workerName: "ticket-desk",
})
export const bindTicket = (id: string) => Effect.map(TicketChart.client, (bind) => bind(Statechart.id(id)))
export const bindDesk = (id: string) => Effect.map(DeskChart.client, (bind) => bind(Statechart.id(id)))
```

## Start the worker

Serve this module as `/desk.worker.js` in a secure context with SharedWorker, Web Locks, Web Crypto and IndexedDB support.

```js
import { Effect } from "effect"
import { serve } from "./desk.js"

Effect.runFork(serve(self, self.navigator.locks).pipe(Effect.tapCause(Effect.logError)))
```

Give `BrowserStatechartEngine.layer` the open chart registrations. It supplies the engine, recovers the registered charts and runs the required `beforeReady` Effect before sealing registration and admitting tabs. Use `Effect.void` when there is no extra startup work. `runResident` holds an exclusive lock through generation shutdown and then closes the worker. Pass it a Layer so that storage opens only after the worker acquires the lock. It uses the browser's own Web Locks unless you pass `locks`, and fails with `ResidentLockUnavailable` if there are none. By default the lock name is derived from `database` and `namespace`. If you supplied a custom `lockName` before, keep that override while older workers can still run. Two different names for one store allow concurrent owners.

Motive 0.1.0 uses IndexedDB. Custom `BrowserStore` implementations and browser SQLite/OPFS are deferred until after 0.1.0. Use `IndexedDbStore.validateNamespace` to check an existing store. The six browser inspection reads use the same records and UTC cursors as `InspectRpc`. Use `IndexedDbInspect.portable(reader)` to adapt missing heads and browser errors for the RPC handlers.

If your handlers use services of your own, such as a client with an open connection, provide them last, around the whole worker: `worker.pipe(Layer.provide(storage), Layer.provide(ClientLive))`. The engine then closes first. If a service closes earlier, [the rule for a closed registration](../motive-cluster/README.md#shut-down) protects your machines here too, as long as the service lives as long as the registration. Nothing new starts, and work that fails runs again in the next worker.

`IndexedDbStorage.layer` commits the head, members, retained step, receipt, duties, births, ownership and provider or publication changes in one IndexedDB `readwrite` transaction. Both `"strict"` and `"relaxed"` wait for transaction completion. A worker crash during the transaction leaves either the previous commit or the complete new one. Storage can still be evicted or cleared. Missing IndexedDB fails with `IndexedDbStoreAccessError` and reason `IndexedDBUnavailable`. There is no automatic fallback to memory.

A browser also limits the size of a value. In Chromium, an event of 100 MiB was saved and one of 128 MiB was refused. The call then fails with `StorageError`, nothing is saved, and other machines go on.

A step writes only what it changes. In a machine of more than 1 KB, each field of 512 bytes or more has a row of its own, which is written again only when its value changes. The same goes for the input, the result and the other values of each family member. Each request in a pool also has its own row. All machines of a chart version share one row for the description of the chart. Some steps still write more than you may expect:

- A field of more than 16 KB is saved in pieces of the same length, so adding to the end of a long text or list writes only the last piece. An insertion further back writes every later piece again. History keeps the event and the part of the text that changed. Put parts of a document that change separately in separate fields.
- When a large value moves to another state, the current state is not written again, but history gets a copy.
- When a member leaves its family, history gets a copy of the whole member.
- Many small fields stay together in one row, which every step writes.

A step writes less this way, but it is not faster. It still reads every large field of its machine, every member of its families and every request in the pools that it uses.

If a large field or the description of the chart is missing or does not match its digest, or a pool has lost a request, that machine fails with a `StorageError` whose `operation` is `InvalidCheckpointFields`. Other machines keep running, and can still be upgraded. History older than `retention` steps is deleted together with the old values that only it needed. The store cannot delete a single machine. Delete the database when you no longer need any of them.

The current database version is 9. Version 8 upgrades in place. Versions 1 through 7 cannot be converted. Opening it fails with `IndexedDbStoreAccessError`. The error names the database, and its `reason` starts with `UnsupportedVersion`. A database from a later build is refused with the same prefix. Nothing in a refused database is changed or deleted. Use a new `database` name, or delete the old one with `indexedDB.deleteDatabase(name)` if nothing in it is needed. If your page falls back to memory when the worker does not answer, do this before you upgrade. Otherwise every visit falls back and nothing is saved.

## Connect a page

`BrowserStatechartClient.layerResident` needs only a worker URL and name. It supplies the engine, operator commands and `BrowserInspect` without a chart list or storage layer on the page. Binding a client declares that chart's codecs locally. Layer construction can fail with `GenerationProtocolFailure`.

A View read with `{ after: position }` waits up to 30 seconds for the instance to reach that position, then fails with `PositionMismatch`. Set `readAfterTimeoutMillis` on `layerResident` for reads in a tab or on `BrowserStatechartEngine.layer` for reads inside the worker. Observations have no such timeout.

```ts
import { Effect } from "effect"
import { BrowserInspect } from "@radiantops/motive-browser"
import { assignedBanner, bindTicket, resident } from "./desk.js"

const assign = Effect.gen(function* () {
  const ticket = yield* bindTicket("42")
  yield* ticket.start({ subject: "Missing invoice" })
  const reply = yield* ticket.send.Assign({ assignee: "Ada" })
  const banner = yield* ticket.read(assignedBanner)
  const head = yield* (yield* BrowserInspect).headCheckpoint({
    chartName: ticket.chartName,
    instanceId: ticket.id,
  })
  return { reply, banner, head }
})

await Effect.runPromise(assign.pipe(Effect.provide(resident)))
```

The banner is `None` before assignment. After the first successful assignment it carries the subject, Ada's name and a count of one. A second `Assign` is refused while assigned. Use `Reassign` to change the owner. Inspection reads the committed head without activating the ticket. Another tab can commit between reads, so compare sequence numbers before treating two results as one commit.

## Send without waiting

A send with `{ discard: true }` returns once the worker has stored its event, even while the machine is busy. So an Activity, or a handler inside a step, can tell its own machine or another one something and finish. The machine applies its stored events in the order in which the worker took them, and before any command that comes later. **An interrupt is the exception.** It does not wait for an event that cannot be applied yet, and it drops the events that are still stored. Stored events survive the end of the worker, and wait for an upgrade if the machine still needs one.

**The answer to such a send says only that the event is stored.** If the event has to be applied before you interrupt the machine, send it without `discard`, check the result, and then interrupt:

```ts
const payAndStop = Effect.gen(function* () {
  yield* engine.send(chart.name, id, Paid.make({ amount }))
  yield* engine.interrupt(chart.name, id)
})
```

With `{ discard: true }` in the first line, the interrupt can come first and drop the event. That happens, for example, if the [setup](#when-work-cannot-run) of the machine takes some time.

An event that a handler sends inside a step is stored at once, not with the step. If the step is not saved, the event stays, and a repeated step sends it again. Give it a stable `messageId`, so that the machine applies it once.

The sender hears only what the worker knows when it takes the event:

| Error                                                 | Meaning                                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `InstanceParked`                                      | The machine, or one above it, waits for an operator. The event is not stored              |
| `InstanceEnded`                                       | The machine has ended                                                                     |
| `InstanceNotStarted`                                  | The machine has not started. It is a child, or its chart has input, so no event starts it |
| `Conflict`, `ReceiptExpired`                          | The machine has already handled this key, with other content or too long ago              |
| `MalformedEvent`, `EventTagMustBelongToChartAlphabet` | The chart does not accept this event                                                      |

A send with a key that the machine has already handled, and with the same content, succeeds even while the machine is parked. The worker does not store it again.

If a machine parks after it took an event, it keeps the event and applies it once you have redriven it. While a redrive runs, the machine and those below it take events again.

Nobody waits for the answer, so a snapshot read right after such a send may not show the event yet. Two sends with the same key and different content can both succeed, and the worker then drops the second one. Await the send without `discard` if you need its result.

**Every other command takes its turn behind the stored events:** a send without `discard`, `start`, and what a rule of the parent sends. An `interrupt` does so too, as long as the events can be applied. The machine's timers and the messages of its parent and children do too. Only `interruptParked`, work that you redrive, and a parent that stops its child go past them. If the first event cannot be applied yet, the commands behind it fail. They have not run, so you can send them again. Wait a moment first. While the worker pauses before it tries that event again, they can fail with the same error.

What becomes of an event that fails:

- **The rule of the event throws, or a handler of its step interrupts itself,** for example because it waits for a queue that has shut down while the chart's registration is still open. The worker drops the event and goes on with the next one. If the registration has closed, the event stays.
- **The step cannot be saved.** The worker tries again after growing pauses of up to a minute. The same happens if a handler of the step calls another machine that is parked. After 100 attempts, which take about an hour and a half, the worker drops the event. A new worker starts to count again. The commands behind the event fail with the same error, and a `StorageError` has the phase `BeforeCommit`.
- **The worker cannot read the event,** because it runs an older version of your app than the one that took it. The event stays until a worker can read it. Each worker logs `Cannot read an accepted event` once, the first time it cannot read this event. If the event's codec threw, the entry has that error, and a release that corrects the codec can read the event. The commands behind the event fail with `CheckpointIncompatible`. A `start` or an interrupt can go past it. So can Activity messages and confirmation of a published Resource value.
- **A chart's registration closes first,** that of the machine itself or of a chart whose Resource the step needs. That says nothing about the event, so it stays, however often it is tried. The worker goes on once the chart is registered again, or the next worker does. If the registration closes while the worker reads the event, the worker logs `A registration closed while reading an accepted event` with the machine and the name of the event. The commands behind the event fail with `RuntimeStopped`.
- **[Setup](#when-work-cannot-run) of the machine fails or does not end.** The event stays until setup works, however often it is tried. The commands behind it fail with `InvalidRegistrable` while setup fails, and wait while it runs.

Activities go on. What they send and return also comes after the stored events, but it goes past an event that cannot be applied yet. Otherwise the handler would run again until that event is gone. The same holds for the confirmation of a published Resource value.

**An interrupt drops the events that are still stored,** also one with `interruptParked`. So that you can always end a machine, an interrupt does not wait for events that need another version, or for setup that is not done. The machine then releases what it holds in Resources. If another version saved the machine, the worker still needs that version in `migrationSources`.

The worker logs an error, `Dropped an accepted command`, for each event that it drops, with the machine and the name of the event. After an interrupt it logs one warning instead, `Dropped accepted events with their interrupted machine`, with the number of events and the names of the first 20. It logs nothing if the machine has ended by itself.

These entries leave out an event's data and its `messageId`, because another version of your app can take that from the data. If your own code threw, the entry has that error with its text, its stack and its fields, and these can contain the data. So protect your logs. The incident of a parked machine lists the events that wait, but not their data either.

An app can prevent unreadable events:

- **Remove an event from `accepts` only when none is stored any more.** A worker that does not know the event cannot apply it.
- **If you go back to an older version for good,** publish a version of it that takes the event and does nothing. List the event in `accepts`, and add a rule without a target to the root state, such as `on(Rename)`. Upgrade the machines to that version. A machine that has not started needs no upgrade. Any version can start it, and it then belongs to that version.
- **Give each event a schema that always gives the same answer.** If it compares a date with the current time, a stored event can become unreadable for ever.

There is no limit on stored events. If they come faster than the machine can apply them, the line grows. A send without `discard` slows its sender down instead.

## If the worker disappears

A tab connects to a new worker by itself when its worker crashes or retires. No browser tells a page that its worker has gone. Each worker therefore holds a Web Lock of its own, and its tabs wait for the browser to release it. Tabs hold one too, so that a worker drops the subscriptions of a tab that closed.

While the saved data is intact, the client sends reads and `start` again. A changes stream resumes after its last delivered cursor. A skipped sequence fails with `GenerationProtocolFailure`.

- An awaited keyed send retries with the original encoded command and identity unless interrupted. It never returns `GenerationOutcomeUnknown`. Keep the original approval ID and payload when retrying a submission.
- `GenerationProtocolFailure` with the reason `RequestStopped` means that a request or stream ended inside the worker without a normal reply. For example, a step waited for a queue that had shut down. The worker can still serve other requests. Look at its log and at the machine before you repeat a command.
- After losing a reply to an unkeyed command such as `Assign` or to `interrupt`, inspect the current state before acting again. `GenerationOutcomeUnknown` identifies the lost generation: the command may have run. A discarded send is forwarded once. If its reply is lost, the event may be stored.
- `start` can answer `AlreadyStarted` when this call was the one that started the machine and its first reply was lost.

The client derives the key header from the full address and event key. For the same ID, `deriveBrowserEventPrimaryKey("Legal/Approve", "same")` differs from both the Editorial key and the bare `"Approve"` key. A custom transport must preserve the qualified address. The worker refuses a send with a conflicting header, or with a header on an unkeyed event. The send fails with `GenerationProtocolFailure` and the reason `ProviderIdentityHeaderViolation`, and this attempt saves nothing. Every other request goes on, from this tab and from the others.

When a tab and worker derive different keys, the worker can still answer a retry with its original key and matching header. It returns the saved receipt, `Conflict` for changed content or `ReceiptExpired` after expiry. Without a record for that key, a conflicting header still fails. Usually the tab is the newer one and has joined a worker that was still running. Reloading does not help then, because the page joins the same worker again. [Give the worker of each build its own URL](#ship-a-new-build) to avoid this. If the tab is the older one, reload it. Look at the machine before you send the event again: if the worker was replaced during the send, the earlier one may have saved the event under the key of its own release.

When no worker can answer, calls and subscriptions fail with `GenerationProtocolFailure`. A subscription that failed does not come back by itself. Open it again. The `reason` says what happened:

| Reason                    | Meaning                                                                                                                                                                                                                                                  | Next step                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `AnotherWorkerActive`     | Another worker has held the lock for five seconds, usually that of another build with a tab still open                                                                                                                                                   | Ask the user to save and close other tabs. After a takeover, see below. Call again    |
| `StoreLost`               | The database was deleted, and another one has taken its place                                                                                                                                                                                            | See below. Every later call from this client fails                                    |
| `ReloadRequired`          | The worker speaks no message version that this tab knows                                                                                                                                                                                                 | Keep unsaved input, then reload the page. Every later call from this client fails     |
| `WorkerNotResponding`     | Nothing answered for about 30 seconds, for example because the worker script is missing or throws while it loads                                                                                                                                         | Check the worker URL and its errors. The next call tries again. In Firefox, see below |
| `WorkerStartFailed`       | The worker could not start. The optional `detail` field carries the reason from `IndexedDbStoreAccessError`, `IndexedDbStoreShapeError` or `GenerationProtocolFailure`, or the `_tag` of any other typed error. A defect gives `WorkerStartFailed` alone | Fix the cause. The next call starts the worker again                                  |
| `ResidentLockUnavailable` | The browser refused to let this tab wait for the worker's lock, so the tab could not notice the worker ending                                                                                                                                            | The next call tries again                                                             |
| `UnsupportedRequest`      | The worker is from a release that does not know this operation                                                                                                                                                                                           | Other calls still work                                                                |

Other reasons report a broken integration, such as a malformed message.

A keyed command that fails with one of these reasons may already have run. Except after `StoreLost`, send it again with the same ID and payload once a worker answers. If the database is deleted while a worker starts, the first call can fail with `WorkerStartFailed` and a storage error. The next call then fails with `StoreLost`.

A worker that is starting keeps its tabs waiting for as long as that takes, so put a time limit on anything that `beforeReady` waits for. A worker that is stuck in a loop cannot be replaced until the browser ends it.

**After `StoreLost`** the client sends nothing again and resumes no subscription. Each database has a random id of its own. The worker names it whenever a tab connects, and the tab compares it before it sends anything. The record of finished commands went with the old database, so a command sent again could run twice, and an old position could join the history of a new machine. An unkeyed command that was waiting for its reply fails with `GenerationOutcomeUnknown` first. Reload the page to go on. Building the client again is enough only if your app deleted the database itself. If the browser cleared the data of the site, a page that was open in Chromium no longer sees the locks of a new worker, and a client built there fails with `Worker connection lost` until the page is reloaded. The new client starts with what the new database holds. Drop the positions and cursors that the app kept, because a View read at an old position waits until the new machine reaches it.

A tab learns of the loss when it connects again, which makes a new, empty database if there is none. If your app deletes the database and must leave nothing behind, close the clients in every tab first. If the browser only closes a database, the data is still there and the tabs go on. If a later build upgraded it, this build can no longer open it, and calls fail with `WorkerStartFailed` with `UnsupportedVersion` in `detail`.

**Firefox** can leave a tab without an answer if it connects for the first time within a few milliseconds of a worker ending. The next attempt, about six seconds later, often works. If it does not, every tab of the app that uses this worker can be stuck. Their calls fail with `WorkerNotResponding` after about 30 seconds, and so do the calls after that. Ask the user to save their work and then reload every tab of the app. Reloading only one can leave it stuck. Chromium can lose such a first connection too, but in our tests the next attempt always worked.

## Ship a new build

Give the worker of each build its own URL, for example by hashing the file name. A browser joins a tab to the running worker with the same URL and name, so a new page would otherwise get the old build. Saved data stays in the store, and the next worker recovers it. Machines of a chart that you changed [need an upgrade](#upgrade-machines-from-an-old-build).

A new worker waits for the old one, which ends when its last tab closes. Until then the old tabs keep working, and calls in the new tabs fail with `AnotherWorkerActive`. Tell the user why the new tab waits, keep what they typed there, and offer to try again. A forgotten background tab can hold back a new build for a long time.

A page that the user left counts as open while the browser keeps it for the Back button. Chromium drops such a page when somebody asks about the Web Locks, so a waiting worker asks every two seconds. This drops every kept page of the origin that holds a lock, and going back to one loads it again. If you pass your own `locks`, give them the browser's `query` too.

**Letting a new build take over.** If you may ever want the old worker to leave instead, build that into your first release. A worker that is already running cannot learn it later. Give each build a number that only goes up. Let every worker announce its number, and leave when it hears a higher one:

```js
const build = 2
const builds = new BroadcastChannel("ticket-desk-builds")
const replaced = new Promise((resolve) => {
  builds.onmessage = ({ data }) => data > build && resolve()
})
builds.postMessage(build)
```

Put this at the start of the worker script and pass `onRetire: Effect.promise(() => replaced)` to `runResident`. A worker that listened only once `onRetire` runs would miss a number sent while it was starting. A worker that hears a higher number while it starts leaves as soon as it is ready. Calls in the old tabs then fail with `AnotherWorkerActive`, and those tabs cannot save through the client while the new worker runs. Ask the user to copy what they have not sent, and then to reload. An old page that opens later has a lower number, so it waits.

## Upgrade machines from an old build

A worker opens a saved machine only if its chart still has the manifest that saved it. After you change a chart, upgrade its machines with `BrowserMigration` in `beforeReady`, before the worker admits tabs. Keep the old charts in your code, and pass their registrations as `migrationSources`. Write each upgrade with [`Migration.make`](../../ARCHITECTURE.md#migrating-a-live-tree). A parent needs one too if only a chart below it has changed.

Until a machine is upgraded, reading it fails with `CheckpointIncompatible`, and its Activities and timers wait. A send fails with the same error, but one with `{ discard: true }` is stored and applied after the upgrade. Events, results and grant releases that it already owes still go out. Other machines keep running.

**Upgrade a parent together with its children.** `migrateTree` takes the machines you select, children first, and saves each one by itself:

```ts
const upgrade = (rootId: string) =>
  BrowserMigration.migrateTree({
    declaration: upgradeOrder,
    rootId,
    child: ({ chartName }) =>
      chartName === "Review" ? Option.some(BrowserMigration.child(upgradeReview)) : Option.none(),
  })
```

`BrowserInspect.instancesByStatus` lists the saved machines, one page at a time and the last changed one last. Read the whole list first, because an upgrade moves a machine to its end. Pass this as `beforeReady`:

```ts
const upgradeAll = Effect.gen(function* () {
  const inspect = yield* BrowserInspect
  const query = { chartName: "Order", status: "running" } as const
  const ids: string[] = []
  let page = yield* inspect.instancesByStatus(query)
  while (page.length) {
    ids.push(...page.map((order) => order.instanceId))
    const last = page[page.length - 1]!
    const after = [last.updatedAt, last.instanceId] as const
    page = yield* inspect.instancesByStatus({ ...query, after })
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
      Effect.catchCause((cause) => Effect.logError("This order is not upgraded", id, cause)),
    )
})
```

The worker does not start if `beforeReady` fails, and no tab can use the app. The example therefore logs an order that cannot be upgraded, also if `migrate` throws, and goes on with the others. That order waits for a build that can upgrade it. The log is in the user's browser, so also send these errors to your error reporting. If many orders fail at once, look for the cause in your build or the store, for example a missing registration or a full disk. In your own tests, let the error through.

- If an upgrade stops halfway, run it again. It keeps each machine that the new release has already saved, even one that has run since, and upgrades the others. When nothing is left, `committed` is empty.
- It leaves out children that have ended, whatever `child` returns, and children that have not started yet or wait for their next attempt. Those start on the new release. The `migrate` of these children does not run.
- Old and new machines read each other's messages. A new parent gets the events and results that its old children have sent. A new child gets the events that its old parent has sent, and its input if it had not started: the one that `migrate` gives it with `Migration.retain`, or else the saved one. Keep all of these readable. A machine that cannot read one parks, or fails if it is itself a child. A child that cannot read its input parks its parent. If both have a version and `readsMessagesFrom` does not list the old one, the sender tries again without end instead.
- If the new release no longer has a chart, keep registering its last version as long as a user may still have one of its machines, or a parent of one. A parent may not have heard yet that such a child has ended. Without the chart it cannot drop the child, and the upgrade fails with `ChartNotRegistered`.
- It refuses a tree with a parked machine, with `MigrationParkedInstance`. The new release cannot redrive that machine either, because it cannot open it before the upgrade. Only `interruptParked` works, and that ends the machine. The old build can still redrive it, as long as that build runs.
- A machine takes no other step while it is reserved for an upgrade. If reserving the machines and running the upgrade take longer than 30 seconds together, the worker logs `An upgrade is still running after 30 seconds` once, with the machine and the migration. Look for something in `migrate`, or in the cleanup of an Activity, that does not end.
- A worker that ends during an upgrade leaves its reservations behind. The next worker removes them when it starts.
- If the worker cannot close a reservation after a failed upgrade, you still get the original error. Check the log for the epoch. If the disk is full, free some space first. The next worker clears outstanding reservations when it can write to the store. To clear one sooner, check that no upgrade is using that epoch before calling `BrowserMigration.abort({ epoch })` in the worker.
- Try again after `MigrationSourceChanged`, or after a `StorageError` whose `operation` is `MigrationProviderChanged`. The worker itself changed a machine or its pool during the upgrade, for example to deliver the result of a child. `committed` lists only what the last try upgraded.

**Give every release a version** if the upgrade runs at every start. Pass it when you register the chart, and pass the old version with the old chart in `migrationSources`:

```ts
const release = (name: string, ...earlier: string[]) => {
  const named = (release: string) => ({ release, build: "desk-" + release })
  return { lineage: { ...named(name), readsMessagesFrom: earlier.map(named) } }
}
```

```ts
export const worker = Layer.unwrap(
  Effect.gen(function* () {
    const migrationSources = [
      yield* OldOrderChart.registration(oldOrderBindings, release("1")),
      yield* OldReviewChart.registration(oldReviewBindings, release("1")),
    ]
    const registrations = Layer.mergeAll(
      OrderChart.toLayer(orderBindings, release("2", "1")),
      ReviewChart.toLayer(reviewBindings, release("2", "1")),
    )
    return BrowserStatechartEngine.layer(registrations, { beforeReady: upgradeAll, migrationSources })
  }),
)
```

An old version is everything it was registered with. In release 3, release 2 is still `release("2", "1")`. If release 1 had no version, leave out `release("1")` in `migrationSources`. With it, the upgrade does not find those machines' release and fails with `CheckpointIncompatible`.

Leave a chart on its old version if neither it nor a chart below it has changed. A new version alone already makes an upgrade necessary.

Users can skip releases. Pass the registrations of every release they may still have, in any order, and write an upgrade from each of them to the new one. If the first fails with `CheckpointIncompatible`, try the next.

If a chart provides a Resource, the new chart must provide the same `Resource` value, not a copy of it. To replace it with another one that keeps the same promises, name it in both versions, for example with `providers: { [id]: "1" }`. The `id` is that of its `Provider` mount in the `manifest` of the registration.

The first release can do without a version. After that, a release without a version works only at its first start. As soon as an upgraded machine has run, the next upgrade refuses it with `CheckpointIncompatible`, because only the record of the upgrade says that it is done. If two releases save a chart in the same way, that can also upgrade a machine twice. [ARCHITECTURE.md](../../ARCHITECTURE.md#migrating-a-live-tree) explains when.

**Keep the Layer of a Resource** as long as anything can still owe it a call, even if nothing in the new chart uses it. A lease must be given back, whichever machine holds it. A cancelled Activity may have prepared an output, and a publication must be settled. If the new registration lacks the handler, the upgrade fails with `CheckpointIncompatible` before it saves the machine, and `artifact` names the Resource and the handler. Supply the Layer with the new chart, or let the old build finish the work first.

**Ending an old machine** needs no upgrade. If its chart is still registered and the registration that saved it is in `migrationSources`, an interrupt ends it, and so does a parent that leaves the state which started it. Its permits go to the next user, and what it kept in a Resource still expires. Without that registration the interrupt fails, and the parent's cancellation and the expiry wait. Other reads of the ended machine still need its own release. A tab whose chart cannot read the machine gets `CheckpointIncompatible` with phase `Reply`, although the interrupt has ended it.

## When work cannot run

If your code throws, neither the error that a tab gets nor the incident holds its message, because it can be private. The worker logs it once, with its stack, the machine and any incident ID. It does the same for an error of IndexedDB, for example when the disk is full.

**If the setup of a machine fails or does not end, only that machine waits.** The setup is the Effect that you pass to `toLayer`, together with the Effects behind its Resources and Ports. While it fails, `start` and an awaited `send` fail with `InvalidRegistrable`, and the worker does not save the event. While it runs, they wait and keep their order. A send with `{ discard: true }` is stored in both cases. Its event is applied once setup works, unless the machine is interrupted before. `interrupt` and reads work. A migration does too, unless the machine leaves work for a Resource and only the setup can tell whether the new version has the handler for it. Timers, Activities and the results of children wait, and so does an event that the machine emits as it is interrupted. If the event turns out to have no handler, the worker drops it and logs its name at level `Info`. That can also happen if the next version of the app no longer has the handler, so keep it until the interrupted machines have finished. The worker logs the author's error, and tries again with pauses of up to 10 seconds. The machine does not park. This is [the same on a server](../motive-cluster/README.md#when-a-machine-cannot-be-set-up), where you also find how to set a limit and how to send again. Once a machine has ended and owes nothing that needs its setup, the setup is interrupted here too. The setup of a machine that has not started goes on when its callers leave. If it never ends, it stays until you interrupt the machine, register the chart again or close the worker. There is one difference. In the browser, `redriveParked` can fail with `InvalidRegistrable` if it must apply a child's result while setup fails. Retry that request when setup works.

A child's setup failure does not trigger a rule for the child's `Defect` here or on a server. The child can still start when its setup succeeds, provided the parent still owns it. In [the memory engine](../motive/README.md) the failure is a defect of the child, and that rule can run.

If the worker cannot give work back for another attempt, it retries that write every second and logs the first failure. It stops when the write succeeds, the work is no longer its own or the worker closes. The handler does not run again while the write is retried.

Handlers can still run more than once, so use the supplied `idempotencyKey` to deduplicate external effects. It stays the same for repeated runs of the same work, and another database or a recreated one never repeats it. A handler runs again if saving its completion fails. If an Activity's result cannot be applied and recording that incident fails, the work is given back and the Activity runs again. After a notification or Resource hook fails, the worker records the next delivery attempt or marks the duty exhausted. If that write fails, the worker retries it without running the handler again.

A timer or a scheduled retry keeps its saved deadline when storage fails during its delivery, because a migration checks that deadline against the checkpoint. The worker waits 200 ms before trying again.

Saved work stays stored if this version does not know its kind or cannot parse it, for example after a rollback from a newer version. The worker logs `Cannot read saved work` once for each item and runs everything that does not have to wait behind it. Retrying such work after an incident fails with `CheckpointIncompatible` and leaves the incident open. Interrupting the machine keeps work of an unknown kind. This checks the fields that locate the work, not every value in it.

If a machine's own record is damaged, the worker logs `Cannot recover machine` and other machines keep running. An idle worker looks at the damaged machine again after growing pauses of up to a minute. Other activity in the worker can make it look sooner. A stored duty whose other fields do not match the storage format can still stop recovery for every machine.

A child whose parent has left the state that owned it ends as `cancelled`. A parked root can still stop a child it has left. An unhandled decision defect travels up to a supervisor. Only a root can park, and `listParked` lists roots only.

A notification, `abandon`, `releaseGrant` or settlement can fail after commit. The worker retries each independently, even while the order is parked. Registration options accept `redelivery: { maxAttempts, schedule }`. By default there are ten attempts, starting with a 200 ms wait and doubling up to 30 seconds. The schedule takes a zero-based failure index and returns milliseconds.

Check `outboxPending` for exhausted rows. After repairing a handler, call `ops.redriveOutbox(chartName, instanceId, [id])` with the exact row ID. A successful retry removes the row. Redriving an incident leaves exhausted rows alone. An `Interrupted` disposition ends the machine and leaves outstanding cleanup due.

A parked root holds decisions below it. A handler running during redrive must not wait for one of those decisions. Use `interruptParked` with the current incident ID and a fresh request ID to supersede a stuck redrive.

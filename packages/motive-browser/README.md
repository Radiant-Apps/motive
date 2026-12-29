# @radiantops/motive-browser

Run durable Motive state machines in a resident browser `SharedWorker` backed by IndexedDB, shared live across tabs and recovered across reloads.

```sh
pnpm add @radiantops/motive-browser @radiantops/motive effect
```

## Define the shared module

Save this as `desk.ts`. Only `Assign` and `Reassign` are public ticket commands; `Claimed` stays internal, and the two reviewers share one `Review` component with independent command addresses.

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

Serve this entry point as `/desk.worker.js` in a secure context with SharedWorker, Web Locks, Web Crypto, and IndexedDB:

```js
import { Effect } from "effect"
import { serve } from "./desk.js"

Effect.runFork(serve(self, self.navigator.locks).pipe(Effect.tapCause(Effect.logError)))
```

- `runResident` acquires an exclusive Web Lock (derived from `database` and `namespace`) before opening storage, runs `beforeReady`, and holds the lock until the worker exits.
- `IndexedDbStorage.layer` commits checkpoints, members, steps, receipts, duties, and Resource updates in one IndexedDB `readwrite` transaction (with delta storage for large fields and family members).
- Provide external handler services outside the worker layer (`worker.pipe(Layer.provide(storage), Layer.provide(ClientLive))`) so the engine drains before dependencies close.

Set limits alongside `worker` and `locks` in the second argument to `runResident`. Each tab can have 1,024 unanswered requests (`maximumRequestsPerTab`) and 256 open streams (`maximumStreamsPerTab`) by default. Across all tabs, up to 4,096 requests and stream opens can wait for dispatch (`inboxCapacity`). Use positive safe integers. A full queue or a per-tab limit refuses the new operation with `RequestCapacityExceeded`. Close unused subscriptions before retrying a stream at its limit.

## Connect a page

`BrowserStatechartClient.layerResident` supplies the engine, operator commands, and `BrowserInspect` without duplicating chart registrations or storage setup in tabs:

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

View reads with `{ after: position }` time out after 30 seconds by default (`PositionMismatch`); override with `readAfterTimeoutMillis` on `layerResident` or `BrowserStatechartEngine.layer`. Live observations wait indefinitely.

## Bundle the worker with Vite

Save the shared module above as `src/desk.ts` in a Vite TypeScript app. Put `desk.worker.ts` and `main.ts` in the same folder. This version registers just the ticket machine. In the worker, pass the registration to the engine and provide IndexedDB once for all tabs.

```ts
// desk.worker.ts
import { BrowserStatechartEngine } from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { storage, TicketChart } from "./desk.js"

declare const self: SharedWorkerGlobalScope

const tickets = BrowserStatechartEngine.layer(TicketChart.toLayer(), {
  beforeReady: Effect.void,
}).pipe(Layer.provide(storage))

Effect.runFork(
  BrowserStatechartEngine.runResident(tickets, {
    worker: self,
    locks: self.navigator.locks,
  }).pipe(Effect.tapCause(Effect.logError)),
)
```

In the page entry point, import the bundled URL. `layerResident` opens the SharedWorker with `type: "module"`. Tabs on the same origin use the same URL and worker name.

```ts
// main.ts
/// <reference types="vite/client" />
import { BrowserStatechartClient } from "@radiantops/motive-browser"
import { Effect } from "effect"
import { bindTicket } from "./desk.js"
import workerUrl from "./desk.worker.ts?sharedworker&url"

const tab = BrowserStatechartClient.layerResident({ workerUrl, workerName: "ticket-desk" })
const open = Effect.gen(function* () {
  const ticket = yield* bindTicket("42")
  const started = yield* ticket.start({ subject: "Missing invoice" })
  console.log(started.outcome)
})
await Effect.runPromise(open.pipe(Effect.provide(tab)))
```

Use `worker: { format: "es" }` in `vite.config.ts` for ES module output. Include `WebWorker` in the worker’s TypeScript `lib` list. Run `pnpm exec vite build` and `pnpm exec vite preview`. Open the page twice. With an empty database, the first visit logs `Started` and the second logs `AlreadyStarted` for the same ticket. Keep the tab Layer open for the lifetime of any live subscriptions.

## Handoffs, upgrades, and operations

- **Worker succession:** Tabs automatically reconnect when a worker restarts. Reads, `start`, and awaited keyed sends retry safely while receipts remain intact; unkeyed sends and interrupts report `GenerationOutcomeUnknown`, and cleared site storage reports `StoreLost` so stale retries cannot duplicate commands.
- **Fire-and-forget sends (`{ discard: true }`):** Persist to the worker's queue and return at admission, applying in order ahead of later commands (interrupts still preempt stuck queues). Use awaited sends when the next action depends on the commit.
- **Shipping new builds & migrations:** Give each build a distinct worker URL (for example, a hashed filename). Upgrade persisted machines with `BrowserMigration.migrateTree` inside `beforeReady`, passing prior chart registrations in `migrationSources` and versioning releases with `lineage`.

See [OPERATIONS.md](./OPERATIONS.md) in the installed package for worker limits, the `GenerationProtocolFailure` recovery table, the `BroadcastChannel` takeover pattern, a `BrowserMigration` walkthrough, discarded-send retry rules, and IndexedDB storage details.

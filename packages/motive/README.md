# @radiantops/motive

Core state machines, typestate queries, `ModelCheck`, Resources, Views, `Simulator`, memory engine, and driver contracts for [Motive](https://motive.radiantops.com).

```sh
pnpm add @radiantops/motive effect
```

**[Documentation](https://motive.radiantops.com)** · **[Interactive Playground](https://motive.radiantops.com/playground)** · **[Architecture](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md)**

## A small machine

A draft can be submitted once with a non-empty name. When `Form` enters `Submitted`, it retains the result and final configuration.

```ts
import { Effect, Layer, Schema } from "effect"
import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"

const Submit = Schema.TaggedStruct("Submit", { name: Schema.NonEmptyString })
const rules = Rules.of<typeof Form>()

class Form extends State.Compound<Form>()("Form") {
  static states = States.make(() => [Editing, Submitted])
}
class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [on(Submit, Submitted, ({ event }) => event.name)])
}
class Submitted extends State.Done<Submitted>()("Submitted", Schema.NonEmptyString) {}

const form = Statechart.make(Form, { accepts: [Submit] })

const Live = form.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const submit = Effect.gen(function* () {
  const client = (yield* form.client)(Statechart.id("f1"))
  yield* client.start()
  const reply = yield* client.send.Submit({ name: "Sam" })
  const end = yield* client.awaitTerminal
  return { reply, end }
}).pipe(Effect.provide(Live))
```

## Core authoring model

- **Topology & rules:** `States.make(() => [...])` lists children in order (the first child of a `Compound` is initial; `Parallel` enters every region). `Rules.of<typeof Root>()` feeds the machine topology into every `static rules` block so TypeScript checks state reads, targets, and payloads locally. Rules compete in declaration order; use `extend(Rules.extension(...))` to compose reusable rules. State, history, and component placement tags cannot contain `.` (dots separate state paths in snapshots and storage; rename any persisted dotted tags via migration before upgrading past `0.1.0`, since declaring a dotted tag throws immediately).
- **Typestate queries:** Inside a rule or `chart.at(State).select(Query.gen(...))`, `yield* State` requires compile-time proof that `State` is active. Use `Query.option(State)` when a state might be absent, and `Selection.option(selection, snapshot)` to read from an ordinary snapshot. For cousins sharing a tag and shape, distinguish them with a brand: `State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting")`.
- **Events & boundaries:** `accepts` chooses which commands are public (omit it for internal-only events). Outward `.emit(...)` events never trigger local listeners. `Statechart.make` validates the full graph at closure; pass `{ unsourcedListeners: true }` to `issues(chart, ...)` if you also want to flag private listeners with no sender.
- **Scoped work & Resources:** Timers (`arm`), async Activities (`invoke`), child machines (`spawn`), and Resource providers (`provide`) belong to the state that declares them and clean up automatically on exit. Resource Inputs store serializable claims and pass live values to handlers; Resource Outputs stage material and commit keys before settlement. For out-of-order settlement fencing, use `Resource.orderedSettlement` (see the [settlement ordering guide](https://motive.radiantops.com/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order)).

## Entry points

| Subpath                           | Purpose                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `@radiantops/motive`              | State machines, queries, Resources, Views, `Simulator`, `ModelCheck`, memory engine |
| `@radiantops/motive/driver`       | `compile`, `Kernel`, `Checkpoint`, and durable engine host protocols                |
| `@radiantops/motive/experimental` | Opt-in `event`, `internal`, and `infer` authoring experiment                        |

## Testing with Simulator and ModelCheck

- **`Simulator.make(chart, options)`:** Immutable, deterministic stepping with virtual time and injected Activity/child outcomes. Use `publication: "manual"` with `branch.confirmPublication(...)` and `branch.crash()` to test crash recovery around Resource publication.
- **`ModelCheck.explore` / `ModelCheck.verify`:** Explores reachable interleavings of your events, timers, and outcomes without running side-effect handlers, returning a replayable counterexample when an invariant, deadlock, or liveness check fails.
- **Open Resource slots:** Charts using `invoke(...).using(slot)` require an explicit binding before running (`ResourceRequirementsNotClosed`). Wrap the chart in a small test parent with `provide(...)` and `spawn(Child).bind(Child.Slot, Pool)` for `Simulator` or `ModelCheck`, and verify live contention on a real engine.

## Views and causal reads

Use `View.make(chart).withView(name, selection, { schema, error }).withSend(event)` to expose a narrow read/write surface.

- `yield* View.client(surface, id)` returns a handle whose sends return `{ _tag: "Handled", position }` and fail with `EventRefused`, `InstanceEnded`, `InstanceNotStarted`, or `MalformedEvent`.
- Pass `{ after: receipt.position }` to `read(name, ...)` on another handle for causal consistency. Reads time out with `PositionMismatch` after 30 seconds by default (`readAfterTimeoutMillis` in `layerMemoryWith`); live observations continue waiting.
- Add an `authorize` hook on `withView` to check access before every projected delivery (fail with the View's declared `error` to deny).

## Memory engine and limits

`StatechartEngine.layerMemory` (and `layerMemoryWith`) provides an in-process engine and `StatechartOps` for tests, simulations, and ephemeral UI state.

- **Parking & recovery:** Only roots park; unhandled child defects escalate to the parent. Inspect parked roots via `StatechartOps.listParked`, and resolve them with `redriveParked` or `interruptParked`.
- **Fire-and-forget sends (`{ discard: true }`):** Enqueue in order and return at admission. In memory, an uncaught rule defect on a discarded send parks the root so tests catch it; use awaited sends when you need backpressure or the step result.
- **Memory holds up to 4,096 discarded sends per machine by default.** Set `StatechartEngine.layerMemoryWith({ mailboxCapacity: 256 })` to change the limit. It must be a positive safe integer. Memory checks for a retained receipt first, so a matching replay still succeeds when the mailbox is full. A fresh discarded send then fails with `RequestCapacityExceeded` before the engine takes it. Pending events are lost when the process ends. Cluster stores discarded sends durably. Its mailbox capacity limits what the runner takes at once, leaving stored events to wait for delivery.
- **Activity `send` / `emit`:** Call once per message. Motive retries temporary delivery failures under the same delivery number; bound waits with `Effect.timeoutOption` rather than a manual retry loop. Both fail with `MalformedEvent` if the event fails schema encoding.
- **Resource fairness:** Pool queues preserve head-of-line order under every discipline; always acquire multiple Resources in a consistent order across charts to avoid deadlocks. Wrap ambiguous Resource unions in `Schema.TaggedStruct`.
- **Portable size limits:** Family keys, Resource keys, `PrimaryKey` values, `messageId`, and `requestId` are capped at **1,100 UTF-8 bytes** (JSON-encoded); event addresses, occurrence paths, and migration IDs are capped at **700 bytes**. All engines enforce the same limits so memory tests match PostgreSQL.
- **Streams & child lookup:** Memory buffers up to 128 live `changes` per reader before reporting `ChangesHistoryGap`. `parent.child(site)` waits up to 10 seconds for a newborn child on async engines.

Persistence, cross-process transport, caller authentication, and live migrations belong to the host (`@radiantops/motive-browser`, `@radiantops/motive-cluster`, `@radiantops/motive-rpc`, `@radiantops/motive-alchemy`). See [ARCHITECTURE.md](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md) for the full driver and recovery specification.

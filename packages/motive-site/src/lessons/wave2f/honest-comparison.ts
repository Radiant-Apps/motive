import { defineLesson } from "../authoring.js"
import { growth, procedure, context } from "../../demos/ComparisonExplorables.js"
import { sources } from "../../demos/comparison/sources.js"

export const honestComparison = defineLesson({
  id: "understand/honest-comparison",
  examplePrefix: "honest-comparison",
  pageLayout: "hub",
  title: "Comparing Motive, Effect & XState",
  deck: "What Motive gives you beyond plain Effect reducers, `effect/workflow`, and XState v5, and how all four tools fit together in real TypeScript systems.",
  summary:
    "Side-by-side comparison of plain Effect tagged unions, `effect/workflow`, XState v5, and Motive across state-scoped data, durable side effects, runtime portability, and testing.",
  keywords: ["Ticket", "Effect Machine", "workflow", "XState", "history", "compensation", "replay"],
  symbols: [
    "State.DeepHistory",
    "Query.gen",
    "Query.option",
    "Schema.TaggedUnion",
    "Match.exhaustive",
    "Workflow.make",
    "Activity.make",
    "Workflow.withCompensation",
    "Simulator",
    "ModelCheck",
    "Resource",
    "View.make",
    "WorkflowEngine.layerMemory",
    "DurableDeferred",
    "createActor",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [],
  exercises: [],
  opening: [
    "Motive is one typed state machine model where each state owns its Effect `Schema`, compile-time query proofs, state-scoped work (timers, activities, child machines), and `Resource` lifetimes. The same definition runs unchanged in memory, a browser SharedWorker with IndexedDB, or Effect Cluster on SQLite or PostgreSQL.",
    "Most teams start with a tagged union reducer, then bolt on timers, retries, parallel reviews, and crash recovery by hand. Motive puts those lifecycles into the model from day one, paired with a deterministic `Simulator`, `ModelCheck`, and visual Workbench, scaling by swapping one Effect `Layer`.",
  ],
  proseSections: [
    {
      id: "tools",
      heading: "Four tools, four jobs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Plain Effect, `effect/workflow`, XState v5, and Motive are not competing clones of the same abstraction. Each was designed around a different center of gravity.",
        },
        {
          _tag: "Table",
          headers: [
            "Dimension",
            "Plain Effect (`Schema.TaggedUnion` + `Match`)",
            "`effect/workflow`",
            "XState v5",
            "Motive",
          ],
          rows: [
            [
              "Primary model",
              "Pure state transition function over a flat union",
              "Durable sequential procedure with step replay",
              "SCXML-inspired state machine actors with shared context",
              "Typed state machine where states own schemas, work, and views",
            ],
            [
              "State-scoped data",
              "Narrow the union tag in `Match`",
              "Local variables and memoized step results",
              "Actor-wide `context` bag (or manual union inside context)",
              "Each state class is a `Schema`; `Query.gen` proves active reads at compile time",
            ],
            [
              "Hierarchy, parallel, history",
              "Manual nesting or separate independent union fields",
              "Structured Effect concurrency (`Effect.all`, races), no state tree",
              "Full compound states, parallel regions, shallow and deep history",
              "Full compound states, parallel regions, shallow and deep history restoring state data",
            ],
            [
              "Timers and async work",
              "Scoped `FiberHandle` or hand-wired fibers outside the reducer",
              "`Activity.make`, `DurableClock`, `Workflow.withCompensation`",
              "Invoked actors and `after` delays tied to states",
              "State-scoped `invoke`, `arm`, `spawn`, `retry`, and durable `Resource` leases",
            ],
            [
              "External commands and queries",
              "Call your function directly",
              "`DurableDeferred` tokens for external signals; `MyWorkflow.poll(executionId)` for status",
              "`actor.send(...)` and `actor.getSnapshot()`",
              "Typed `accepts` commands, explicit `Refused` (or `EventRefused` on Views), `View.make` causal reads",
            ],
            [
              "Durability and runtimes",
              "Bring your own storage, locking, and outbox",
              "`WorkflowEngine.layerMemory` or `ClusterWorkflowEngine` (requires sharding and message storage)",
              "`getPersistedSnapshot()` into your own store and lock layer",
              "One chart across Memory, Browser SharedWorker (IndexedDB), and Effect Cluster (SQLite/PostgreSQL)",
            ],
            [
              "Testing and debugging",
              "Unit tests on pure functions",
              "`WorkflowEngine.layerMemory` and `TestClock`",
              "Unit tests, `@statelyai/inspect`, Stately Studio",
              "Deterministic `Simulator` with virtual time, `ModelCheck`, and live visual Workbench",
            ],
          ],
        },
      ],
    },
    {
      id: "effect",
      heading: "Plain Effect reducers vs. Motive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A reducer built from `Schema.TaggedUnion` and `Match.exhaustive` is clean, fast, and idiomatic Effect. If your domain object has a handful of flat states, no timers, no background work, and no need to survive crashes on its own, a tagged union is genuinely hard to beat.",
        },
        { _tag: "Code", language: "ts", filename: "effect-machine.ts", code: sources.reducer },
        {
          _tag: "Paragraph",
          text: "Watch where the growth curve bends once requirements move past pure state transitions:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Cross-cutting rules and history.",
              detail:
                "In the snippet above, `Paused` preserves the active `Working` variant only because the schema explicitly adds a `saved: Working` wrapper. Once you add nested sub-phases, shallow versus deep restore rules, or commands that act across a whole subtree, you maintain those wrapper fields, nested `Match` branches, and unwrapping rules by hand. In Motive, grouping `Unassigned` and `Assigned` under a compound `Working` state gives you one `Pause` rule for the entire subtree, and `State.DeepHistory` records and restores the active leaf and its typed fields without adding wrapper fields to `Paused`.",
            },
            {
              lead: "State-owned side effects.",
              detail:
                "A pure reducer cannot cancel an SLA reminder when `Pause` arrives or arm a fresh one on `Resume`. You end up coordinating a scoped `FiberHandle` or fiber map outside the reducer, hoping your state transitions and fiber lifecycles never drift out of sync. In Motive, `arm(SlaReminder)` and `invoke(NotifyAssignee)` belong to `Assigned` itself: entering starts them, leaving cancels them, and every `Done` and modeled `Error` outcome is required at compile time and assembly (while `Defect` listeners remain optional and singular timers expose only `Done`).",
            },
            {
              lead: "Parallel work and durability.",
              detail:
                "Adding two independent review tracks either multiplies a single union into a Cartesian product or splits the state into separate fields you must synchronize by hand. Surviving a crash with a single-owner timer already requires persisting the state alongside the committed deadline so a restart honors the remaining time instead of losing or resetting it. Multiple writers add optimistic concurrency checks, retried commands add idempotency keys, and outgoing notifications add a transactional outbox. Motive builds deadline persistence, checkpoints, concurrency fencing, and outbox delivery into the engine contract.",
            },
          ],
        },
        {
          _tag: "Explorable",
          ...growth,
          outcome:
            "At Rung 1 (flat states), a plain Effect `Schema.TaggedUnion` reducer is shorter than Motive. Across progressive requirements (Rung 2 pause, deep history, and an SLA timer; Rung 3 parallel Legal and Editorial review; Rung 4 crash recovery preserving a timer deadline), the reducer relies on external fiber coordination, manual union composition, and custom persistence, while Motive keeps those rules, regions, and checkpoints inside the chart and engine contract.",
        },
        {
          _tag: "Paragraph",
          text: "Starting in Motive when you already know an entity will own timers, async calls, or persistence saves you from writing the same feature twice: once as a tidy reducer, and a second time as a custom workflow runtime.",
        },
      ],
    },
    {
      id: "workflow",
      heading: "effect/workflow vs. Motive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because both libraries run on Effect and both can persist durable work on Effect Cluster, it is worth being crystal clear about how they differ.",
        },
        {
          _tag: "Paragraph",
          text: "`effect/workflow` models **durable procedures**: straight-line or branching programs written in `Effect.gen` where each `Activity.make` call memoizes its result, `DurableClock` suspends across long waits, and `Workflow.withCompensation` unwinds earlier steps when a later step fails. For an onboarding pipeline, a billing run, or an order fulfillment sequence with a clear start and finish, `effect/workflow` reads like ordinary sequential TypeScript and gives you replayable durability with very little ceremony.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "workflow.ts",
          code: `import { Effect, Schema } from "effect"
import { Activity, Workflow } from "effect/workflow"

export const FulfillOrder = Workflow.make("FulfillOrder", {
  payload: { orderId: Schema.NonEmptyString, amountCents: Schema.Int },
  idempotencyKey: ({ orderId }) => orderId,
  success: Schema.Struct({ receiptId: Schema.NonEmptyString }),
})

export const FulfillOrderLive = FulfillOrder.toLayer(({ orderId, amountCents }) =>
  Effect.gen(function* () {
    const chargeId = yield* Activity.make({
      name: "ChargeCard",
      success: Schema.NonEmptyString,
      execute: chargeCustomer(orderId, amountCents),
    })
    const shipmentId = yield* Activity.make({
      name: "ReserveInventory",
      success: Schema.NonEmptyString,
      execute: reserveStock(orderId),
    })
    return { receiptId: \`\${chargeId}:\${shipmentId}\` }
  }),
)

function chargeCustomer(orderId: string, amountCents: number) {
  return Effect.succeed("charge-" + orderId + "-" + amountCents)
}
function reserveStock(orderId: string) {
  return Effect.succeed("shipment-" + orderId)
}`,
        },
        {
          _tag: "Paragraph",
          text: "Motive models **long-lived, event-driven state machines**: entities that sit open for hours or months, react to arbitrary external commands in unpredictable orders, enforce which transitions are legal right now, and expose live typed views to UIs and APIs.",
        },
        {
          _tag: "Paragraph",
          text: "Try modeling a support ticket that can be assigned, paused, resumed, reassigned, paused again, escalated, and resolved while a dashboard subscribes to live status:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "",
              detail:
                "In `effect/workflow`, external commands are wired through named `DurableDeferred` tokens inside a manual event loop, and `Ticket.poll(executionId)` returns an `Option<Workflow.Result>`: `None` before a result is recorded, `Some(Suspended)` while waiting on a deferred, or `Some(Complete)` carrying an `Exit` once done. To show the live assignee, active timer countdown, or why a command was refused, you build and maintain a separate read model.",
            },
            {
              lead: "",
              detail:
                "In Motive, `accepts` declares the public command vocabulary, illegal chart commands return an explicit `Refused` without mutating state (and View sends fail with `EventRefused`), `View.make` publishes narrow typed projections with causal read positions (`after: receipt.position`), and the exact same machine runs in a browser SharedWorker for offline and multi-tab workflows without standing up a server cluster.",
            },
          ],
        },
        {
          _tag: "Explorable",
          ...procedure,
          outcome:
            "In Linear Fulfillment (Charge, Reserve, Notify with compensation), real `effect/workflow` via `WorkflowEngine.layerMemory` is more concise than an explicit state graph, and its suspend-and-resume run genuinely replays from memoized Step 1 while Motive's memory engine continues an active `Reserving` handler from a live wait (genuine restart recovery is shown in Rung 4 with IndexedDB). In Open-Ended Ticket (Assign, Pause, Resume, Reassign, and Resolve), wiring sequential `DurableDeferred` tokens gives `effect/workflow` a manual event loop whose `Ticket.poll(executionId)` reports `Some(Suspended)` during waits, while Motive handles arbitrary event loops natively with explicit `Refused` outcomes and live typed `View` reads.",
        },
        {
          _tag: "Paragraph",
          text: "The two tools also compose well in the same codebase. A Motive state can invoke an `effect/workflow` inside an Activity when a transition kicks off a multi-step linear job, and a step inside an `effect/workflow` can send a typed command to a long-lived Motive machine and await its view.",
        },
      ],
    },
    {
      id: "xstate",
      heading: "XState v5 vs. Motive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "XState v5 is a mature, battle-tested state machine library with a strong actor model, full support for compound states, parallel regions, and deep history, official adapters for React, Vue, and Svelte, and visual authoring through Stately Studio. If your team is not using Effect and wants framework-agnostic client UI actors with visual diagram editing, XState v5 is a great tool.",
        },
        {
          _tag: "Paragraph",
          text: "When you compare XState v5 and Motive on the same domain machine, three architectural differences stand out immediately.",
        },
        { _tag: "Subheading", text: "1. State-scoped schemas vs. actor-wide context" },
        {
          _tag: "Paragraph",
          text: "In XState v5, the state tree (`working.assigned`, `paused`) and extended data (`context`) are two separate structures. Even if you store a discriminated union inside `context`, TypeScript does not link active state paths to context fields for you, and exiting a state does not automatically drop its fields or archive them into history. You manage clearing, saving, and narrowing those fields inside `assign` actions.",
        },
        {
          _tag: "Paragraph",
          text: "In Motive, each state class *is* an Effect `Schema`. `Assigned` owns `assignee`; `Paused` owns `reason`. Leaving `Assigned` drops `assignee` (or records it inside `State.DeepHistory` if a history bookmark is declared). A `Query` anchored at `Assigned` proves at compile time that `Ticket.ticketId` and `Assigned.assignee` exist, and rejects reading `Paused.reason` without `Query.option(Paused)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "comparison-ticket.ts",
          code: `import { HistoryDefault, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
const Resume = Schema.TaggedStruct("Resume", {})
const SlaReminder = Timer.relative("SlaReminder")

const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", { ticketId: Schema.NonEmptyString }) {
  static states = States.make(() => [Working, Paused])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(SlaReminder),
    on(SlaReminder.Done),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign, Pause, Resume],
  init: ({ input }) => [new Ticket(input)],
})

// Compiles: Assigned proves both Ticket and Assigned are active.
export const assignedBanner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)`,
        },
        {
          _tag: "Explorable",
          ...context,
          outcome:
            "Running real XState v5 and Motive side by side on the same pause-and-resume Ticket shows both supporting nested states and deep history. In XState v5, `context.assignee` stays `string | undefined` in every state and remains populated during `paused` unless cleared and backed up manually in `assign` actions. In Motive, `Assigned` owns `assignee`, `Paused` owns `reason`, `State.DeepHistory` restores `Assigned` and its data on `Resume`, and a strict read of `Assigned` from `Unassigned`, `Paused`, or `Resolved` fails at compile time without `Query.option(Assigned)`.",
        },
        { _tag: "Subheading", text: "2. Native Effect services, typed errors, and Resources" },
        {
          _tag: "Paragraph",
          text: "In XState v5, side effects run as fire-and-forget actions or Promise, callback, and observable actors; integrating Effect services, typed `Cause` values, and scoped cleanup happens at the adapter boundary. In Motive, every Activity handler returns an `Effect.Effect<A, E, R>` supplied through Effect `Layer`s. Modeled errors must be handled by a rule or escalated, unexpected defects route to supervision or park the instance with an `Incident`, and `Resource` bindings tie external handles, secrets, and capacity permits directly to committed chart decisions so durable publication and settlement obligations retry across restarts while scoped `release` handles local teardown.",
        },
        { _tag: "Subheading", text: "3. Built-in durable engines, RPC views, and verification" },
        {
          _tag: "Paragraph",
          text: "XState gives you `actor.getPersistedSnapshot()` and leaves storage, locking, timer recovery, outbox delivery, multi-tab coordination, and live instance migration to your application code. Motive ships those layers directly: swap `StatechartEngine.layerMemory` for `@radiantops/motive-browser` (SharedWorker + IndexedDB) or `@radiantops/motive-cluster` (SQLite/PostgreSQL checkpoints, timely deadline wakes, outbox delivery, parking, and tree migrations), expose narrow surfaces with `View.make` and `@radiantops/motive-rpc`, and test interleavings ahead of time with `Simulator` and `ModelCheck`.",
        },
      ],
    },
    {
      id: "together",
      heading: "How these four tools compose in one codebase",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In real TypeScript systems, these tools sit cleanly alongside each other instead of fighting for the same job. Keep plain Effect `Schema.TaggedUnion` values inside Motive state fields and pure helpers, invoke an `effect/workflow` from a Motive Activity when a transition launches a straight-line backend saga, send a typed command from a workflow step back into a long-lived Motive machine, and leave XState actors on non-Effect frontends where their React, Vue, or Svelte adapters already fit.",
        },
      ],
    },
    {
      id: "alternatives",
      heading: "When another tool fits better",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive carries real machinery (state classes, `Rules.of`, `StatechartEngine`, and Effect `Layer` wiring), and there are clear cases where another tool is the right call:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Tiny, purely synchronous state with no timers or side effects:",
              detail:
                "A `Schema.TaggedUnion` and `Match.exhaustive` function takes 15 lines and adds zero runtime concepts.",
            },
            {
              lead: "Straight-line durable backend jobs with no open-ended event loop:",
              detail:
                "`effect/workflow` expresses sequential steps, retries, and compensations more concisely than an explicit state graph.",
            },
            {
              lead: "Non-Effect frontend apps that want React, Vue, or Svelte hooks and visual editing:",
              detail:
                "XState v5 and Stately Studio fit straight into non-Effect stacks without introducing Effect as a dependency.",
            },
            {
              lead: "Ultra-high-frequency inner loops (per-frame animation or audio DSP):",
              detail:
                "Keep hot 60fps math in plain mutable structs or signals, and use Motive for the higher-level modes and lifecycles around them.",
            },
          ],
        },
      ],
    },
  ],
})

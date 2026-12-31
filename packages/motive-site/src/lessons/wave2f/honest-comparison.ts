import { controlFlowPlate, lifetimeComparisonPlate } from "../../demos/honest-comparison/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const effectReducerCode = `import { Effect, Fiber, Ref } from "effect"

type TicketState =
  | { readonly _tag: "Unassigned" }
  | {
      readonly _tag: "Assigned"
      readonly assignee: string
      readonly reminder: Fiber.Fiber<void>
    }
  | { readonly _tag: "Paused"; readonly reason: string; readonly lastAssignee?: string }

const pause = (ref: Ref.Ref<TicketState>, reason: string) =>
  Effect.gen(function* () {
    const current = yield* Ref.get(ref)
    if (current._tag === "Assigned") {
      yield* Fiber.interrupt(current.reminder)
      yield* Ref.set(ref, { _tag: "Paused", reason, lastAssignee: current.assignee })
    } else if (current._tag === "Unassigned") {
      yield* Ref.set(ref, { _tag: "Paused", reason })
    }
  })`

const motiveTreeCode = `const Reminder = Timer.relative("Reminder")
const rules = Rules.of<typeof Ticket>()

class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done),
    on(Resolve, Resolved, ({ state, event }) => ({
      assignee: state.assignee,
      summary: event.summary,
    })),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
class Paused extends State.Atomic<Paused>()("Paused", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}`

const typestateQueriesCode = `import { Query } from "@radiantops/motive"

export const activeAssignee = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return {
      ticketId: (yield* Ticket).ticketId,
      assignee: (yield* Assigned).assignee,
    }
  }),
)

export const maybeAssignee = TicketChart.select(
  Query.gen(function* () {
    return {
      ticketId: (yield* Ticket).ticketId,
      assigned: yield* Query.option(Assigned),
    }
  }),
)`

const { lesson } = defineLesson({
  id: "understand/honest-comparison",
  title: "Comparing Motive, Effect & XState",
  examplePrefix: "honest-comparison",
  pageLayout: "reference",
  deck: "Plain Effect reducers, `effect/workflow`, XState v5, and Motive solve overlapping problems. They diverge on control-flow shape, state-scoped typing, and how the same machine scales from in-memory UI to durable execution.",
  summary:
    "A direct architectural comparison of plain Effect reducers, effect/workflow, XState v5, and Motive: where each tool fits best and how state lifetimes, typestate queries, and durability diverge.",
  keywords: [
    "comparison",
    "effect",
    "effect/workflow",
    "xstate",
    "state machine",
    "typestate",
    "durability",
    "history",
    "resource",
  ],
  symbols: [
    "Ref.get",
    "Fiber.interrupt",
    "State.Compound",
    "State.Atomic",
    "State.DeepHistory",
    "HistoryDefault.make",
    "Rules.of",
    "Timer.relative",
    "Query.gen",
    "Query.option",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "the-decision",
      heading: "Three shapes of stateful work",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Before adopting a state machine library, decide what shape your work actually takes. Plain Effect, `effect/workflow`, XState v5, and Motive look similar on a three-state counter, then separate quickly once cancellation, crash recovery, and long-lived external signals arrive.",
        },
        lifetimeComparisonPlate,
        {
          _tag: "Paragraph",
          text: "Straight-line jobs read naturally as sequential workflow scripts. Codebases outside Effect often pair a UI with a shared-context state machine. Motive brings state-scoped Schemas, compile-time typestate queries, automatic cancellation, and durable persistence to reactive state trees across memory, browser SharedWorkers, and Effect Cluster.",
        },
      ],
    },
    {
      id: "effect",
      heading: "Flat Effect reducers and effect/workflow",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In Effect, a `Ref` with a tagged union reducer takes a few dozen lines and fits request-scoped or small in-memory state cleanly. When a process must survive crashes across steps, `effect/workflow` gives you linear `Effect.gen` control flow backed by journaled Activities, `DurableClock`, and `DurableDeferred`.",
        },
        controlFlowPlate,
        {
          _tag: "Paragraph",
          text: "Motive diverges as soon as states own scoped fields, timers, async work, or nested cancellation, whether that machine drives a live UI in memory (like this website) or stays open to concurrent commands over hours or days on a server. Instead of wiring fiber interruption, tag checks, and resume bookmarks by hand, you declare a state tree that enforces those lifetimes structurally.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "ticket-reducer.ts",
          expand: true,
          code: effectReducerCode,
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "ticket-motive.ts",
          expand: true,
          code: motiveTreeCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Control flow shape:",
              detail:
                "Use `effect/workflow` when logic reads top to bottom with sequential steps and loops. Use Motive when an instance reacts to many external events, guards, and parallel regions in any order.",
            },
            {
              lead: "Nested cancellation scopes:",
              detail:
                "Leaving a parent state in Motive cancels every child timer, Activity, and spawned child machine automatically. In a `Ref` reducer, you track and interrupt each fiber yourself.",
            },
            {
              lead: "Compile-time typestate queries:",
              detail:
                "Anchoring `Query.gen` with `chart.at(Assigned).select(...)` proves active ancestor and state fields at compile time, removing manual tag checks and optional flags from readers.",
            },
            {
              lead: "History and Resource boundaries:",
              detail:
                "`State.DeepHistory` restores nested state fields across exits, and `Resource` separates durable keys and capacity ledgers from in-memory handles, publication, and erasure.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Axis", "Plain Effect Ref", "effect/workflow", "Motive"],
          rows: [
            [
              "Primary shape",
              "Small in-memory state or request-scoped coordinator",
              "Linear durable scripts with sequential steps and branches",
              "Reactive state trees across in-memory UI, browser workers, and durable Cluster",
            ],
            [
              "Durability",
              "In-memory only unless you persist state yourself",
              "Durable step journal, clock, and deferred signals",
              "Atomic checkpoints, timers, outbox, fencing, and park recovery",
            ],
            [
              "Cancellation",
              "Manual fiber handles and explicit `Scope` wiring",
              "Scoped workflow interruption and compensation",
              "Structural: exiting any parent cancels all child work",
            ],
            [
              "State reads",
              "Tagged union narrowing in caller code",
              "Local variables inside `Effect.gen`",
              "Compile-time checked `at(State).select(...)` and `Query.option`",
            ],
            [
              "External handles",
              "Effect services and `Scope`",
              "Effect services inside workflow Activities",
              "First-class `Resource` keys, grants, queues, and settlement",
            ],
          ],
        },
      ],
    },
    {
      id: "xstate",
      heading: "XState v5",
      blocks: [
        {
          _tag: "Paragraph",
          text: "XState v5 pioneered hierarchical state machines and the actor model in TypeScript. It brings a mature ecosystem, official bindings for React, Vue, and Svelte, visual authoring in Stately Studio, and zero dependency on Effect. If your project does not use Effect, or you want Stately's visual editor and framework bindings out of the box, XState v5 fits directly into that stack.",
        },
        {
          _tag: "Paragraph",
          text: "Motive takes a different architectural path in two places: how state data is typed across lifetimes, and how durability is built into the runtime from the ground up. Neither choice is universally better; each optimizes for a different host environment and failure model.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Shared context vs. state-scoped Schemas:",
              detail:
                "XState keeps machine data on one `context` object, so phase-specific fields often become optional properties or a discriminated union kept in sync with state values by hand. Motive binds each Effect `Schema` class to one state's lifetime and proves active reads at compile time via `Query.gen` and `at(State).select(...)`.",
            },
            {
              lead: "Effect-native and durable-first:",
              detail:
                "XState v5 persists actors through `getPersistedSnapshot()` (leaving storage, locking, and timer deadlines to your host) and XState v6 adds an experimental `xstate/durable` adapter that delegates persistence, timers, and replay to an external durable workflow host such as Temporal, Restate, or Cloudflare Durable Objects. Motive builds directly on Effect v4 (`Schema`, `Effect`, `Layer`, `Cause`, `Exit`, and Effect Cluster) and ships its own durable runtimes out of the box: atomic SQLite and PostgreSQL checkpoints, persisted timer deadlines, retries, ownership fencing, outbox delivery, parked-incident supervision, browser SharedWorker + IndexedDB persistence, and `Resource` key/handle separation under the same chart definition.",
            },
            {
              lead: "Ecosystem fit:",
              detail:
                "XState v5 works in any JavaScript codebase and gives teams a mature visual editor out of the box. Motive builds directly on Effect v4 and class-based Schema states to deliver compile-time typestate proofs and crash-safe execution across memory, browser SharedWorkers, and Cluster.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "typestate-queries.ts",
          expand: true,
          code: typestateQueriesCode,
        },
        {
          _tag: "Paragraph",
          text: "In `activeAssignee`, anchoring at `Assigned` lets TypeScript prove both `(yield* Ticket).ticketId` and `(yield* Assigned).assignee` exist with no optional chaining. In `maybeAssignee`, anchoring at the root forces `Query.option(Assigned)` because the ticket might not be in `Assigned`.",
        },
      ],
    },
    {
      id: "when-to-pick",
      heading: "How to choose",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Match the tool to the shape of the work and the runtime you are building on:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Plain Effect `Ref` reducer:",
              detail:
                "Best for small, single-process state with a few transitions and no timers, nested cancellation, or persistence requirements.",
            },
            {
              lead: "`effect/workflow`:",
              detail:
                "Best for sequential, top-to-bottom durable pipelines (onboarding, billing runs, multi-step jobs) where imperative control flow moves forward step by step.",
            },
            {
              lead: "XState v5:",
              detail:
                "Best for codebases outside Effect or teams standardized on Stately's visual editor and framework bindings.",
            },
            {
              lead: "Motive:",
              detail:
                "Best whenever you are modeling reactive state in Effect (in memory, in a browser SharedWorker across tabs, or durably on Effect Cluster) and want state-scoped Schemas, compile-time typestate queries, automatic cancellation on exit, deterministic simulation, or `Resource` boundaries that keep secrets and live handles out of checkpoints.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Need", "Plain Effect", "effect/workflow", "XState v5", "Motive"],
          rows: [
            [
              "In-memory UI and browser state",
              "Manual",
              "Journal overhead",
              "Built in",
              "Built in (`layerMemory` + SharedWorker)",
            ],
            ["Top-to-bottom durable job", "Manual", "Best fit", "External host", "Supported"],
            ["Non-Effect TypeScript codebase", "N/A", "N/A", "Best fit", "Requires Effect"],
            [
              "State-scoped Schemas + typestate queries",
              "Manual unions",
              "Local scope",
              "Shared context",
              "Built in",
            ],
            [
              "Durable timers, fencing, outbox, park ops",
              "Manual",
              "Clock + journal",
              "External store or host (experimental `xstate/durable` in v6)",
              "Built in",
            ],
            ["Resource key/handle + capacity ledger", "Manual", "Manual", "Manual", "Built in"],
          ],
        },
      ],
    },
    {
      id: "next",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "States, macrosteps, queries, Views, and Resources",
              "[Core Concepts](/docs/understand/concepts)",
            ],
            ["Build your first machine step by step", "[Getting Started](/docs/start/getting-started)"],
            ["Fast tour of rules, Activities, and outcomes", "[Crash Course](/docs/start/crash-course)"],
            [
              "Memory, browser SharedWorker, and durable Cluster",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "Checkpoints, fencing, outbox, and park recovery",
              "[Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
            ],
            [
              "Keeping secrets, grants, and handles out of checkpoints",
              "[Resource Boundaries](/docs/resource-boundaries/overview)",
            ],
          ],
        },
      ],
    },
  ],
})

export const honestComparison: PublishedLesson = {
  lesson,
  examples: [],
}

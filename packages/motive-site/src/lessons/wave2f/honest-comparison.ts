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
  deck: "Plain Effect reducers, `effect/workflow`, XState v5, and Motive solve overlapping problems. The right choice depends on whether your work is a straight-line workflow, a shared-context state machine, or a long-lived durable tree.",
  summary:
    "A direct architectural comparison of plain Effect reducers, effect/workflow, XState v5, and Motive: where each tool fits best, how state lifetimes and durability diverge, and when to skip Motive.",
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
          text: "If your work reads top to bottom from start to finish, a durable workflow script is clearer than any transition table. If your state lives in a browser widget or a codebase outside Effect, a shared-context state machine is faster to adopt. Motive targets the third case: long-lived reactive trees where states own scoped data, timers, Activities, and durable Resource authority.",
        },
      ],
    },
    {
      id: "effect",
      heading: "Flat Effect reducers and effect/workflow",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you already write Effect, reach for the smallest primitive that holds your invariants. A `Ref` with a tagged union reducer takes a few dozen lines, adds zero framework concepts, and fits request-scoped or in-memory state cleanly. When a process must survive crashes across steps, `effect/workflow` gives you linear `Effect.gen` control flow backed by journaled Activities, `DurableClock`, and `DurableDeferred`.",
        },
        controlFlowPlate,
        {
          _tag: "Paragraph",
          text: "Motive diverges when an instance stays open to concurrent external commands over hours or days. Instead of managing fiber interruption, tag checks, and resume bookmarks inside imperative loops, you declare a state tree that enforces those lifetimes structurally.",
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
              "Long-lived reactive state trees with concurrent signals",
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
          text: "XState v5 pioneered hierarchical state machines and the actor model in TypeScript. It brings a mature ecosystem, official bindings for React, Vue, and Svelte, visual authoring in Stately Studio, and zero dependency on Effect. If your project does not use Effect, or you want a lightweight UI state machine with visual tooling, XState v5 is the simpler choice.",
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
                "Motive builds directly on Effect v4 (`Schema`, `Effect`, `Layer`, `Cause`, `Exit`, and Effect Cluster). Durable timers, retries, SQLite and PostgreSQL checkpoints, ownership fencing, outbox delivery, parked-incident supervision, and `Resource` key/handle separation are core engine guarantees rather than persistence layered around an in-memory actor.",
            },
            {
              lead: "Ecosystem tradeoff:",
              detail:
                "XState v5 works in any JavaScript codebase and gives teams a mature visual editor out of the box. Motive asks you to adopt Effect v4 and class-based Schema states in return for compile-time typestate proofs and crash-safe execution across memory, browser SharedWorkers, and Cluster.",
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
      heading: "How to pick, and when to skip Motive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive carries real conceptual weight: Effect v4, Schema classes per state, explicit rule tables, and layered engine bindings. Skip it whenever a simpler tool already models your failure modes honestly.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Pick a plain Effect `Ref` reducer when:",
              detail:
                "State stays in one process, has a handful of transitions, and needs no durable timers, crash recovery, or nested cancellation trees.",
            },
            {
              lead: "Pick `effect/workflow` when:",
              detail:
                "You need crash-safe Effect execution for an imperative pipeline (onboarding, billing runs, multi-step jobs) where control flow moves forward step by step.",
            },
            {
              lead: "Pick XState v5 when:",
              detail:
                "Your codebase does not use Effect, you want Stately's visual tooling and framework ecosystem, or your machine is primarily an in-memory client actor.",
            },
            {
              lead: "Pick Motive when:",
              detail:
                "You already build on Effect and need hierarchical or parallel states, compile-time typestate queries, automatic cancellation on exit, durable Cluster or SharedWorker persistence, or `Resource` boundaries that keep secrets and live handles out of checkpoints.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Need", "Plain Effect", "effect/workflow", "XState v5", "Motive"],
          rows: [
            ["Zero-framework in-memory state", "Best fit", "Overkill", "Good fit", "Overkill"],
            ["Top-to-bottom durable job", "Manual", "Best fit", "Manual", "Possible"],
            ["Non-Effect TypeScript / UI actor", "N/A", "N/A", "Best fit", "Requires Effect"],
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
              "External store",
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

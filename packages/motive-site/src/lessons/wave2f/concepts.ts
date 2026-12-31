import { ticketPlate, instanceCutaway } from "../../demos/concepts/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const ticketCode = `const rules = Rules.of<typeof Ticket>()

export class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Paused, Resolved])
}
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
}`

const bannerCode = `export const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      who: (yield* Assigned).assignee,
    }
  }),
)`

const viewCode = `export const TicketView = View.make(TicketChart)
  .withView("banner", banner, { schema: BannerSchema, error: Schema.Never })
  .withSend([Assign, Pause, Resume, Resolve])`

const { lesson } = defineLesson({
  id: "understand/concepts",
  title: "Core Concepts",
  examplePrefix: "concepts",
  pageLayout: "reference",
  deck: "A Motive state machine is a tree of typed states that own their data, their rules, and their running work.",
  summary:
    "How Motive models states as Effect Schemas and lifetime boundaries, runs pure atomic macrosteps, checks reads at compile time with at(State).select(...), and separates Snapshots, Views, and Resource ledgers.",
  keywords: [
    "state machine",
    "schema",
    "compound",
    "parallel",
    "macrostep",
    "query",
    "view",
    "snapshot",
    "resource ledger",
  ],
  symbols: [
    "State.Compound",
    "State.Atomic",
    "State.Parallel",
    "State.DeepHistory",
    "Rules.of",
    "Statechart.make",
    "Query.gen",
    "View.make",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "states-own-data",
      heading: "States own their fields and work",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In ordinary TypeScript, workflow state starts as a status string plus optional fields and background jobs you remember to clean up by hand. In Motive, each state is an Effect Schema class that owns its fields, rules, and live work.",
        },
        ticketPlate,
        {
          _tag: "Paragraph",
          text: "Put a field on the narrowest state that needs it. Leaving a state drops its fields and cancels any timers, Activities, or child machines mounted on it; re-entering constructs fresh data and starts fresh work.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "ticket.ts",
          expand: true,
          code: ticketCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Compound and parallel trees:",
              detail:
                "`State.Compound` keeps one active child at a time (tuple index `0` is the default), while `State.Parallel` runs every region at once. Entry walks outside-in and exit unwinds in exact reverse.",
            },
            {
              lead: "Shared parent rules:",
              detail:
                "Declaring `on(Pause, Paused)` on `Working` handles `Pause` for every child underneath it without repeating the rule on each leaf.",
            },
            {
              lead: "History restores data, not fibers:",
              detail:
                "`State.ShallowHistory` and `State.DeepHistory` remember prior state fields across exit, then re-run `entry()` and start fresh timers or Activities on return.",
            },
          ],
        },
      ],
    },
    {
      id: "pure-steps",
      heading: "Pure steps, committed once",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every incoming command runs a synchronous, pure decision called a macrostep. Motive selects winning rules from the active leaves upward, drains any eventless `always(...)` edges and internal `.raise(...)` events, and publishes one immutable `Snapshot`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Refusal changes nothing:",
              detail:
                "If no active rule matches an event, or its guard returns `false`, the engine returns `Refused` and leaves the sequence number untouched.",
            },
            {
              lead: "Validation happens before commit:",
              detail:
                "Malformed commands fail before any rule runs, and an invalid `.update(...)` rolls back the entire step so observers never see a half-written configuration.",
            },
            {
              lead: "Side effects run after commit:",
              detail:
                "Rules record intent to arm a timer, invoke an Activity, emit an event, or claim a Resource key. The engine executes that work only after the decision commits.",
            },
          ],
        },
      ],
    },
    {
      id: "typed-reads",
      heading: "Typed reads without boolean flags",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because each state owns its own Schema, reading a field never needs an `isAssigned` flag or a cast. Anchor a `Query.gen` at the state that proves the path is active, and TypeScript checks every read at compile time.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "banner.ts",
          expand: true,
          code: bannerCode,
        },
        {
          _tag: "Paragraph",
          text: "Inside `banner`, `(yield* Assigned).assignee` is a plain `string`, while reading a sibling like `(yield* Paused).reason` is a compile-time error unless you explicitly use `Query.option(Paused)`. Calling `client.read(banner)` returns `Option.some(...)` while `Assigned` is active and `Option.none()` otherwise.",
        },
      ],
    },
    {
      id: "who-knows",
      heading: "Definitions, instances, Views, and Resources",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `Statechart` definition is pure data with no runtime attached. Bind handlers, storage, and Resource providers through Effect `Layer`s to run the exact same machine in memory, in a browser SharedWorker over IndexedDB, or durably across Effect Cluster runners on SQLite or PostgreSQL.",
        },
        instanceCutaway,
        {
          _tag: "Code",
          language: "ts",
          filename: "view.ts",
          expand: true,
          code: viewCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Snapshot and Resource ledger:",
              detail:
                'Durable committed state holding the active path, typed fields, sequence number, timer deadlines, and Resource keys (like `"stripe-prod"`) alongside their grant and queue ledger.',
            },
            {
              lead: "View:",
              detail:
                'A narrowed public surface (`View.make`) for browsers and remote callers that exposes only chosen projections (`view.read("banner")`) and accepted commands.',
            },
            {
              lead: "Resource provider:",
              detail:
                "An in-memory Effect `Layer` across the durability boundary that opens a granted key into a live handle or credential during an Activity so secrets never enter a checkpoint.",
            },
          ],
        },
      ],
    },
    {
      id: "questions",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            ["Build a voice call step by step", "[Getting Started](/docs/start/getting-started)"],
            ["Fast tour of rules, Activities, and outcomes", "[Crash Course](/docs/start/crash-course)"],
            [
              "State trees, parallel regions, and history",
              "[State Topology and History](/docs/understand/state-topology-and-history)",
            ],
            [
              "Typed queries, options, and perspectives",
              "[Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "Keeping secrets and handles out of checkpoints",
              "[Resource Boundaries](/docs/resource-boundaries/overview)",
            ],
            [
              "Memory, browser SharedWorker, and durable Cluster",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "Deterministic simulation and 41-case contract suite",
              "[Testing, Simulation, and Conformance](/docs/understand/testing-simulation-and-conformance)",
            ],
            ["Compile-time, assembly, and runtime errors", "[Diagnostics](/docs/understand/laws)"],
          ],
        },
      ],
    },
  ],
})

export const concepts: PublishedLesson = {
  lesson,
  examples: [],
}

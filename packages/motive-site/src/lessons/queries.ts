import { exhibits } from "../scenarios/exhibits.js"
import { Selection, Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson, excerpt } from "./authoring.js"
import { Finish, PackingListChart, Ship, items, packingItems } from "./charts/packing.js"
import { action, evidence, experiment, readout, valueOf } from "./runtime.js"
import { sources } from "./sources/queries.js"

function show<A>(option: Option.Option<A>, format: (a: A) => string): string {
  return Option.isSome(option) ? "Some(" + format(option.value) + ")" : "None"
}

const createRuntime = experiment(
  () => Effect.runSync(Simulator.make(PackingListChart)),
  (run) => {
    const strict = Selection.option(items, run.snapshot)
    const nested = Selection.option(packingItems, run.snapshot)
    return evidence(
      run,
      [action("Finish"), action("Ship")],
      [
        readout(
          "Selection.option(items, snapshot)",
          show(strict, (a) => JSON.stringify(a)),
        ),
        readout(
          "Selection.option(packingItems, snapshot)",
          show(nested, (value) => show(value, (a) => JSON.stringify(a))),
          "active",
        ),
        readout("Packing perspective", nested._tag),
      ],
    )
  },
  (run, id) => Result.getOrThrow(run.send(id === "Finish" ? Finish.make({}) : Ship.make({}))),
)
const program = sources.packing
const shared = { runtimeKey: "packing", program, chart: PackingListChart, createRuntime }

export const queries = defineLesson({
  id: "data-and-queries/query-option",
  title: "Typestate Queries",
  examplePrefix: "packing",
  companionScenario: "ticket",
  deck: "Read state fields safely by anchoring queries to the state that holds them or using Query.option for optional branches.",
  summary:
    "Compare a strict selection at Collecting with an optional selection at its parent Packing state.",
  keywords: ["Collecting", "PackingList", "Ready", "presence", "ancestor", "sibling", "strict read"],
  symbols: ["Query.gen", "Query.option", "Selection.option", "chart.at"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      ...shared,
      source: excerpt(program, "import", "export const packingItems"),
      focus: [".at(Collecting)", "yield* Collecting"],
      title: "Anchor a strict read at Collecting",
      body: "Inside `at(Collecting)`, `yield* Collecting` is guaranteed to exist. Send `Finish` to move to `Ready`: because `Collecting` is no longer active, the selection returns `None`.",
    },
    {
      ...shared,
      source: program,
      focus: [".at(Packing)", "Query.option(Collecting)", "Option.map"],
      title: "Anchor at the parent and read the child optionally",
      body: "Move the anchor up to `Packing` and read `Query.option(Collecting)`. While collecting you get `Some(Some(items))`; `Finish` gives `Some(None)` (still packing, no longer collecting); `Ship` leaves `Packing` and returns `None`.",
      note: "The inner `Option` tells you whether `Collecting` is active; the outer `Option` tells you whether `Packing` itself is active.",
    },
  ],
  proseSections: [
    {
      id: "illegal-sibling-read",
      heading: "Why a strict sibling read fails",
      blocks: [
        {
          _tag: "Code",
          language: "ts",
          filename: "illegal-read.ts",
          code: `PackingListChart.at(Ready).select(
  Query.gen(function* () {
    return (yield* Collecting).items
  }),
)`,
          caption: "Invalid on purpose: Ready and Collecting are mutually exclusive siblings.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "StrictReadMustBeProvablyActive",
          text: "Being in `Ready` guarantees `Collecting` is inactive. Anchor a strict read at `Collecting`, or anchor at `Packing` and read `Collecting` with `Query.option`.",
        },
      ],
    },
    {
      id: "state-owns-data-and-work",
      heading: "Applying state-scoped fields to a ticket",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An unassigned ticket has no assignee, so put `assignee` on `Assigned` rather than making it nullable at the root. It exists while `Assigned` is active and is cleared on exit. Each state class works as an Effect `Schema`, a constructor, a `Query` target, and a scope for activities and timers.",
        },
        {
          _tag: "Paragraph",
          text: "`State.Compound` activates one child at a time, starting with the first entry in `States.make`. Here `Ticket` starts in `Working`, which starts in `Unassigned`. Binding rules with `Rules.of` lets TypeScript typecheck every state read right where you write it.",
        },
        {
          _tag: "Code",
          filename: "ticket.ts",
          language: "ts",
          caption: "A complete Motive ticket lifecycle with deep history and a locally checked selection.",
          code: exhibits.ticket,
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "Public events are opt-in",
          text: "If you omit `accepts` in `Statechart.make`, external callers cannot send any commands. Internal rules can still raise private events; only events listed in `accepts` are exposed publicly.",
        },
      ],
    },
    {
      id: "run-in-memory-and-simulator",
      heading: "Start an instance, send commands, and read selections",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start ticket 42 on the memory engine. A command can commit a step (`Handled`), find no enabled rule (`Refused`), or reach an instance that still needs an explicit start (`NotStarted`). A refused command leaves the sequence unchanged.",
        },
        {
          _tag: "Code",
          filename: "run-ticket.ts",
          language: "ts",
          caption:
            "After `Assign`, the `banner` selection can read the ticket ID and Ada’s name. Pause and resume to see when the name returns.",
          code: `import {
  Statechart,
  StatechartEngine,
} from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { TicketChart, banner } from "./ticket.js"

const Live = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

export const program = Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(
    Statechart.id("42"),
  )
  yield* ticket.start({ ticketId: "42" })

  yield* ticket.send.Assign({ assignee: "Ada Chen" })
  // Option.some({ id: "42", who: "Ada Chen" })
  const assigned = yield* ticket.read(banner)

  yield* ticket.send.Pause({
    reason: "Waiting on customer",
  })
  // Option.none()
  const paused = yield* ticket.read(banner)

  yield* ticket.send.Resume()
  // Option.some({ id: "42", who: "Ada Chen" })
  const resumed = yield* ticket.read(banner)

  yield* ticket.send.Resolve({
    summary: "Fixed root cause",
  })
  return { assigned, paused, resumed }
}).pipe(Effect.provide(Live))`,
        },
        {
          _tag: "Paragraph",
          text: "Use `Simulator.make` to try commands without starting handlers. Each successful send gives you a new simulator and its trace. Try another command on an earlier simulator to explore a different outcome. `Selection.option` tells you whether the banner is present at each step.",
        },
        {
          _tag: "Code",
          filename: "ticket.test.ts",
          language: "ts",
          code: `import { Selection, Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import {
  Assign,
  Pause,
  Resume,
  TicketChart,
  banner,
} from "./ticket.js"

export const replay = Effect.gen(function* () {
  const s0 = yield* Simulator.make(TicketChart, {
    input: { ticketId: "42" },
  })
  const s1 = Result.getOrThrow(
    s0.send(Assign.make({ assignee: "Ada Chen" })),
  )
  const s2 = Result.getOrThrow(
    s1.send(
      Pause.make({ reason: "Waiting on customer" }),
    ),
  )
  const s3 = Result.getOrThrow(s2.send(Resume.make({})))

  return {
    // Option.none()
    whilePaused: Selection.option(banner, s2.snapshot),
    afterResume: Option.getOrThrow(
      Selection.option(banner, s3.snapshot),
    ),
  }
})`,
        },
      ],
    },
    {
      id: "local-compile-time-proofs",
      heading: "Compile-time state guarantees",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside a `Query`, `yield* Assigned` is a strict read. At `TicketChart.at(Assigned)` you can also read `Working` and `Ticket` because both ancestors must be active. A `State.Parallel` guarantees its regions. A `State.Compound` guarantees a child only when there’s no choice.",
        },
        {
          _tag: "Paragraph",
          text: "Try reading `Paused` from `Assigned`. TypeScript reports `StrictReadMustBeProvablyActive` at `select`, naming the state and phase. Use `Query.option(Paused)` to accept absence or move the selection to `TicketChart.at(Paused)`.",
        },
        {
          _tag: "Code",
          filename: "proof-error.ts",
          language: "ts",
          caption:
            "The commented selection tries to read `Paused` while `Assigned` is active. Both alternatives below compile.",
          code: `import { Query } from "@radiantops/motive"
import {
  Assigned, Paused, Ticket, TicketChart,
} from "./ticket.js"

// StrictReadMustBeProvablyActive<"Paused", "perspective">
// export const illegal = TicketChart.at(Assigned).select(
//   Query.gen(function* () {
//     return (yield* Paused).reason
//   }),
// )

// Valid: Assigned implies Working and Ticket are active.
export const assignedSummary = TicketChart.at(
  Assigned,
).select(
  Query.gen(function* () {
    const id = (yield* Ticket).ticketId
    return id + " → " + (yield* Assigned).assignee
  }),
)

// Remedy 1: make the read explicitly optional
export const optionalReason = TicketChart.at(
  Assigned,
).select(
  Query.gen(function* () {
    return yield* Query.option(Paused) // Option<Paused>
  }),
)

// Remedy 2: anchor the perspective at Paused itself
export const pausedBanner = TicketChart.at(Paused).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      reason: (yield* Paused).reason,
    }
  }),
)`,
        },
      ],
    },
    {
      id: "hierarchy-and-guards",
      heading: "Hierarchy helpers and guarded selections",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `Query` reads one snapshot or one step in progress. It runs synchronously. Use the hierarchy helpers to keep exhaustive matches checked as the chart grows.",
        },
        {
          _tag: "Table",
          headers: ["Query helper", "Required kind", "Return shape"],
          rows: [
            [
              "`yield* StateClass`",
              "Any active state",
              "Decoded state instance with its fields and methods",
            ],
            [
              "`yield* Query.option(StateClass)`",
              "Any state in chart",
              "`Option<StateInstance>` with `None` when inactive",
            ],
            [
              "`yield* Query.substate(Compound)`",
              "Active Compound",
              "Discriminated union of direct non-History children",
            ],
            [
              "`yield* Query.substates(Parallel)`",
              "Active Parallel",
              "Record mapping each direct region tag to its instance",
            ],
            [
              "`yield* Query.compound(Compound)`",
              "Active Compound",
              "`{ state, substate }` pairs the parent and active child",
            ],
            [
              "`yield* Query.parallel(Parallel)`",
              "Active Parallel",
              "`{ state, substates }` pairs the parent and all regions",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "`Guard.and(Guard.active(Assigned), isAda)` runs left to right. Inside `isAda` and the guarded actions you can read `Assigned` strictly. Reverse the operands and that proof disappears.",
        },
        {
          _tag: "Code",
          filename: "guards.ts",
          language: "ts",
          code: `import { Guard, Query } from "@radiantops/motive"
import {
  Assigned,
  Ticket,
  TicketChart,
} from "./ticket.js"

const isAda = Query.gen(function* () {
  return (yield* Assigned).assignee === "Ada Chen"
})

export const adaOnly = TicketChart.when(
  Guard.and(Guard.active(Assigned), isAda),
).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      assignee: (yield* Assigned).assignee,
    }
  }),
)`,
        },
      ],
    },
    {
      id: "component-placements-and-brands",
      heading: "Reusable components and distinct state brands",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'A parallel review desk needs two copies of the same `Review` subtree. Define it once with `Component.make`, then place it with `Review.as<Legal>()("Legal")` and `Review.as<Editorial>()("Editorial")`. Each copy gets its own event addresses, so `Legal.events.Approve` leaves `Editorial.Waiting` alone.',
        },
        {
          _tag: "Paragraph",
          text: "For separately declared states with the same tag and fields, use the second type argument of `State.Atomic` to give each a distinct identity. Without it, `Statechart.make` can report `StateMountsAtMostOnce` before either state is read.",
        },
        {
          _tag: "Code",
          filename: "desk-component.ts",
          language: "ts",
          code: `import {
  Component,
  Rules,
  State,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Review = Component.make(({ namespace }) => {
  const e = namespace(
    Schema.Union([
      Schema.TaggedStruct("Approve", {}),
      Schema.TaggedStruct("Recorded", {}),
      Schema.TaggedStruct("Reset", {}),
    ]),
  )
  const review = Rules.of<typeof Review>()

  class Review extends State.Compound<Review>()(
    "Review",
  ) {
    static states = States.make(() => [Waiting, Approved])
    static rules = review(this, ({ on }) => [
      on(e.Reset, Waiting),
    ])
  }

  class Waiting extends State.Atomic<Waiting>()(
    "Waiting",
  ) {
    static rules = review(this, ({ on }) => [
      on(e.Approve).raise(e.Recorded, () => ({})),
      on(e.Recorded, Approved),
    ])
  }

  class Approved extends State.Done<Approved>()(
    "Approved",
  ) {}
  return Review
})`,
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Stay inside Packing after leaving Collecting.",
      expected: "The `Packing` selection returns `Some(None)`.",
      check: (s) => valueOf(s, "Selection.option(packingItems, snapshot)") === "Some(None)",
    },
    {
      beatId: "beat-2",
      prompt: "Leave Packing altogether.",
      expected: "The ancestor selection now reads `None`.",
      check: (s) => valueOf(s, "Selection.option(packingItems, snapshot)") === "None",
    },
  ],
})

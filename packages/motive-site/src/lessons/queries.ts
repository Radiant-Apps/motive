import { examples, queryOptionExplorable } from "../demos/QueryOptionExplorable.js"
import { exhibits } from "../scenarios/exhibits.js"
import { defineLesson } from "./authoring.js"

export const queries = defineLesson({
  id: "data-and-queries/query-option",
  title: "Typestate Queries",
  pageLayout: "reference",
  examplePrefix: "query-option",
  companionScenario: "ticket",
  deck: "Read active states strictly and use `Query.option` for branches that come and go.",
  summary:
    "When to read states strictly versus optionally, why Selection.option returns Option<Option<A>>, why Query.option rejects composed queries with InvalidQuerySubject, and how Query.option behaves in entry actions and Interrupted snapshots with Query.each.",
  keywords: [
    "typestate",
    "strict read",
    "optional read",
    "Query.option",
    "Query.optionEach",
    "Selection.option",
    "Option<Option<A>>",
    "InvalidQuerySubject",
    "StrictReadMustBeProvablyActive",
    "StrictEachReadRequiresMountedSite",
    "entry",
    "Interrupted",
  ],
  symbols: [
    "Query.gen",
    "Query.option",
    "Query.optionEach",
    "Query.each",
    "Query.substate",
    "Query.substates",
    "Query.compound",
    "Query.parallel",
    "Selection.option",
    "Guard.active",
    "Guard.and",
    "chart.at",
    "chart.when",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "InvalidQuerySubject",
    "StrictEachReadRequiresMountedSite",
    "StrictReadRequiresActiveState",
    "ReadMustBelongToChart",
    "HierarchyReadRequiresExpectedStateKind",
    "GuardMustProveActiveState",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "strict-vs-optional",
      heading: "Strict reads vs. Query.option",
      blocks: [
        {
          _tag: "Paragraph",
          text: "At `Working`, `Query.option(Assigned)` can return `None`. Inside `Query.gen`, `yield* Assigned` requires proof. Replay the ticket to compare both reads.",
        },
        {
          _tag: "Explorable",
          ...queryOptionExplorable,
          outcome:
            'In TicketChart, Selection.option returns Some(None) in Unassigned, Some(Some("Sam")) in Assigned, and None in Paused or Resolved. Resume restores the assignee. A strict read of Paused at Assigned fails with StrictReadMustBeProvablyActive<"Paused", "perspective">.',
        },
        {
          _tag: "Subheading",
          text: "What the anchor proves",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript computes which states must be active from the state tree. Start at the anchor from `chart.at(S)`, the rule’s owning state or a `Guard.active(S)` proof. Walk up through every ancestor, then down through every mandatory child. A `State.Parallel` guarantees all its regions. A `State.Compound` guarantees its only child. Stop when there’s a choice.",
        },
        {
          _tag: "Paragraph",
          text: 'In `TicketChart`, anchoring at `Assigned` proves `Assigned`, `Working` and `Ticket`. Both `(yield* Ticket).ticketId` and `(yield* Assigned).assignee` typecheck without null checks. A strict read of `(yield* Paused).reason` fails at `.select(...)` with `StrictReadMustBeProvablyActive<"Paused", "perspective">`. Inside a rule or guard, the second argument names `"rule"` or `"guard"`.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "ticket.ts",
          code: exhibits.ticket,
          caption: "Working owns Unassigned and Assigned. Paused and Resolved are siblings of Working.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "proof-error.ts",
          code: `import { Guard, Query } from "@radiantops/motive"
import { Assigned, Paused, Ticket, TicketChart } from "./ticket.js"

// StrictReadMustBeProvablyActive<"Paused", "perspective">
// export const illegal = ${examples.rejected.replaceAll("\n", "\n// ")}

// Valid: Assigned implies Working and Ticket are active.
export const assignedBanner = ${examples.assignedBanner}

// Fix 1: keep the anchor at Assigned and make the sibling read optional.
export const optionalReason = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return yield* Query.option(Paused) // Always None at this anchor
  }),
)

// Fix 2: move the anchor to Paused so reason is guaranteed.
export const pausedBanner = TicketChart.at(Paused).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      reason: (yield* Paused).reason,
    }
  }),
)

// Fix 3: establish presence with Guard.and left to right.
const isSam = Query.gen(function* () {
  return (yield* Assigned).assignee === "Sam"
})

export const samAssigned = TicketChart.when(
  Guard.and(Guard.active(Assigned), isSam),
).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      assignee: (yield* Assigned).assignee,
    }
  }),
)`,
          caption:
            "Uncomment `illegal` to trigger `StrictReadMustBeProvablyActive`. At Assigned, an optional read of Paused always yields None. Anchor at Paused if you need its reason.",
        },
        {
          _tag: "Paragraph",
          text: "`Guard.and` carries proofs left to right. In `Guard.and(Guard.active(Assigned), isSam)`, the first clause lets `isSam` read `Assigned` strictly. Reversing the operands removes that proof. `Guard.or` retains only proofs common to every branch. Neither `Guard.inactive(...)` nor `Guard.not(...)` proves presence. Passing a guard that proves no active state to `chart.when(...)` fails with `GuardMustProveActiveState`.",
        },
      ],
    },
    {
      id: "nested-option",
      heading: "Why Selection.option returns Option<Option<A>>",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Selection.option(selection, snapshot)` checks whether the selection's anchor state (and any `when` guard) is active on `snapshot`. If the anchor is inactive, `Selection.option` returns outer `Option.none()` immediately without executing the query. If the anchor is active, it runs the query and wraps whatever the query returns in outer `Option.some(...)`.",
        },
        {
          _tag: "Paragraph",
          text: "Flattening the result would collapse two different facts into one `None`. Anchor at `Working` and read the assignee optionally. In `Option<Option<string>>`, the outer `Option` answers whether `Working` is active. The inner `Option` answers whether `Assigned` is active inside `Working`. `client.read(selection)` and `client.observe(selection)` preserve both layers.",
        },
        {
          _tag: "Table",
          headers: ["Selection.option result", "Active path", "Working", "Assigned", "What to render"],
          rows: [
            [
              '`Some(Some("Sam"))`',
              "Ticket → Working → Assigned",
              "Active",
              "Active",
              "Show Sam in the working panel.",
            ],
            [
              "`Some(None)`",
              "Ticket → Working → Unassigned",
              "Active",
              "Inactive",
              "Keep the panel and show an unassigned placeholder.",
            ],
            [
              "`None`",
              "Ticket → Paused or Ticket → Resolved",
              "Inactive",
              "Not evaluated",
              "Unmount the working panel.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'The same split shows up in `workingHeader`. At `TicketChart.at(Working)`, read the ancestor `Ticket` strictly and the child `Assigned` optionally. In `Unassigned` you get `Some({ id: "42", assignee: None })`.',
        },
        {
          _tag: "Paragraph",
          text: "If the component only renders while assigned, `TicketChart.at(Assigned)` proves that `Assigned` is active. You can then replace `Query.option(Assigned)` and its mapping with `(yield* Assigned).assignee`, as `assignedBanner` does. That strict read removes the inner `Option`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "nested-option.ts",
          code: `import { Query } from "@radiantops/motive"
import { Option } from "effect"
import { Assigned, Ticket, TicketChart, Working } from "./ticket.js"

// Selection.option returns Option<Option<string>>:
//   Some(Some("Sam")) in Assigned
//   Some(None)        in Unassigned
//   None              in Paused or Resolved
export const optionalAssignee = ${examples.optionalAssignee}

// Strict ancestor and optional child.
export const workingHeader = ${examples.workingHeader}`,
          caption: "Outer None means Working exited. Inner None means Working is active without Assigned.",
        },
      ],
    },
    {
      id: "why-not-composed-queries",
      heading: "Why Query.option rejects composed queries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Query.option(...)` needs one identifiable subject. A generator can read multiple states and run arbitrary JavaScript. If the whole generator returned `None` on failure, you couldn’t tell which state was absent or whether the code had a bug.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript rejects the generator below because it returns a composed `Query.Of` instead of a single-subject `Query.Reference`. At runtime, Motive rejects composed queries from `Query.gen`, `Query.map`, `Query.flatMap`, `Query.zip`, `Query.all` and `Query.of` with `InvalidQuerySubject`. Even a shallow copy of `Query.substate(Working)` loses its identity.",
        },
        {
          _tag: "Paragraph",
          text: "To make a derived value optional, wrap each optional subject with `Query.option(...)` inside the query and map over the resulting `Option` (or pass `Query.option(Assigned)` directly into `Query.map`).",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "composed-query.ts",
          code: `import { Query } from "@radiantops/motive"
import { Option } from "effect"
import { Assigned, Ticket, TicketChart, Working } from "./ticket.js"

// Wrong: Query.gen returns Query.Of, not a single-subject Reference.
// TypeScript rejects it, and bypassing types throws InvalidQuerySubject.
// const bad = Query.option(
//   Query.gen(function* () {
//     return \`\${(yield* Ticket).ticketId}:\${(yield* Assigned).assignee}\`
//   }),
// )

// Right: wrap the optional subject itself, then compose with Option.map.
export const ticketSummary = TicketChart.at(Working).select(
  Query.gen(function* () {
    const id = (yield* Ticket).ticketId
    const assigned = yield* Query.option(Assigned)
    return Option.map(assigned, (state) => \`\${id}:\${state.assignee}\`)
  }),
)

// Single-subject hierarchy reads are References and can be wrapped directly.
export const optionalWorkSubstate = TicketChart.select(
  Query.option(Query.substate(Working)),
)`,
          caption:
            "Keep `Query.option` on the subject and transform the resulting `Option` inside `Query.gen` or `Query.map`.",
        },
        {
          _tag: "Table",
          headers: ["Optional read", "Subject", "Value inside Query.gen"],
          rows: [
            ["`Query.option(Assigned)`", "State class", "`Option<Assigned>`"],
            [
              "`Query.option(Query.substate(Working))`",
              "Compound child",
              "`Option<Unassigned | Assigned>`",
            ],
            [
              "`Query.option(Query.compound(Working))`",
              "Compound and child",
              "`Option<{ state: Working; substate: Unassigned | Assigned }>`",
            ],
            [
              "`Query.option(Query.substates(Reviewing))`",
              "Parallel regions",
              "An `Option` of a record keyed by region tag",
            ],
            [
              "`Query.option(Query.parallel(Reviewing))`",
              "Parallel and regions",
              "An `Option` of `{ state, substates }`",
            ],
            [
              "`Query.option(Kids)`",
              "Mounted `.each` or `.batch` family",
              "An `Option` of a record keyed by member key",
            ],
            ["`Query.option(Self.depth)`", "Recursive group depth", "`Option<number>`"],
          ],
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Foreign state.",
              detail:
                "Both strict and optional reads check chart membership. `Query.option(ForeignState)` can fail at `.select` with `ReadMustBelongToChart`. Evaluating that read with `Query.evaluateSnapshot` throws `ReferenceMustBelongToChart`.",
            },
            {
              lead: "Wrong state kind.",
              detail:
                "`Query.substate(Assigned)` on an atomic state and `Query.parallel(Working)` on a compound state fail typechecking. Optional evaluation still throws `HierarchyReadRequiresExpectedStateKind` even if the state is inactive.",
            },
            {
              lead: "Recursive depth.",
              detail:
                "`Query.option(Self.depth)` converts only `ContractDepthRequiresRecursiveGroup` to `Option.none()`. Root depth remains `Option.some(0)`. Other errors propagate.",
            },
          ],
        },
      ],
    },
    {
      id: "entry-and-interrupted-families",
      heading: "Entry actions and Interrupted snapshots",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An entry action can run before another region enters, and an `Interrupted` snapshot can retain a state after its child family has stopped.",
        },
        {
          _tag: "Subheading",
          text: "Parallel entry order",
        },
        {
          _tag: "Paragraph",
          text: "In a settled snapshot, a `State.Parallel` guarantees every region is active. During entry, Motive installs regions in the tuple order declared in `States.make(() => [Left, Right])`. When `Left` runs its `entry()` at birth, `Right` has yet to enter. A strict `(yield* Right).mark` passes the type check and throws `StrictReadRequiresActiveState`. Reversing the tuple works. With the original order, `Query.option(Right)` returns `Option.none()`.",
        },
        {
          _tag: "Paragraph",
          text: 'On re-entry, `Right` patches `{ mark: "departing" }` in `exit()`. When `Left` transitions with `on(Reset, Both)`, exit runs before entry. The optional read in `Left` now sees the departing value. The new `Right` will say `"fresh"` once it enters. In `entry()`, reserve strict reads for the state itself and already-entered ancestors.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "entry-parallel.ts",
          code: `import {
  Query, Rules, Selection, Simulator, State, Statechart, States,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const Reset = Schema.TaggedStruct("Reset", {})
const fresh = Schema.String.pipe(
  Schema.withConstructorDefault(Effect.succeed("fresh")),
)
const rules = Rules.of<typeof Both>()

class Both extends State.Parallel<Both>()("Both") {
  static states = States.make(() => [Left, Right])
}

class Left extends State.Atomic<Left>()("Left", { mark: fresh }) {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(
      Left,
      Query.map(Query.option(Right), (right) => ({
        mark: Option.isSome(right) ? right.value.mark : "none",
      })),
    ),
    on(Reset, Both),
  ])
}

class Right extends State.Atomic<Right>()("Right", { mark: fresh }) {
  static rules = rules(this, ({ exit }) => [
    exit().update(Right, () => ({ mark: "departing" })),
  ])
}

const chart = Statechart.make(Both, { accepts: [Reset] })
const pair = chart.select(
  Query.gen(function* () {
    return [(yield* Left).mark, (yield* Right).mark] as const
  }),
)

const s0 = Effect.runSync(Simulator.make(chart))
// At birth: Right was not installed yet during Left's entry -> ["none", "fresh"]
export const atBirth = Selection.option(pair, s0.snapshot)

const s1 = Result.getOrThrow(s0.send(Reset.make({})))
// Left saw the exit patch on reset -> ["departing", "fresh"]
export const afterReset = Selection.option(pair, s1.snapshot)`,
          caption: 'The pair is `["none", "fresh"]` at birth and `["departing", "fresh"]` after Reset.',
        },
        {
          _tag: "Subheading",
          text: "Family reads after interruption",
        },
        {
          _tag: "Paragraph",
          text: "Interrupting a running instance can leave the root state’s data in the `Interrupted` snapshot after its child family has been torn down. The root selection still passes its anchor check. Running `chart.select(Query.each(Kids))` against that snapshot throws `StrictEachReadRequiresMountedSite`.",
        },
        {
          _tag: "Paragraph",
          text: "Use `Query.option(Kids)`, `Query.optionEach(Kids)` or `Query.option(Query.each(Kids))` when a selection can outlive the mount. At the root, a mounted family with members gives `Some(Some({ alpha: { ref, exit } }))`. A mounted empty family gives `Some(Some({}))`. After teardown you get `Some(None)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "interrupted-family.ts",
          code: `import {
  Query, Rules, Selection, Simulator, State, Statechart,
} from "@radiantops/motive"
import { Effect, Result } from "effect"

class Kid extends State.Atomic<Kid>()("Kid") {}
const Kids = Statechart.make(Kid).each("Kids")
const Empty = Statechart.make(Kid).each("Empty")

const rules = Rules.of<typeof Home>()
class Home extends State.Atomic<Home>()("Home") {
  static rules = rules(this, ({ spawn }) => [
    spawn(Kids, () => ["alpha"]),
    spawn(Empty, () => []),
  ])
}

const HomeChart = Statechart.make(Home)
const strictKids = HomeChart.select(Query.each(Kids))
const optionalFamilies = HomeChart.select(
  Query.all({
    kids: Query.option(Kids),
    empty: Query.optionEach(Empty),
  }),
)

const running = Effect.runSync(Simulator.make(HomeChart))
// Running: strictKids -> Some({ alpha: ... })
// optionalFamilies -> Some({ kids: Some({ alpha: ... }), empty: Some({}) })
export const whileRunning = {
  strict: Selection.option(strictKids, running.snapshot),
  optional: Selection.option(optionalFamilies, running.snapshot),
}

const interrupted = Result.getOrThrow(running.interrupt())
// Interrupted: Selection.option(strictKids, interrupted.snapshot)
//   throws StrictEachReadRequiresMountedSite ("Kids")!
// optionalFamilies -> Some({ kids: None, empty: None })
export const afterInterrupt = Selection.option(
  optionalFamilies,
  interrupted.snapshot,
)`,
          caption:
            "Root presence survives interrupt. Both optional reads distinguish an empty family from an absent one.",
        },
        {
          _tag: "Paragraph",
          text: "See [Queries](/docs/data-and-queries/queries) and [Composing Queries](/docs/data-and-queries/composing-queries) for combinators, [Dynamic Family Views](/docs/multiplicity/dynamic-family-views) for family projections, and [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for `client.observe` and `awaitPresent`. Open the live chart in the [Playground](/playground?example=ticket) or try the strict-read counterexample in [Optional reads](/playground?example=strict-read).",
        },
      ],
    },
  ],
})

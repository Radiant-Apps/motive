import { packingListLab, stationLab } from "../../demos/QueriesHubExplorable.js"
import { defineLesson, excerpt } from "../authoring.js"
import { sources } from "./sources.js"

const program = sources.queriesHub
function snippet(start: string, end: string, prefix = "") {
  return {
    _tag: "Code",
    filename: "queries-hub.ts",
    language: "ts",
    code: prefix + excerpt(program, start, end),
  } as const
}

export const queries = defineLesson({
  id: "data-and-queries/queries",
  title: "Queries",
  examplePrefix: "queries",
  pageLayout: "reference",
  deck: "Write a Query to describe what to read, anchor it with a perspective to get a Selection, and run it against snapshots or clients without losing the difference between an empty value and an inactive state.",
  summary: "The whole system is a three-step pipeline: Query -> Perspective -> Selection.",
  keywords: [
    "perspective",
    "strict read",
    "selection",
    "presence",
    "PackingList",
    "Collecting",
    "Some(None)",
    "PackingStation",
  ],
  symbols: [
    "Query.gen",
    "Query.map",
    "Query.zipWith",
    "Query.zip",
    "Query.option",
    "Query.substate",
    "Query.substates",
    "Query.compound",
    "Query.parallel",
    "Guard.and",
    "Guard.active",
    "chart.at",
    "chart.when",
    "Selection.option",
    "client.read",
    "client.observe",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "query-perspective-selection",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The whole system is a three-step pipeline: **Query -> Perspective -> Selection**.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "A **`Query`** is a pure, synchronous recipe for deriving a value from state data. It does not touch a snapshot or run any I/O; it just records which states must be active (`yield* Collecting`) and which ones are optional (`yield* Query.option(Collecting)`).",
            },
            {
              detail:
                "A **perspective** (`chart.at(...)` or `chart.when(...)`) names the part of the state machine you are looking from. TypeScript walks the state tree from that anchor to compute which states are guaranteed to be active, checks the `Query` against that proof, and hands you a **`Selection`**.",
            },
            {
              detail:
                "A **runner** (`Selection.option(sel, snapshot)`, `client.read(sel)`, or `client.observe(sel)`) evaluates the `Selection` against real state. If the anchor is inactive, it skips the query and returns `Option.none()`. If the anchor is active, it runs the query and wraps the answer in `Option.some(...)`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "That split is why you never confuse an inactive branch with an empty active value:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Collecting` is active with `items: []` -> `Selection.option(count, snapshot)` returns **`Some(0)`**.",
            },
            {
              detail:
                "`Collecting` is active with `items: []` and your query reads the first item as an `Option` -> you get **`Some(None)`**.",
            },
            { detail: "`Collecting` has exited (`Ready` is active) -> both return **`None`**." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Think of a `Query` as reusable logic (it also works inside guards, transition producers, and `.update(...)` actions), a perspective as the compile-time proof, and a `Selection` as the safe reader you hand to a UI component or an `Effect` program.",
        },
      ],
    },
    {
      id: "a-perspective-proves-presence",
      heading: "How a Query becomes a Selection",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with a small state machine where `PackingList` holds `orderId` for the whole order, `Collecting` holds `items` only while picking is open, and `Ready` replaces `Collecting` once packing finishes.",
        },
        // Teach the state tree before the deferred queries that refer to it.
        snippet(
          "class PackingList",
          "export const count =",
          excerpt(program, "import", "const collecting =") + "\n\n",
        ),
        {
          _tag: "Paragraph",
          text: "Now write the `Query` values once. You can write a multi-state read with `Query.gen`, or transform and combine existing queries with combinators like `Query.map` and `Query.zipWith`:",
        },
        snippet("const collecting =", "class PackingList"),
        {
          _tag: "Paragraph",
          text: "Neither `itemCount` nor `summary` is bound to a snapshot yet. To read them from outside the state machine, anchor them at a perspective:",
        },
        snippet("export const count =", "const hasItems ="),
        {
          _tag: "Paragraph",
          text: "Because `Collecting` is a child of `PackingList`, anchoring at `Collecting` proves both `Collecting` and `PackingList` are active. That lets `summary` read both states strictly with no null checks.",
        },
        {
          _tag: "Paragraph",
          text: 'If you need a condition stronger than "this state is active", use `chart.when(...)` with a structural guard instead of `chart.at(...)`:',
        },
        snippet("const hasItems =", "// StrictReadMust"),
        {
          _tag: "Paragraph",
          text: "`Guard.and` passes proofs left to right, so `Guard.active(Collecting)` proves `Collecting` active for both `hasItems` and `summary`. Unlike `chart.at(...)`, `chart.when(...)` always takes an explicit query in `.select(query)` and requires a structural guard that proves at least one active state.",
        },
        { _tag: "Paragraph", text: "Once you have a `Selection`, you run it the same way everywhere:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**With a snapshot in hand** (in a simulator, test, or migration): call `Selection.option(count, snapshot)`. If you already narrowed the snapshot with `const p = PackingListChart.at(Collecting); if (p.isPresent(snapshot))`, you can call `count(snapshot)` directly and get `number` without the `Option` wrapper.",
            },
            {
              detail:
                "**With a live client (one-shot):** `client.read(count)` returns `Effect<Option<number>, SnapshotError>`.",
            },
            {
              detail:
                "**With a live client (reactive stream):** `client.observe(count)` returns a `Stream` of `Option<number>` starting from the current snapshot and updating on each commit.",
            },
          ],
        },
        packingListLab,
        { _tag: "Subheading", text: "Reading state shapes without writing a custom Query" },
        {
          _tag: "Paragraph",
          text: "You do not always need `Query.gen`. Calling `.select()` with no argument on `chart.at(S)` (or on `chart` itself, which is shorthand for `chart.at(Root)`) reads the state's natural shape automatically:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Atomic, Done, or Error state:** `PackingListChart.at(Ready).select()` returns `Ready` directly.",
            },
            {
              detail:
                "**Compound state:** `PackingListChart.at(PackingList).select()` returns `{ state: PackingList, substate: Collecting | Ready }`, the same shape as `Query.compound(PackingList)`.",
            },
            {
              detail:
                "**Parallel state:** `StationChart.at(PackingStation).select()` returns `{ state: PackingStation, substates: { Picking, Labeling } }`, the same shape as `Query.parallel(PackingStation)`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "When you only want the child or regions without the parent fields, use `Query.substate(PackingList)` (returns `Collecting | Ready`) or `Query.substates(PackingStation)` (returns `{ Picking, Labeling }`). Every one of those four hierarchy reads (`substate`, `compound`, `substates`, `parallel`) is a single-subject reference, so you can also wrap it in `Query.option(...)` when the parent might be inactive.",
        },
        stationLab,
      ],
    },
    {
      id: "test-the-read",
      heading: "Why Ready and the root cannot run a Collecting query",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript checks every strict read at `.select(...)` against the states your anchor guarantees:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            { detail: "Start at the anchor state and walk up through all its ancestors." },
            {
              detail:
                "Walk down through every mandatory child (all regions of a `Parallel` state, or the lone child of a single-child `Compound` state).",
            },
            { detail: "Stop whenever there is a choice." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "On `PackingList`, `PackingList` is a compound choice between `Collecting` and `Ready`. Anchoring at `PackingList` proves only `PackingList`, not `Collecting`. Anchoring at `Ready` proves `Ready` and `PackingList`, and `Ready` is mutually exclusive with `Collecting`. Neither anchor can justify `yield* Collecting`, so TypeScript rejects both at `.select(...)`:",
        },
        snippet("// StrictReadMust", "export const orderStatus ="),
        {
          _tag: "Paragraph",
          text: "When you hit `StrictReadMustBeProvablyActive`, you always have one of two clean fixes depending on what the caller actually wants:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**If the consumer should disappear when `Collecting` exits:** move the anchor down to `PackingListChart.at(Collecting).select(summary)`. `Selection.option` handles absence by returning `None`.",
            },
            {
              detail:
                "**If the consumer stays alive across `Collecting` and `Ready`:** keep the anchor at `PackingList` and wrap the branch read in `Query.option(Collecting)`:",
            },
          ],
        },
        snippet("export const orderStatus =", "export const firstItem ="),
        {
          _tag: "Paragraph",
          text: "Now `orderStatus` compiles at the root and cleanly distinguishes all three cases:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail: '`Collecting` with 2 items -> `Some({ orderId: "order-123", activeItems: Some(2) })`',
            },
            {
              detail: '`Collecting` with 0 items -> `Some({ orderId: "order-123", activeItems: Some(0) })`',
            },
            { detail: '`Ready` -> `Some({ orderId: "order-123", activeItems: None })`' },
          ],
        },
        {
          _tag: "Paragraph",
          text: "One important rule on `Query.option(...)`: wrap the individual state or hierarchy read (`Query.option(Collecting)` or `Query.option(Query.substate(PackingList))`), not a composed `Query.gen` or `Query.map`. A composed query can read several states and run arbitrary code, so it has no single subject to be absent.",
        },
      ],
    },
    {
      id: "when-to-use-each-piece",
      heading: "Which piece should I reach for?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use this map when you know the question you want to answer and want the right tool (and the deeper guide for it):",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**You want to read several states cleanly in one block** -> use **`Query.gen`** (`yield* State`, `yield* subquery`, or `yield* Query.event(E)` inside rules). Read [Query.gen](/docs/data-and-queries/query-gen) for how it compares to `Effect.gen` and how `Query.Of<A, S, O, C, E>` accumulates requirements.",
            },
            {
              detail:
                "**Your query needs caller or event arguments** (a carrier name, weight limit, filter threshold) -> use **`Query.fn`** so call-site parameters stay out of state fields. Read [Query.fn](/docs/data-and-queries/query-fn) for how selections, guards, and updates pass arguments into a helper.",
            },
            {
              detail:
                "**A state might be inactive, or you need to separate `None` from `Some(None)`** -> wrap the subject in **`Query.option(...)`** (or `Query.optionEach(family)` for dynamic families). Read [Typestate Queries](/docs/data-and-queries/query-option) for the full activation proof rules, why `Query.option` rejects composed queries, parallel `entry()` order, and `Interrupted` snapshots.",
            },
            {
              detail:
                "**You are transforming or assembling small existing queries** -> use **`Query.of`**, **`Query.map`**, **`Query.flatMap`**, **`Query.zip`**, **`Query.zipWith`**, and **`Query.all`**. Read [Composing Queries](/docs/data-and-queries/composing-queries) for requirement unions across branches, empty tuples/records, and when to switch to `Query.gen`.",
            },
            {
              detail:
                "**You want to run selections on a live client or render them in UI** -> use **`chart.at(...)`**, **`chart.when(...)`**, **`client.read`**, **`client.observe`**, and **`client.awaitPresent`**. Read [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for reactive subscriptions, terminal snapshots (`EndedBeforePresence`), and rendering `absent` vs `failure` in UI.",
            },
            {
              detail:
                "**You are still deciding which state should own a field** -> read [Data & Facets](/docs/data-and-queries/data-and-facets) before writing queries over it.",
            },
          ],
        },
      ],
    },
  ],
})

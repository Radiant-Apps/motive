import { packingListLab, stationLab } from "../../demos/QueriesHubExplorable.js"
import { defineLesson, excerpt } from "../authoring.js"
import { sources } from "./sources.js"

function snippet(start: string, end?: string) {
  return {
    _tag: "Code",
    filename: "packing-queries.ts",
    language: "ts",
    code: excerpt(sources["packing-queries"], start, end),
  } as const
}

export const queries = defineLesson({
  id: "data-and-queries/queries",
  title: "Queries",
  examplePrefix: "queries",
  pageLayout: "reference",
  deck: "Write a Query to describe what to read, anchor it with a perspective to get a Selection, and run it against snapshots or clients without losing the difference between an empty value and an inactive state.",
  summary:
    "Reading state in Motive follows one pipeline: State facet → Query → Perspective → Selection → Option.",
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
          text: "Reading state in Motive follows one pipeline: **State facet → Query → Perspective → Selection → Option**. A `Query` describes what to derive from active state facets, a perspective (`chart.at(...)` or `chart.when(...)`) proves at compile time which states are active, and a runner (`Selection.option`, `client.read`, or `client.observe`) skips the query and returns `None` whenever the anchor is inactive.",
        },
        {
          _tag: "Code",
          filename: "packing-overview.ts",
          language: "ts",
          expand: true,
          code: `import { Query, Selection, type SnapshotOf } from "@radiantops/motive"
import { Collecting, PackingListChart } from "./packing-list.js"

const itemCount = Query.gen(function* () {
  return (yield* Collecting).items.length
})
const p = PackingListChart.at(Collecting)
const count = p.select(itemCount)

// Collecting active with 2 items -> Some(2)
// Collecting active with []      -> Some(0)
// Ready active (Collecting gone) -> None
export function readCount(snapshot: SnapshotOf<typeof PackingListChart>) {
  return Selection.option(count, snapshot)
}`,
        },
        {
          _tag: "Paragraph",
          text: "Because `Selection.option` wraps presence in an outer `Option`, an active state with an empty value (`Some(0)` or `Some(None)`) never collides with an inactive branch (`None`). If you already know which helper you need, jump to [the guide map below](#when-to-use-each-piece).",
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
        {
          _tag: "Code",
          filename: "packing-list.ts",
          language: "ts",
          code: sources["packing-list"],
        },
        {
          _tag: "Paragraph",
          text: "Now write the `Query` values once. You can write a multi-state read with `Query.gen`, or transform an existing query with `Query.map`:",
        },
        snippet("import", "export const count ="),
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
        snippet("const hasItems =", "export const orderStatus ="),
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
                "**With a snapshot in hand:** call `Selection.option(count, snapshot)` in a simulator, test, or migration. If you already narrowed the snapshot with `const p = PackingListChart.at(Collecting); if (p.isPresent(snapshot))`, you can call `count(snapshot)` directly and get `number` without the `Option` wrapper.",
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
          text: "You do not always need `Query.gen`. Calling `.select()` with no argument on `chart.at(S)` (or on `chart` itself, which is shorthand for `chart.at(Root)`) builds a `Selection` that reads the state's natural shape automatically:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Atomic, Done, or Error state:** `PackingListChart.at(Ready).select()` produces a `Selection` that reads `Ready` directly.",
            },
            {
              detail:
                "**Compound state:** `PackingListChart.at(PackingList).select()` produces a `Selection` that reads `{ state: PackingList, substate: Collecting | Ready }`, the same shape as `Query.compound(PackingList)`.",
            },
            {
              detail:
                "**Parallel state:** `StationChart.at(PackingStation).select()` produces a `Selection` that reads `{ state: PackingStation, substates: {\u00a0Picking,\u00a0Labeling\u00a0}\u00a0}`, the same shape as `Query.parallel(PackingStation)`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "When you only want the child or regions without the parent fields, use `Query.substate(PackingList)` (which reads `Collecting | Ready`) or `Query.substates(PackingStation)` (which reads `{\u00a0Picking,\u00a0Labeling\u00a0}`). Every one of those four hierarchy reads (`substate`, `compound`, `substates`, `parallel`) is a single-subject reference, so you can also wrap it in `Query.option(...)` when the parent might be inactive.",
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
          text: "In this machine, `PackingList` is a compound choice between `Collecting` and `Ready`. Anchoring at `PackingList` proves only `PackingList`, not `Collecting`. Anchoring at `Ready` proves `Ready` and `PackingList`, and `Ready` is mutually exclusive with `Collecting`. Neither anchor can justify `yield* Collecting`, so TypeScript rejects both `PackingListChart.at(PackingList).select(summary)` and `PackingListChart.at(Ready).select(summary)` with `StrictReadMustBeProvablyActive` (try both in the anchor switcher above).",
        },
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
        snippet("export const orderStatus ="),
        {
          _tag: "Paragraph",
          text: "`orderStatus` compiles at the root and returns `activeItems: Some(2)`, `Some(0)`, or `None` as `Collecting` empties and exits.",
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
          _tag: "Table",
          headers: ["Guide", "Primary API", "When to reach for it"],
          rows: [
            [
              "[Query.gen](/docs/data-and-queries/query-gen)",
              "`Query.gen`, `Query.event`",
              "Read several states cleanly in one generator block.",
            ],
            [
              "[Query.fn](/docs/data-and-queries/query-fn)",
              "`Query.fn`",
              "Pass call-site or event arguments without storing them in state.",
            ],
            [
              "[Typestate Queries](/docs/data-and-queries/query-option)",
              "`Query.option`, `Query.optionEach`",
              "Handle states that may be inactive and separate `None` from `Some(None)`.",
            ],
            [
              "[Composing Queries](/docs/data-and-queries/composing-queries)",
              "`Query.map`, `flatMap`, `zip`, `all`",
              "Transform or combine small existing queries without boilerplate.",
            ],
            [
              "[Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives)",
              "`chart.at`, `chart.when`, `client.observe`",
              "Run reactive selections on live clients and render them in UI.",
            ],
            [
              "[Data & Facets](/docs/data-and-queries/data-and-facets)",
              "`State.Atomic`, `State.Compound`",
              "Decide which state should own a field before querying it.",
            ],
          ],
        },
      ],
    },
  ],
})

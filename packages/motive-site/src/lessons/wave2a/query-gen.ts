import { Selection } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson, demonstration, excerpt } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { FinishPacking, PackingListChart, callback, generator, start } from "./charts/warehouse.js"
import { sources } from "./sources.js"

// All three warehouse lessons use this same chart. Each example includes
// the chart and only the declarations needed for its own projections.
const chart = excerpt(sources.warehouse, "import", "const packingList =")
export function warehouseExample(
  from: string,
  until: string | undefined,
  selections: Readonly<Record<string, Selection.Of<typeof PackingListChart, unknown>>>,
) {
  const source = excerpt(sources.warehouse, from, until)
  const createRuntime = experiment(
    () => Effect.runSync(start),
    (run) =>
      evidence(
        run,
        [action("FinishPacking")],
        Object.keys(selections).map((name) => {
          const result = Selection.option(selections[name]!, run.snapshot)
          if (Option.isNone(result)) return readout(name, "None")
          const value = typeof result.value === "string" ? result.value : JSON.stringify(result.value)
          return readout(name, "Some(" + value + ")", "active")
        }),
      ),
    (run) => Result.getOrThrow(run.send(FinishPacking.make({}))),
  )
  return { ...demonstration(PackingListChart, createRuntime), source, program: chart + "\n\n" + source }
}

const callbacks = "const packingList ="
const comparison = warehouseExample(callbacks, "export const compactStatus", {
  "Query.zipWith": callback,
  "Query.gen": generator,
})
export const queryGen = defineLesson({
  id: "data-and-queries/query-gen",
  title: "Query.gen",
  examplePrefix: "query-gen",
  deck: "Write multi-state queries linearly with Query.gen instead of nesting Query.zipWith callbacks.",
  summary:
    "Compare a nested Query.zipWith projection against an equivalent Query.gen generator on the same snapshot.",
  keywords: ["generator", "yield", "callback", "synchronous", "warehouse", "strict read"],
  symbols: ["Query.gen", "Query.zipWith", "Selection.option"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      ...warehouseExample(callbacks, "export const packingSummary", { "Query.zipWith": callback }),
      focus: ["Query.zipWith(packing, collecting", "const callbackSummary"],
      title: "Nested Query.zipWith callbacks",
      body: "`Packing` sits between `PackingList` and `Collecting`. The inner `zipWith` pairs the warehouse with the item count, and the outer `zipWith` adds `orderId`.",
    },
    {
      ...comparison,
      source: excerpt(comparison.source, "export const packingSummary"),
      focus: ["yield* PackingList", "warehouse } = yield* Packing", "yield* Collecting"],
      title: "Read root to leaf with Query.gen",
      body: "Yield each state class in sequence and read its fields directly. Both selections produce the exact same result before and after `FinishPacking`.",
    },
  ],
  proseSections: [
    {
      id: "read-in-order",
      heading: "What Query.gen can yield",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Yield a state class, a Query helper, or another Query. Unlike `Effect.gen`, `Query.gen` runs synchronously against a single snapshot or step: it cannot call async services, retry, or fail through an Effect error channel.",
        },
        {
          _tag: "Paragraph",
          text: "Yielding another Query carries all of its strict, optional, and event requirements into the enclosing generator automatically.",
        },
      ],
    },
    {
      id: "requirements-survive-the-refactor",
      heading: "Compile-time checks when a field moves",
      blocks: [
        {
          _tag: "Paragraph",
          text: "At `Collecting`, both ancestors are active. If you move `warehouse` onto the sibling `Ready`, TypeScript flags the read in `at(Collecting)` immediately.",
        },
        {
          _tag: "Code",
          filename: "gen-sibling.ts",
          language: "ts",
          code: sources.sibling,
          caption: "The warehouse read is valid at Ready. Uncomment the last line to try it at Collecting.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Finish packing with both selections visible.",
      expected: "Both `Query.zipWith` and `Query.gen` return `None` once `Packing.Ready` becomes active.",
      check: (s) =>
        s.activePaths.includes("Packing.Ready") &&
        valueOf(s, "Query.zipWith") === "None" &&
        valueOf(s, "Query.gen") === "None",
    },
  ],
})

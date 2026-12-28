import { defineLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { label, original, record, tuple } from "./charts/warehouse.js"
import { warehouseExample } from "./query-gen.js"

const comparison = warehouseExample("export const packingView", undefined, {
  "One generator": original,
  "Formatted record": record,
  Tuple: tuple,
  "Item label": label,
})

export const composingQueries = defineLesson({
  id: "data-and-queries/composing-queries",
  title: "Composing Queries",
  examplePrefix: "composing-queries",
  deck: "Compose small queries with Query.all, Query.map, and Query.flatMap into records, tuples, and formatted strings.",
  summary:
    "Build a desk display and a compact scanner tuple from reusable queries, and see how state requirements propagate.",
  keywords: ["composition", "record", "tuple", "requirement", "itemCount", "projection"],
  symbols: ["Query.of", "Query.map", "Query.zip", "Query.zipWith", "Query.all", "Query.flatMap"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      ...warehouseExample("export const packingView", "const phase =", { "One generator": original }),
      focus: ["const packingView", "items.length"],
      title: "Start with one generator",
      body: "`packingView` formats the order ID, warehouse, and count in one generator. To reuse the count on a scanner, split those fields into separate queries first.",
    },
    {
      ...comparison,
      focus: ["Query.all({ phase", "Query.all([orderId", "Query.flatMap("],
      title: "Combine queries into records and tuples",
      body: "`Query.all` preserves named keys for records and positional types for tuples. The formatted record matches the original string, while the scanner gets just `[orderId, itemCount]`.",
      note: "Send `FinishPacking`. Because every view here reads `itemCount` from `Collecting`, all four return `None`.",
    },
  ],
  proseSections: [
    {
      id: "choose-the-shape",
      heading: "Query combinators at a glance",
      blocks: [
        {
          _tag: "Table",
          headers: ["Operation", "Result"],
          rows: [
            ["`Query.of`", "A constant value (such as a phase label) with no state requirements."],
            ["`Query.map`", "Transforms one query result, such as formatting `itemCount` as “2 items”."],
            [
              "`Query.zip` and `Query.zipWith`",
              "Combines two queries into a pair or a single derived value.",
            ],
            ["`Query.all`", "Combines multiple queries into a named record or positional tuple."],
            [
              "`Query.flatMap`",
              "Selects a follow-up query based on the first result (skipping the warehouse read when empty).",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Use `Query.gen` for linear multi-step logic, and extract smaller queries whenever multiple callers need the same derived value. `map`, `flatMap`, `zip`, and `zipWith` all support `pipe`.",
        },
      ],
    },
    {
      id: "requirements-accumulate",
      heading: "How state requirements propagate",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `itemCount` reads `Collecting`, every record, tuple, and `flatMap` branch that uses it inherits that requirement. Optional and event requirements propagate the same way.",
        },
        {
          _tag: "Code",
          filename: "composition-invalid.ts",
          language: "ts",
          code:
            comparison.program +
            `

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const illegal = PackingListChart.at(Packing).select(formatted)`,
          caption:
            "Uncomment the last line: `Packing` could be in `Ready`, so TypeScript rejects anchoring `formatted` there.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Send FinishPacking and check all four composed selections.",
      expected: "All four selections return `None` because every one depends on `Collecting`.",
      check: (s) =>
        ["One generator", "Formatted record", "Tuple", "Item label"].every(
          (name) => valueOf(s, name) === "None",
        ),
    },
  ],
})

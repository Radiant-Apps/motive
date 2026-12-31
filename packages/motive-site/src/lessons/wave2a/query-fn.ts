import { defineLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { compact, detailed, short, long, location } from "./charts/warehouse.js"
import { warehouseExample } from "./query-gen.js"

const reusable = warehouseExample("type StatusFormat", "export const packingView", {
  'packingStatus("compact")': short,
  'packingStatus("detailed")': long,
  warehouseLabel: location,
})

export const queryFn = defineLesson({
  id: "data-and-queries/query-fn",
  title: "Query.fn",
  examplePrefix: "query-fn",
  deck: "Parameterize reusable queries with Query.fn while keeping compile-time state checks intact.",
  summary:
    "Share one packingStatus(format) helper for compact and detailed labels, plus a separate warehouseLabel query anchored on Packing.",
  keywords: ["function", "format", "parameter", "warehouse", "requirements", "Collecting"],
  symbols: ["Query.gen", "Query.fn", "chart.at"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      ...warehouseExample("export const compactStatus", "type StatusFormat", {
        compactStatus: compact,
        detailedStatus: detailed,
      }),
      focus: ["const compactStatus", "const detailedStatus"],
      title: "Two similar generators",
      body: "Both `compactStatus` and `detailedStatus` read the same three states and differ only in formatting. Send `FinishPacking` and watch both return `None`.",
    },
    {
      ...reusable,
      focus: ["const packingStatus", "const warehouseLabel", "at(Packing).select"],
      title: "Pass the format at the call site",
      body: 'Wrap the generator in `Query.fn` and call `packingStatus` with `"compact"` or `"detailed"`. Send `FinishPacking`: both formatted queries return `None`, while `warehouseLabel` (anchored at `Packing`) stays present.',
    },
  ],
  proseSections: [
    {
      id: "arguments-and-reads",
      heading: "How Query.fn arguments work",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Pass arguments like `StatusFormat` when building the Query; they stay out of chart state. Decode untrusted values before calling `Query.fn`, then select, compose, or yield the returned Query like any other.",
        },
        {
          _tag: "Paragraph",
          text: "`Query.fn` describes synchronous reads only (use Effect for async services or retries). TypeScript still infers every strict, optional, and event requirement from the generator body.",
        },
      ],
    },
    {
      id: "keep-the-warehouse",
      heading: "Keep warehouseLabel active after Collecting exits",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Any format returned by `packingStatus` reads `Collecting`, so it can only be anchored at `Collecting`. Because `warehouseLabel` reads only `Packing`, it can be anchored at `Packing` and stays available after `Ready` replaces `Collecting`.",
        },
        {
          _tag: "Code",
          filename: "fn-placement.ts",
          language: "ts",
          code:
            reusable.program +
            `

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const illegal = PackingListChart.at(Packing).select(packingStatus("compact"))`,
          caption:
            'Anchoring `packingStatus("compact")` at `Packing` fails to typecheck because `Collecting` is not guaranteed active there.',
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Finish the order while keeping the warehouse sign visible.",
      expected: "Both formats become None. The warehouse sign still reads Some(Warehouse West).",
      check: (s) =>
        valueOf(s, 'packingStatus("compact")') === "None" &&
        valueOf(s, 'packingStatus("detailed")') === "None" &&
        valueOf(s, "warehouseLabel") === "Some(Warehouse West)",
    },
  ],
})

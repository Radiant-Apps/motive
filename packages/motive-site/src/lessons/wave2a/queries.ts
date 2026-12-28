import { Selection } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson, excerpt } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { FinishPacking, PackingListChart, count, label, ready, root, start } from "./charts/packingList.js"
import { sources } from "./sources.js"

function show<A>(option: Option.Option<A>, format: (a: A) => string) {
  return Option.isSome(option) ? "Some(" + format(option.value) + ")" : "None"
}

function selections(compare: boolean) {
  return experiment(
    () => Effect.runSync(start),
    (run) => {
      const { snapshot } = run
      const items = Selection.option(count, snapshot)
      return evidence(
        run,
        [action("FinishPacking")],
        [
          readout("Item count", show(items, String), Option.isSome(items) ? "active" : "neutral"),
          ...(compare
            ? [
                readout(
                  "PackingList",
                  show(
                    Selection.option(root, snapshot),
                    ({ state, substate }) => state.orderId + " · " + substate._tag,
                  ),
                ),
                readout("Collecting · summary", show(Selection.option(label, snapshot), String)),
                readout(
                  "Ready",
                  show(Selection.option(ready, snapshot), (state) => state._tag),
                ),
              ]
            : []),
        ],
      )
    },
    (run) => Result.getOrThrow(run.send(FinishPacking.make({}))),
  )
}

const program = sources.packingList
export const queries = defineLesson({
  id: "data-and-queries/queries",
  title: "Queries",
  examplePrefix: "queries",
  deck: "Derive values from active states with pure Queries and Selection.option instead of duplicating derived fields.",
  summary:
    "Compute an item count and an order summary from PackingList, and see them return None once Collecting exits.",
  keywords: ["perspective", "strict read", "selection", "presence", "PackingList", "Collecting"],
  symbols: ["Query.gen", "Query.map", "Query.zipWith", "chart.at", "Selection.option"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      chart: PackingListChart,
      createRuntime: selections(false),
      program: excerpt(program, "import", "export const packingList"),
      source: excerpt(program, "export const order", "export const packingList"),
      focus: ["Query.map(collecting", "at(Collecting).select(itemCount)"],
      title: "Derive a count with Query.map",
      body: "Yield `Collecting` inside `Query.gen`, then transform it with `Query.map` to count its items. `Selection.option` returns `Some(2)` while collecting and `None` once you finish packing.",
    },
    {
      chart: PackingListChart,
      createRuntime: selections(true),
      program,
      source: excerpt(program, "export const collecting"),
      focus: ["Query.zipWith(", "at(Collecting).select(summary)"],
      title: "Combine parent and child reads with Query.zipWith",
      body: "Because `Collecting` is a child of `PackingList`, anchoring at `Collecting` guarantees both are active. Combine them with `Query.zipWith`, then send `FinishPacking` and compare the root, summary, and `Ready` readouts.",
    },
  ],
  proseSections: [
    {
      id: "a-perspective-proves-presence",
      heading: "How selections run against a snapshot",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Query describes a pure, synchronous read. Anchoring it with `PackingListChart.at(Collecting)` tells TypeScript which states are guaranteed to be active. Pass Query values to combinators, or yield state classes directly inside `Query.gen`.",
        },
        {
          _tag: "Paragraph",
          text: "`Selection.option` checks whether the anchor state is active before running the projection. When inactive, it returns `None` immediately; when `Collecting` is active with zero items, it returns `Some(0)`.",
        },
        {
          _tag: "Paragraph",
          text: "Calling `.select()` with no argument on a compound state returns the parent and its active child. Use `Query.substate` for just the active child, or `Query.substates` for all immediate regions of a parallel state.",
        },
      ],
    },
    {
      id: "test-the-read",
      heading: "Why Ready cannot run a Collecting summary",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A parent can stay active after its child exits, and a sibling like `Ready` is mutually exclusive with `Collecting`. Neither anchor guarantees `Collecting` is present, so TypeScript rejects a strict read unless you anchor at `Collecting` or wrap the read in `Query.option(Collecting)`.",
        },
        {
          _tag: "Code",
          filename: "queries-invalid.ts",
          language: "ts",
          code:
            program +
            `

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const illegal = PackingListChart.at(Ready).select(summary)`,
          caption: "Uncomment the last line to see which strict read fails.",
        },
        {
          _tag: "Paragraph",
          text: "Try returning the first item instead of the count. What does an empty collection return? Add a customer name to the root and include it in the summary.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Transition out of Collecting so the item count returns None.",
      expected: "`FinishPacking` moves to `Ready` and `Item count` becomes `None`.",
      check: (s) => valueOf(s, "Item count") === "None",
    },
    {
      beatId: "beat-2",
      prompt: "Finish packing and locate the order ID in the remaining reads.",
      expected: "The root now shows Ready. The strict child summary is absent.",
      check: (s) =>
        valueOf(s, "PackingList") === "Some(order-123 · Ready)" &&
        valueOf(s, "Collecting · summary") === "None" &&
        valueOf(s, "Ready") === "Some(Ready)",
    },
  ],
})

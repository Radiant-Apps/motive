import { composingQueriesExplorable } from "../../demos/ComposingQueriesExplorable.js"
import { defineLesson } from "../authoring.js"

export const composingQueries = defineLesson({
  id: "data-and-queries/composing-queries",
  title: "Composing Queries",
  pageLayout: "reference",
  examplePrefix: "composing-queries",
  deck: "Combine several reads into one Query. Choose `flatMap`, then `Items: []`. Why does the label still require `Packing`?",
  summary:
    "Combine queries with map, flatMap, zip, zipWith and all. Try strict and optional reads at different anchors and compare the same reads in Query.gen.",
  keywords: [
    "composition",
    "combinators",
    "Query.all",
    "Query.map",
    "Query.flatMap",
    "Query.zip",
    "Query.zipWith",
    "Query.of",
    "Query.option",
    "record",
    "tuple",
    "empty tuple",
    "empty record",
    "requirement union",
    "StrictReadsOf",
    "OptionalReadsOf",
  ],
  symbols: [
    "Query.of",
    "Query.map",
    "Query.flatMap",
    "Query.zip",
    "Query.zipWith",
    "Query.all",
    "Query.option",
    "Query.substate",
    "Query.substates",
    "Query.compound",
    "Query.parallel",
    "Query.gen",
    "Query.fn",
    "Query.Of",
    "Query.ResultOf",
    "Query.StrictReadsOf",
    "Query.OptionalReadsOf",
    "Query.EventReadsOf",
    "Query.ContextOf",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive", "ReadMustBelongToChart", "InvalidQuerySubject"],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "packing-list",
      heading: "Which states must be active?",
      blocks: [
        {
          _tag: "Explorable",
          ...composingQueriesExplorable,
          outcome:
            'With no items, itemLabel returns "Empty" without reading warehouse. Its strict requirements still include Packing and Collecting. Only the Collecting anchor proves both active. At Packing, deskSummary reads Collecting optionally and returns "West (ready)" after FinishPacking. Ship exits Packing, so Selection.option returns None there. At PackingList, the empty tuple and record still return Some([]) and Some({}).',
        },
      ],
    },
    {
      id: "combinators",
      heading: "Combinators and signatures",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Query reads synchronously when you evaluate it. In `Query.Of<A, S, O, C, E>`, A is the result and C is the context. The remaining parameters track strict reads (S), optional reads (O) and event reads (E).",
        },
        {
          _tag: "Table",
          headers: ["Combinator", "Signature", "Result and requirements"],
          rows: [
            [
              "`Query.of`",
              "`of<A>(value: A): Of<A>`",
              "Returns a constant with no read requirements. Use it for a fixed field or a fallback value.",
            ],
            [
              "[Query.map](/docs/data-and-queries/queries)",
              "`map(q, f)` `q.pipe(Query.map(f))` `→ Of<B, S, O, C, E>`",
              "Transforms the result from A to B. All four other parameters stay the same.",
            ],
            [
              "[Query.zip](/docs/data-and-queries/queries)",
              "`zip(left, right)` `left.pipe(Query.zip(right))` `→ Combined<readonly [A, B], L | R>`",
              "Reads left then right from the same snapshot or step and returns a readonly pair.",
            ],
            [
              "[Query.zipWith](/docs/data-and-queries/queries)",
              "`zipWith(left, right, f)` `left.pipe(Query.zipWith(right, f))` `→ Combined<B, L | R>`",
              "Passes both results to `f` in order, without building a pair.",
            ],
            [
              "`Query.all`",
              "`all<const C>(items: C)` `→ Combined<{ readonly [K in keyof C]: ResultOf<C[K]> }, Queries<C>>`",
              "Keeps each tuple position or record key and combines the requirements of all entries.",
            ],
            [
              "`Query.flatMap`",
              "`flatMap(q, f)` `q.pipe(Query.flatMap(f))` `→ Of<B, S | T, O | U, C & D, E | F>`",
              "Runs the query chosen by `f` on the same reader. Unions the read requirements and intersects the contexts.",
            ],
            [
              "[Query.option](/docs/data-and-queries/query-option)",
              "`option(subject)` `→ Of<Option<A>, never, S>`",
              "Moves one state, family or hierarchy read from S to O. Recursive depth has its own overload.",
            ],
            [
              "[Query.substate](/docs/state-modeling/compound-states) [Query.compound](/docs/state-modeling/compound-states)",
              "`substate(C)` `→ Reference<ChildData<C>, Meta<C>>` `compound(C)` `→ Reference<{ state, substate }, Meta<C>>`",
              "Reads the active child of a compound state, alone or paired with its parent.",
            ],
            [
              "[Query.substates](/docs/state-modeling/parallel-states) [Query.parallel](/docs/state-modeling/parallel-states)",
              "`substates(P)` `→ Reference<Regions<P>, Meta<P>>` `parallel(P)` `→ Reference<{ state, substates }, Meta<P>>`",
              "Reads the immediate regions of a parallel state as a record, alone or paired with their parent.",
            ],
            [
              "[Query.gen](/docs/data-and-queries/query-gen) [Query.fn](/docs/data-and-queries/query-fn)",
              "`gen(() => Generator<Y, A>)` `fn((...args) => Generator<Y, A>)`",
              "Combines the requirements of every yielded read. The function form accepts arguments at the call site.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The signatures use Motive’s internal shorthand `Combined<A, Q>` for a result of type A. It takes the union of each channel (S, O, C and E) across the input queries. For a pair, Q is `L | R`. For a collection, `Queries<C>` covers every entry.",
        },
        {
          _tag: "Paragraph",
          text: "To inspect the five types in order, use `Query.ResultOf`, `Query.StrictReadsOf`, `Query.OptionalReadsOf`, `Query.ContextOf` and `Query.EventReadsOf`.",
        },
      ],
    },
    {
      id: "requirement-unions",
      heading: "How strict and optional requirements union",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `deskSummary`, `warehouse` requires `Packing` and the item count uses `Query.option(Collecting)`. Combining them with `Query.zipWith` keeps `Packing` strict and `Collecting` optional. After `FinishPacking`, the desk can still show the warehouse beside the word “ready”.",
        },
        {
          _tag: "Paragraph",
          text: "At `.select(query)`, both sets of states must belong to the chart (`ReadMustBelongToChart`). The anchor must also prove every strict state active (`StrictReadMustBeProvablyActive`). See [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for how an inactive anchor affects the result.",
        },
        {
          _tag: "Paragraph",
          text: 'In `itemLabel`, `Query.flatMap` reads `itemCount` first. An empty list takes the `Query.of("Empty")` branch and skips `warehouse`. TypeScript still requires `Packing | Collecting` because it counts reads from both branches. An early return in `Query.gen` skips the same read and keeps the same requirements.',
        },
        {
          _tag: "Subheading",
          text: "What can be optional?",
        },
        {
          _tag: "Paragraph",
          text: "Wrap the individual read before composing it. `Query.option` accepts a state, a family site, `Query.each(family)` or a hierarchy read. TypeScript rejects `Query.option(fields)` because the combined record has no single subject.",
        },
        {
          _tag: "Paragraph",
          text: "Recursive depth is a separate case. Both `Self.depth` and `Query.option(Self.depth)` have `S = O = never`. The optional form returns `Some(0)` at the recursive root and `None` outside its group. The depth overload accepts `Query.Of<number>`, so `Query.option(Query.of(1))` compiles. The call throws `InvalidQuerySubject` because the constant has no registered reference.",
        },
        {
          _tag: "Code",
          filename: "composition-requirements.ts",
          language: "ts",
          code: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  warehouse: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const SetItems = Schema.TaggedStruct("SetItems", { items: Schema.Array(Schema.String) })
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
export const ReopenPacking = Schema.TaggedStruct("ReopenPacking", { items: Schema.Array(Schema.String) })
export const Ship = Schema.TaggedStruct("Ship", {})
const rules = Rules.of<typeof PackingList>()

const phase = Query.of("packing")
const orderId = Query.gen(function* () {
  return (yield* PackingList).orderId
})
const warehouse = Query.gen(function* () {
  return (yield* Packing).warehouse
})
const itemCount = Query.gen(function* () {
  return (yield* Collecting).items.length
})

// Strict: PackingList | Packing | Collecting, Optional: never
export const fields = Query.all({ phase, orderId, warehouse, itemCount })
export const scannerTuple = Query.all([orderId, itemCount])
export const zippedPair = Query.zip(orderId, itemCount)
export const formatted = fields.pipe(
  Query.map(
    ({ phase, orderId, warehouse, itemCount }) =>
      \`\${orderId} · \${warehouse} · \${itemCount} items · \${phase}\`,
  ),
)

// Strict: Packing | Collecting, Optional: never (both branches union statically)
export const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty") : Query.map(warehouse, (name) => \`\${count} items in \${name}\`),
)

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Packing, Shipped])
}
export class Packing extends State.Compound<Packing>()("Packing", {
  warehouse: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(SetItems).update(Collecting, ({ event }) => ({ items: event.items })),
    on(FinishPacking, Ready),
  ])
}

// Strict: Packing, Optional: Collecting (valid at Packing even after Collecting exits)
export const deskSummary = Query.zipWith(warehouse, Query.option(Collecting), (name, collecting) =>
  Option.match(collecting, {
    onNone: () => \`\${name} (ready)\`,
    onSome: ({ items }) => \`\${name} (\${items.length} items)\`,
  }),
)

export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(ReopenPacking, Collecting, ({ event }) => ({ items: event.items })),
    on(Ship, Shipped),
  ])
}
export class Shipped extends State.Atomic<Shipped>()("Shipped") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: [SetItems, FinishPacking, ReopenPacking, Ship],
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Packing({ warehouse: input.warehouse }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const recordSelection = PackingListChart.at(Collecting).select(formatted)
export const tupleSelection = PackingListChart.at(Collecting).select(scannerTuple)
export const pairSelection = PackingListChart.at(Collecting).select(zippedPair)
export const labelSelection = PackingListChart.at(Collecting).select(itemLabel)
export const deskSelection = PackingListChart.at(Packing).select(deskSummary)

// Strict: never, Optional: never (valid at any active anchor, including root)
export const emptyTuple = Query.all([])
export const emptyRecord = Query.all({})
export const emptyTupleSelection = PackingListChart.at(PackingList).select(emptyTuple)
export const emptyRecordSelection = PackingListChart.at(PackingList).select(emptyRecord)

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const illegal = PackingListChart.at(Packing).select(itemLabel)`,
          caption:
            "`deskSummary` compiles at `Packing` because `Collecting` stays in the optional channel. Uncomment the last line. `itemLabel` puts `Collecting` in the strict channel, so TypeScript rejects anchoring it at `Packing`.",
        },
      ],
    },
    {
      id: "empty-collections",
      heading: "Empty tuples and empty records",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Query.all` preserves tuple positions and record keys without `as const`. For example, `scannerTuple` returns a `readonly [string, number]`. With no entries to read, S, O, C and E all reduce to `never`. The result type is `readonly []` for `Query.all([])` and `{}` for `Query.all({})`.",
        },
        {
          _tag: "Paragraph",
          text: "Each evaluation creates a fresh tuple or record. Try `Ship` after `FinishPacking`. At `PackingList`, the selections still give `Some([])` and `Some({})`. Move the anchor to `Packing` and both give `None` because that state has exited.",
        },
      ],
    },
    {
      id: "combinators-vs-gen",
      heading: "When Query.gen is clearer than piping combinators",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A generator preserves the strict, optional and event requirements of its reads. Its context can differ. A generator that yields `Query.all([])` has context `unknown`, while the empty tuple query itself has context `never`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Use combinators for small, reusable projections.",
              detail:
                "`Query.map` for a single transformation, `Query.zip` or `Query.zipWith` for combining two existing queries, `Query.all` for assembling a typed record or positional tuple from named leaf queries, and `Query.of` for static values or empty defaults.",
            },
            {
              lead: "Switch to Query.gen when three or more reads feed into one expression or control flow.",
              detail:
                "Nesting `Query.zipWith`, chaining `Query.flatMap` callbacks, or unpacking nested `Query.zip` tuples forces extra closures or positional destructuring. Inside [Query.gen](/docs/data-and-queries/query-gen), sequential `yield*` statements read top to bottom and keep local names flat.",
            },
            {
              lead: "Use Query.fn when the caller supplies formatting or lookup arguments.",
              detail:
                "[Query.fn](/docs/data-and-queries/query-fn) keeps call-site parameters out of chart state while preserving every strict, optional, and event requirement inferred from its body.",
            },
            {
              lead: "Mix both styles freely.",
              detail:
                "Every composed Query implements `Symbol.iterator`, so you can build reusable leaf queries with `Query.map` or `Query.all` and `yield*` them inside a larger `Query.gen` without losing any strict or optional checks. See [Data & Facets](/docs/data-and-queries/data-and-facets) for choosing where fields live before you compose reads over them.",
            },
          ],
        },
      ],
    },
  ],
})

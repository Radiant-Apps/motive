import { composingQueriesExplorable } from "../../demos/ComposingQueriesExplorable.js"
import { defineLesson } from "../authoring.js"

export const composingQueries = defineLesson({
  id: "data-and-queries/composing-queries",
  title: "Composing Queries",
  pageLayout: "reference",
  examplePrefix: "composing-queries",
  deck: "Combine reusable Query values with Query.all, Query.map, Query.flatMap, Query.zip, and Query.zipWith, track strict and optional requirement unions across every channel, and know when Query.gen reads cleaner.",
  summary:
    "Reference for 0.1.3 Query combinators: verified signatures, strict and optional requirement unions, empty tuples and records, and when to choose Query.gen over piped combinators.",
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
      id: "combinators",
      heading: "Combinators and signatures",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every `Query` is a lazy, synchronous read typed as `Query.Of<A, S = never, O = never, C = unknown, E = never>`. `A` is the output value, `S` is the union of strict state or family reads, `O` is the union of optional state or family reads, `C` is context, and `E` is the union of event reads. You can extract any channel in generic code with `Query.ResultOf`, `Query.StrictReadsOf`, `Query.OptionalReadsOf`, `Query.ContextOf`, and `Query.EventReadsOf`.",
        },
        {
          _tag: "Paragraph",
          text: "Building a composed query never reads a snapshot or runs a generator. `Query.map`, `Query.flatMap`, `Query.zip`, and `Query.zipWith` are dual functions (via Effect `Function.dual`), so you can call them data-first or chain them through `.pipe(...)`. Every combinator preserves the read channels of its inputs according to the table below.",
        },
        {
          _tag: "Table",
          headers: ["Combinator", "Signature", "Requirement channels & behavior"],
          rows: [
            [
              "[Query.of](/docs/reference/overview)",
              "`of<A>(value: A): Query.Of<A>`",
              "Returns a constant value with `S = never`, `O = never`, and `E = never`. Safe at any anchor; useful for static record fields in `Query.all` or fallback arms in `Query.flatMap`.",
            ],
            [
              "[Query.map](/docs/data-and-queries/queries)",
              "`map(q, f)` / `q.pipe(Query.map(f))` -> `Of<B, S, O, C, E>`",
              "Transforms A to B synchronously against the same snapshot or step. Leaves S, O, C, and E untouched.",
            ],
            [
              "[Query.zip](/docs/data-and-queries/queries)",
              "`zip(left, right)` / `left.pipe(Query.zip(right))` -> `Of<readonly [A, B], SL | SR, OL | OR, CL | CR, EL | ER>`",
              "Evaluates left then right against the same reader, returning a readonly pair and unioning strict, optional, and event reads.",
            ],
            [
              "[Query.zipWith](/docs/data-and-queries/queries)",
              "`zipWith(left, right, f)` / `left.pipe(Query.zipWith(right, f))` -> `Of<B, SL | SR, OL | OR, CL | CR, EL | ER>`",
              "Evaluates left then right and passes both straight to `f(left, right)`. Unions S, O, and E without allocating an intermediate tuple.",
            ],
            [
              "[Query.all](/docs/data-and-queries/composing-queries)",
              "`all<const C>(items: C)` -> `Of<{ readonly [K in keyof C]: ResultOf<C[K]> }, SUnion, OUnion, CUnion, EUnion>`",
              "Preserves positional tuple types for arrays and readonly keyed records for objects. Unions S, O, and E across every entry; empty `[]` and `{}` infer never for all read channels.",
            ],
            [
              "[Query.flatMap](/docs/data-and-queries/composing-queries)",
              "`flatMap(q, f)` / `q.pipe(Query.flatMap(f))` -> `Of<B, S | T, O | U, C & D, E | F>`",
              "Evaluates q, picks a follow-up query with `f(a)`, and runs it on the same reader. Intersects context (C & D) and unions S, O, and E across every branch f can return.",
            ],
            [
              "[Query.option](/docs/data-and-queries/query-option)",
              "`option(subject)` -> `Of<Option<A>, never, S>`",
              "Moves a single state, family, hierarchy helper (substate, substates, compound, parallel), or recursive depth read from S into O. Composed queries are rejected with `InvalidQuerySubject`.",
            ],
            [
              "[Query.substate](/docs/state-modeling/compound-states) / [Query.compound](/docs/state-modeling/compound-states)",
              "`substate(C): Reference<ChildData<C>, Meta<C>>`; `compound(C): Reference<{ state, substate }, Meta<C>>`",
              "Strict read of a compound state's active immediate child union, or parent paired with that child. Wrappable in `Query.option(...)` and composable with any combinator.",
            ],
            [
              "[Query.substates](/docs/state-modeling/parallel-states) / [Query.parallel](/docs/state-modeling/parallel-states)",
              "`substates(P): Reference<Regions<P>, Meta<P>>`; `parallel(P): Reference<{ state, substates }, Meta<P>>`",
              "Strict read of a parallel state's immediate region record, or parent paired with those regions. Wrappable in `Query.option(...)` and composable with any combinator.",
            ],
            [
              "[Query.gen](/docs/data-and-queries/query-gen) / [Query.fn](/docs/data-and-queries/query-fn)",
              "`gen(() => Generator<Y, A>)`; `fn((...args) => Generator<Y, A>)`",
              "Linear generator composition. Every Query implements `Symbol.iterator`, so yielding a composed query inside `Query.gen` or `Query.fn` merges its S, O, and E channels automatically.",
            ],
          ],
        },
      ],
    },
    {
      id: "requirement-unions",
      heading: "How strict and optional requirements union",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Strict reads (`S`) and optional reads (`O`) stay in separate channels all the way through composition. When you combine `warehouse` (`S: Packing`, `O: never`) with `Query.option(Collecting)` (`S: never`, `O: Collecting`) using `Query.zip`, `Query.zipWith`, `Query.all`, or `Query.flatMap`, the resulting query has `S: Packing` and `O: Collecting`. The optional read never weakens `Packing`, and the strict read never promotes `Collecting` to strict.",
        },
        {
          _tag: "Paragraph",
          text: "At selection time, `.select(query)` checks both channels independently. Every state in `S | O` must belong to the chart (`ReadMustBelongToChart` if a foreign state slips in), while only states in `S` must be provably active at the chosen anchor (otherwise TypeScript fails with `StrictReadMustBeProvablyActive`). Because `deskSummary` below keeps `Collecting` in `O` and only `Packing` in `S`, anchoring it at `Packing` compiles and keeps returning `Option.some(...)` after `FinishPacking` enters `Ready`.",
        },
        {
          _tag: "Paragraph",
          text: '`Query.flatMap` is the one combinator whose runtime execution and compile-time requirements can diverge. Suppose `itemLabel` reads `itemCount` (`S: Collecting`) and returns `Query.of("Empty")` when `count === 0`, or `Query.map(warehouse, ...)` (`S: Packing`) when items exist. When `Collecting.items` is empty, `warehouse` never runs at runtime. At compile time, TypeScript cannot know which branch a snapshot will take, so `Query.flatMap` unions the requirements of every branch `f` can return (`S: Packing | Collecting`). The same rule applies if one branch reads a state strictly while another reads it optionally: the strict branch puts that state into `S`, so the anchor must prove it active.',
        },
        {
          _tag: "Paragraph",
          text: "Only individual `Reference` reads can be passed to `Query.option`: a state class, a family site or `Query.each(family)`, a hierarchy read (`Query.substate`, `Query.substates`, `Query.compound`, `Query.parallel`), or recursive `Self.depth`. Passing a composed query like `Query.all(...)` or `Query.of(1)` to `Query.option` fails typechecking and throws `InvalidQuerySubject` at runtime because a multi-state query has no single absent subject. Wrap the uncertain leaf in `Query.option(...)` first, then compose it with `map`, `zip`, `zipWith`, `all`, or `flatMap`. See [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for outer vs. inner `Option` behavior at read time.",
        },
        {
          _tag: "Explorable",
          ...composingQueriesExplorable,
          outcome:
            'Toggling Collecting.items between ["label", "seal"] and [] reaches both branches of Query.flatMap ("2 items in West" vs. "Empty") while keeping Strict: Packing | Collecting. Sending FinishPacking moves to Ready, where strict Collecting queries return Option.none() while the mixed Query.zipWith(warehouse, Query.option(Collecting), ...) anchored at Packing stays Option.some("West (ready)"). Sending Ship exits Packing so deskSummary returns Option.none(), while empty Query.all([]) and Query.all({}) anchored at PackingList keep returning Option.some([]) and Option.some({}). Anchoring a strict Collecting query at Packing or PackingList is rejected at compile time with StrictReadMustBeProvablyActive.',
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
export const emptyTupleSelection = PackingListChart.at(PackingList).select(Query.all([]))
export const emptyRecordSelection = PackingListChart.at(PackingList).select(Query.all({}))

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const illegal = PackingListChart.at(Packing).select(itemLabel)`,
          caption:
            "`deskSummary` compiles at `Packing` because `Collecting` stays in the optional channel. Uncomment the last line: `itemLabel` puts `Collecting` in the strict channel, so TypeScript rejects anchoring it at `Packing`.",
        },
      ],
    },
    {
      id: "empty-collections",
      heading: "Empty tuples and empty records",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Query.all` declares its collection parameter as `<const C extends readonly Any[] | Readonly<Record<string, Any>>>`. The `const` modifier keeps tuple positions and literal record keys intact without writing `as const`. For example, `Query.all([orderId, itemCount])` returns `Query.Of<readonly [string, number], ...>`, and `Query.all({ phase, orderId, warehouse, itemCount })` returns a readonly record with those four exact keys.",
        },
        {
          _tag: "Paragraph",
          text: "Empty collections are valid and follow the same projection rules without special cases. In `Query.all([])`, `C[number]` is `never`, so every requirement channel (`StrictReadsOf`, `OptionalReadsOf`, and `EventReadsOf`) collapses to `never`, and the return type is `Query.Of<readonly [], never, never, never, never>`. In `Query.all({})`, `C[keyof C]` is `never`, giving `Query.Of<{}, never, never, never, never>`.",
        },
        {
          _tag: "Paragraph",
          text: "At runtime, `Query.all([])` produces a fresh `[]` and `Query.all({})` produces a fresh `{}` on each evaluation. Because neither carries any state or event requirements, both compile under any perspective in the chart (`PackingList`, `Packing`, `Collecting`, `Ready`, or `Shipped`), and `Selection.option` returns `Option.some([])` or `Option.some({})` whenever that anchor is active (and `Option.none()` only if the anchor itself is inactive).",
        },
      ],
    },
    {
      id: "combinators-vs-gen",
      heading: "When Query.gen is clearer than piping combinators",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Combinators and generators compile to the same `Query.Of` type with identical static checking, so pick whichever makes the data flow easiest to scan.",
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
                "Nesting `Query.zipWith` or chaining multiple `Query.flatMap` callbacks forces extra closures and positional destructuring. Inside [Query.gen](/docs/data-and-queries/query-gen), sequential `yield*` statements read top to bottom and keep local names flat.",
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

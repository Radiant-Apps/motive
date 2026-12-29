import { queryFnExplorable } from "../../demos/QueryFnExplorable.js"
import { defineLesson } from "../authoring.js"

export const queryFn = defineLesson({
  id: "data-and-queries/query-fn",
  title: "Query.fn",
  pageLayout: "reference",
  examplePrefix: "query-fn",
  deck: "Build callable, parameterized queries with Query.fn while keeping strict, optional, and event read proofs checked at every selection and rule.",
  summary:
    "When to use Query.fn instead of Query.gen, how arguments work in direct calls versus transition rules, how strict and optional reads propagate, and which compile-time errors fire on the wrong anchor.",
  keywords: [
    "Query.fn",
    "parameter",
    "arguments",
    "strict read",
    "Query.option",
    "guard",
    "producer",
    "anchor",
  ],
  symbols: [
    "Query.fn",
    "Query.gen",
    "Query.option",
    "Query.event",
    "Guard.and",
    "Guard.active",
    "Selection.option",
    "chart.at",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive", "ReadMustBelongToChart", "QueryEventMustMatchTrigger"],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "when-to-use-query-fn",
      heading: "When to reach for Query.fn instead of Query.gen",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `Query.gen` when a read needs nothing outside the snapshot or transition step itself. Reach for `Query.fn` when a query needs call-site arguments that do not belong in state (a weight limit, a target carrier name, a threshold, a filter, or a field from an incoming event) and you want one reusable helper that works across selections, guards, and transition producers.",
        },
        {
          _tag: "Paragraph",
          text: "Under the hood, `Query.fn(make)` is a five-line wrapper: it returns `(...args) => Query.gen(() => make(...args))`. Calling the returned function does not run the generator immediately. It returns a lazy `Query.Of` value whose reads are inferred from the generator body and checked statically wherever you anchor or invoke it. Because queries are pure and synchronous, decode untrusted inputs with Effect `Schema` before calling a `Query.fn`, and use Effect (not a query) for async services or modeled failures.",
        },
        {
          _tag: "Paragraph",
          text: "Consider a `Shipment` state machine where `Shipment` owns `orderId`, `Warehouse` owns `depot` and box `tareKg`, and `Packing` owns the running `itemsKg` and `itemCount`. A carrier name and weight limit belong to the caller or the `Seal` event, not to state. Both `fitsCarrierLimit` and `buildSealRecord` combine the active ancestors with those call-site parameters:",
        },
        {
          _tag: "Code",
          filename: "shipment-query-fn.ts",
          language: "ts",
          code: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

export const ShipmentInput = Schema.Struct({
  orderId: Schema.String,
  depot: Schema.String,
  tareKg: Schema.Finite,
  initialItemsKg: Schema.Finite,
  initialItemCount: Schema.Int,
})
export const AddItem = Schema.TaggedStruct("AddItem", {
  weightKg: Schema.Finite,
})
export const Seal = Schema.TaggedStruct("Seal", {
  carrier: Schema.String,
  maxWeightKg: Schema.Finite,
})
export const Dispatch = Schema.TaggedStruct("Dispatch", {})

const rules = Rules.of<typeof Shipment>()

export const fitsCarrierLimit = Query.fn(function* (maxWeightKg: number) {
  const { tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  return itemCount > 0 && tareKg + itemsKg <= maxWeightKg
})

export const buildSealRecord = Query.fn(function* (carrier: string) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  const grossKg = tareKg + itemsKg
  return {
    carrier,
    manifest: \`\${orderId} · \${depot} -> \${carrier} (\${itemCount} items, \${grossKg} kg)\`,
    grossKg,
  }
})

export const warehouseHeadroom = Query.fn(function* (carrier: string, maxWeightKg: number) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const packing = yield* Query.option(Packing)
  const grossKg = Option.map(packing, (state) => tareKg + state.itemsKg)
  const headroomKg = Option.map(grossKg, (kg) => maxWeightKg - kg)
  return {
    label: \`\${orderId} · \${depot} (\${carrier})\`,
    grossKg,
    headroomKg,
  }
})

export class Shipment extends State.Compound<Shipment>()("Shipment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Warehouse, Dispatched])
}

export class Warehouse extends State.Compound<Warehouse>()("Warehouse", {
  depot: Schema.String,
  tareKg: Schema.Finite,
}) {
  static states = States.make(() => [Packing, Sealed])
}

export class Packing extends State.Atomic<Packing>()("Packing", {
  itemsKg: Schema.Finite,
  itemCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(
      Packing,
      Query.fn(function* () {
        const { weightKg } = yield* Query.event(AddItem)
        const { itemsKg, itemCount } = yield* Packing
        return {
          itemsKg: itemsKg + weightKg,
          itemCount: itemCount + 1,
        }
      }),
    ),
    on(Seal, Sealed, ({ event }) => buildSealRecord(event.carrier)).when(({ event }) =>
      fitsCarrierLimit(event.maxWeightKg),
    ),
  ])
}

export class Sealed extends State.Atomic<Sealed>()("Sealed", {
  carrier: Schema.String,
  manifest: Schema.String,
  grossKg: Schema.Finite,
}) {
  static rules = rules(this, ({ on }) => [
    on(Dispatch, Dispatched, () =>
      Query.gen(function* () {
        const { orderId } = yield* Shipment
        const { carrier, grossKg } = yield* Sealed
        return { orderId, carrier, grossKg }
      }),
    ),
  ])
}

export class Dispatched extends State.Done<Dispatched>()(
  "Dispatched",
  Schema.Struct({
    orderId: Schema.String,
    carrier: Schema.String,
    grossKg: Schema.Finite,
  }),
) {}

export const ShipmentChart = Statechart.make(Shipment, {
  accepts: [AddItem, Seal, Dispatch],
  input: ShipmentInput,
  init: ({ input }) => [
    new Shipment({ orderId: input.orderId }),
    new Warehouse({ depot: input.depot, tareKg: input.tareKg }),
    new Packing({ itemsKg: input.initialItemsKg, itemCount: input.initialItemCount }),
  ],
})`,
          caption:
            "`fitsCarrierLimit` and `buildSealRecord` each read active ancestors alongside `Packing` and combine them with their call-site arguments; `warehouseHeadroom` reads `Packing` optionally so it can anchor at `Warehouse`.",
        },
      ],
    },
    {
      id: "direct-calls-vs-rules",
      heading: "Arguments when called directly versus inside a transition rule",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Where you pass a `Query.fn` determines whether you call it yourself or let the rule runner call it. Selection APIs (`chart.at(S).select(...)`), query combinators (`Query.map`, `Query.all`, `Query.flatMap`), `yield*` inside another query, and structural guard combinators (`Guard.and`, `Guard.or`, `Guard.not`) all require a concrete `Query.Of` value, not a function. In every one of those places you call the helper directly with its arguments, such as `buildSealRecord("Air Express")` or `fitsCarrierLimit(10)`.',
        },
        {
          _tag: "Paragraph",
          text: "Transition rules are more flexible. Every rule slot (`on`, `.when`, `.update`, `.emit`, `.raise`, `invoke`, `arm`, `spawn`) accepts `Producer<Args<S, E>>`, which is either a `Query.Of` or a function receiving `{ state, event, meta }` (plus `target` inside `.update` and `to` inside `.send`). When the kernel evaluates a function producer or guard and gets a `Query.Of` back, it immediately runs that query against the current step's reader. That gives you three clean patterns inside rules:",
        },
        {
          _tag: "Table",
          headers: ["Placement", "Form", "How arguments are supplied"],
          rows: [
            [
              "`chart.at(S).select(...)`, `Query.all`, `yield*`, `Guard.and`",
              "`fitsCarrierLimit(10)`",
              "You call the `Query.fn` directly and pass the resulting `Query.Of`. An uncalled function is a type error here.",
            ],
            [
              "Rule slot with a fixed argument",
              "`.when(fitsCarrierLimit(10))`",
              "Called directly to produce a `Query.Of`; the kernel runs it on the step without passing `{ state, event, meta }`.",
            ],
            [
              "Rule slot with a step-derived argument",
              "`.when(({ event }) => fitsCarrierLimit(event.maxWeightKg))`",
              "The callback receives `{ state, event, meta }`, forwards the event field to your `Query.fn`, and returns the `Query.Of` for the kernel to run.",
            ],
            [
              "Rule slot with an uncalled `Query.fn`",
              "`.update(Packing, Query.fn(function* () { ... }))` or `Query.fn(function* ({ event }: ...) { ... })`",
              "The kernel invokes the function with `{ state, event, meta }` (plus `target` in `.update`) and immediately evaluates the returned `Query.Of`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because a called `Query.fn` is an ordinary `Query.Of`, the same helpers work across both placements without duplication. In `ShipmentChart`, `Packing` uses `fitsCarrierLimit` and `buildSealRecord` inside its `Seal` transition rule, and external readers reuse the exact same functions in live selections and structural guards:",
        },
        {
          _tag: "Code",
          filename: "shipment-placements.ts",
          language: "ts",
          code: `import { Guard, Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const AddItem = Schema.TaggedStruct("AddItem", { weightKg: Schema.Finite })
const Seal = Schema.TaggedStruct("Seal", { carrier: Schema.String, maxWeightKg: Schema.Finite })
const QuickAirSeal = Schema.TaggedStruct("QuickAirSeal", {})
const Dispatch = Schema.TaggedStruct("Dispatch", {})

const rules = Rules.of<typeof Shipment>()

const fitsCarrierLimit = Query.fn(function* (maxWeightKg: number) {
  const { tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  return itemCount > 0 && tareKg + itemsKg <= maxWeightKg
})

const buildSealRecord = Query.fn(function* (carrier: string) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  const grossKg = tareKg + itemsKg
  return {
    carrier,
    manifest: \`\${orderId} · \${depot} -> \${carrier} (\${itemCount} items, \${grossKg} kg)\`,
    grossKg,
  }
})

class Shipment extends State.Compound<Shipment>()("Shipment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Warehouse, Dispatched])
}

class Warehouse extends State.Compound<Warehouse>()("Warehouse", {
  depot: Schema.String,
  tareKg: Schema.Finite,
}) {
  static states = States.make(() => [Packing, Sealed])
  static rules = rules(this, ({ on }) => [
    // Placement 1 (rule on Warehouse): Guard.active(Packing) proves Packing active
    // before fitsCarrierLimit(10) runs, and before buildSealRecord("Air Express") produces Sealed.
    on(QuickAirSeal, ({ match }) =>
      match
        .when(
          Guard.and(Guard.active(Packing), fitsCarrierLimit(10)),
          (then) => then(Sealed, buildSealRecord("Air Express")),
        )
        .orElse(),
    ),
  ])
}

class Packing extends State.Atomic<Packing>()("Packing", {
  itemsKg: Schema.Finite,
  itemCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(Packing, ({ target, event }) => ({
      itemsKg: target.itemsKg + event.weightKg,
      itemCount: target.itemCount + 1,
    })),
    on(Seal, Sealed, ({ event }) => buildSealRecord(event.carrier)).when(({ event }) =>
      fitsCarrierLimit(event.maxWeightKg),
    ),
  ])
}

class Sealed extends State.Atomic<Sealed>()("Sealed", {
  carrier: Schema.String,
  manifest: Schema.String,
  grossKg: Schema.Finite,
}) {
  static rules = rules(this, ({ on }) => [
    on(Dispatch, Dispatched, () =>
      Query.gen(function* () {
        const { orderId } = yield* Shipment
        const { carrier, grossKg } = yield* Sealed
        return { orderId, carrier, grossKg }
      }),
    ),
  ])
}

class Dispatched extends State.Done<Dispatched>()(
  "Dispatched",
  Schema.Struct({ orderId: Schema.String, carrier: Schema.String, grossKg: Schema.Finite }),
) {}

const ShipmentChart = Statechart.make(Shipment, {
  accepts: [AddItem, Seal, QuickAirSeal, Dispatch],
  input: Schema.Struct({
    orderId: Schema.String,
    depot: Schema.String,
    tareKg: Schema.Finite,
    initialItemsKg: Schema.Finite,
    initialItemCount: Schema.Int,
  }),
  init: ({ input }) => [
    new Shipment({ orderId: input.orderId }),
    new Warehouse({ depot: input.depot, tareKg: input.tareKg }),
    new Packing({ itemsKg: input.initialItemsKg, itemCount: input.initialItemCount }),
  ],
})

// Placement 2 (live selections): the same helpers drive previews before Seal is sent.
export const airPreview = ShipmentChart.at(Packing).select(buildSealRecord("Air Express"))
export const fitsAir = ShipmentChart.at(Packing).select(fitsCarrierLimit(10))

const start = Effect.runSync(
  Simulator.make(ShipmentChart, {
    input: { orderId: "ORD-408", depot: "West", tareKg: 1.5, initialItemsKg: 4, initialItemCount: 2 },
  }),
)
export const previewBeforeSeal: Option.Option<{
  readonly carrier: string
  readonly manifest: string
  readonly grossKg: number
}> = Selection.option(airPreview, start.snapshot)
export const sealed = Result.getOrThrow(start.send(QuickAirSeal.make({})))`,
          caption:
            "The same `fitsCarrierLimit` and `buildSealRecord` helpers run inside `Warehouse` and `Packing` transition rules and inside live `Packing` selections.",
        },
      ],
    },
    {
      id: "live-explorable",
      heading: "Try editable parameters against a live simulator",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Adjust `carrier` or `maxWeightKg` below without sending an event: the `Query.fn` selections recompute against the same snapshot (`Snapshot #1`) because arguments stay outside state. Click `AddItem (+3 kg)` twice so gross weight reaches `11.5 kg`, then click `Seal` at `10 kg` to watch the `fitsCarrierLimit` guard refuse the transition on the real `Simulator`. Raise `maxWeightKg` to `15 kg`, seal the box, and switch anchors between `at(Packing)` (strict), `at(Warehouse)` (optional), and the invalid strict anchor.",
        },
        {
          _tag: "Explorable",
          ...queryFnExplorable,
          outcome:
            'Editing carrier and maxWeightKg recomputes buildSealRecord, fitsCarrierLimit, and warehouseHeadroom on the current snapshot without advancing seq. Adding items past maxWeightKg causes Seal to return Refused via fitsCarrierLimit. After sealing, strict Packing selections become Option.none(), warehouseHeadroom anchored at Warehouse stays Option.some with inner grossKg: Option.none() until Dispatch, and anchoring buildSealRecord at Warehouse fails compile-time checking with StrictReadMustBeProvablyActive<"Packing", "perspective">.',
        },
      ],
    },
    {
      id: "strict-and-optional-reads",
      heading: "How strict, optional, and event requirements carry through",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript infers the union `Y` of every `yield*` expression inside your `Query.fn` generator body and propagates three read channels onto the returned `Query.Of`: `StrictReadsOf<Y>` for strict state reads (`yield* Packing`, `Query.substate`, `Query.substates`, `Query.compound`, `Query.parallel`, `Query.each`), `OptionalReadsOf<Y>` for `yield* Query.option(...)`, and `EventReadsOf<Y>` for `yield* Query.event(...)`. Yielding a called `Query.fn` inside another `Query.gen` or `Query.fn` unions all three channels into the enclosing query automatically.",
        },
        {
          _tag: "Paragraph",
          text: "One detail catches engineers used to runtime narrowing: branching on a `Query.fn` argument does not remove a strict read from the inferred type. If a helper writes `if (detailed) { const p = yield* Packing }`, TypeScript unions every `yield*` across all branches, so `Packing` is in `StrictReadsOf` even when you call `helper(false)`. The type checker does not execute your branch logic, so any state yielded strictly anywhere in the body must be guaranteed active at the anchor or rule source.",
        },
        {
          _tag: "Paragraph",
          text: "When a helper needs to stay usable after a child exits, replace the strict read with `Query.option(...)` (or split the helper so the broader anchor reads only states guaranteed active there). In `warehouseHeadroom(carrier, maxWeightKg)`, `Shipment` and `Warehouse` are strict reads while `Packing` is read through `Query.option(Packing)`. Anchoring `warehouseHeadroom` at `Warehouse` produces two distinct `Option` layers under `Selection.option`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "While `Packing` is active:",
              detail:
                '`Option.some({ label: "ORD-408 · West (Air Express)", grossKg: Option.some(5.5), headroomKg: Option.some(4.5) })`. Both the `Warehouse` anchor and `Packing` are active.',
            },
            {
              lead: "After `Seal` enters `Sealed`:",
              detail:
                '`Option.some({ label: "ORD-408 · West (Air Express)", grossKg: Option.none(), headroomKg: Option.none() })`. `Warehouse` is still active, so the outer selection stays `Some`, while the inner `Option.none()` reports that `Packing` exited.',
            },
            {
              lead: "After `Dispatch` enters `Dispatched`:",
              detail:
                "`Option.none()`. `Warehouse` exited, so `Selection.option` does not run the query body at all.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Optional reads are still checked against the chart's state tree: reading a state class from another chart with `Query.option(OtherState)` fails at compile time with `ReadMustBelongToChart`. Event reads (`yield* Query.event(AddItem)`) carry through the same way: valid on rules triggered by `AddItem`, and rejected on mismatched triggers or any snapshot selection (`QueryEventMustMatchTrigger`).",
        },
      ],
    },
    {
      id: "compile-time-failures",
      heading: "What fails at compile time on the wrong anchor or state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Anchoring or placing a `Query.fn` where one of its strict reads is not guaranteed active fails immediately at the offending call site (`.select(...)`, `.when(...)`, or the transition producer), naming both the state tag and the phase.",
        },
        {
          _tag: "Table",
          renderCode: (h, code) =>
            h.code
              .class("ms-inline-code")
              .children(
                code.split(/(?=[<])|(?<=[(.,])/u).flatMap((part, i) => (i ? [h.wbr, part] : [part])),
              ),
          headers: ["Mistake", "Compile-time diagnostic", "Fix"],
          rows: [
            [
              'Anchor `buildSealRecord("Air Express")` at `Warehouse` (parent that may be in `Sealed`) or `Sealed` (sibling)',
              '`StrictReadMustBeProvablyActive<"Packing", "perspective">`',
              "Anchor at `Packing`, or read `Packing` with `Query.option(Packing)` as in `warehouseHeadroom`.",
            ],
            [
              "Pass `fitsCarrierLimit(10)` to `.when(...)` on `Warehouse` without proving `Packing` active",
              '`StrictReadMustBeProvablyActive<"Packing", "rule">`',
              "Guard first with `Guard.and(Guard.active(Packing), fitsCarrierLimit(10))`, or move the rule onto `Packing`.",
            ],
            [
              "Reverse operands in `Guard.and(fitsCarrierLimit(10), Guard.active(Packing))` on `Warehouse`",
              '`StrictReadMustBeProvablyActive<"Packing", "guard">`',
              "Put `Guard.active(Packing)` before the `Query.fn` call so left-to-right proof threading establishes `Packing`.",
            ],
            [
              "Yield a state class from a different chart (strict or via `Query.option`)",
              "`ReadMustBelongToChart<Tag>`",
              "Read only states belonging to this chart (and qualify repeated component placements).",
            ],
            [
              "Anchor a `Query.fn` that yields `Query.event(...)` inside `.select(...)`",
              "`QueryEventMustMatchTrigger`",
              "Snapshot selections have no triggering event; pass call-site arguments to `Query.fn` instead of reading `Query.event`.",
            ],
          ],
        },
        {
          _tag: "Code",
          filename: "query-fn-invalid-anchor.ts",
          language: "ts",
          code: `import { Guard, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

const Seal = Schema.TaggedStruct("Seal", { carrier: Schema.String })
const QuickCheck = Schema.TaggedStruct("QuickCheck", {})
const rules = Rules.of<typeof Shipment>()

const fitsCarrierLimit = Query.fn(function* (maxWeightKg: number) {
  const { tareKg } = yield* Warehouse
  const { itemsKg } = yield* Packing
  return tareKg + itemsKg <= maxWeightKg
})

const buildSealRecord = Query.fn(function* (carrier: string) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const { itemsKg } = yield* Packing
  return {
    carrier,
    manifest: \`\${orderId} · \${depot} -> \${carrier}\`,
    grossKg: tareKg + itemsKg,
  }
})

const warehouseHeadroom = Query.fn(function* (carrier: string, maxWeightKg: number) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const packing = yield* Query.option(Packing)
  return {
    label: \`\${orderId} · \${depot} (\${carrier})\`,
    headroomKg: Option.map(packing, (p) => maxWeightKg - (tareKg + p.itemsKg)),
  }
})

class Shipment extends State.Compound<Shipment>()("Shipment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Warehouse])
}

class Warehouse extends State.Compound<Warehouse>()("Warehouse", {
  depot: Schema.String,
  tareKg: Schema.Finite,
}) {
  static states = States.make(() => [Packing, Sealed])
  static rules = rules(this, ({ on }) => [
    // Valid: Guard.active(Packing) proves Packing active before fitsCarrierLimit(10) runs.
    on(QuickCheck).when(Guard.and(Guard.active(Packing), fitsCarrierLimit(10))),
    // @ts-expect-error StrictReadMustBeProvablyActive< "Packing", "guard">
    on(QuickCheck).when(Guard.and(fitsCarrierLimit(10), Guard.active(Packing))),
  ])
}

class Packing extends State.Atomic<Packing>()("Packing", {
  itemsKg: Schema.Finite,
}) {
  static rules = rules(this, ({ on }) => [
    on(Seal, Sealed, ({ event }) => buildSealRecord(event.carrier)),
  ])
}

class Sealed extends State.Atomic<Sealed>()("Sealed", {
  carrier: Schema.String,
  manifest: Schema.String,
  grossKg: Schema.Finite,
}) {}

const ShipmentChart = Statechart.make(Shipment, {
  accepts: [Seal, QuickCheck],
  input: Schema.Struct({ orderId: Schema.String, depot: Schema.String, tareKg: Schema.Finite, itemsKg: Schema.Finite }),
  init: ({ input }) => [
    new Shipment({ orderId: input.orderId }),
    new Warehouse({ depot: input.depot, tareKg: input.tareKg }),
    new Packing({ itemsKg: input.itemsKg }),
  ],
})

// Valid at Packing: Shipment, Warehouse, and Packing are all provably active.
export const validStrict = ShipmentChart.at(Packing).select(buildSealRecord("Air Express"))

// Valid at Warehouse: Packing is read through Query.option(Packing).
export const validOptional = ShipmentChart.at(Warehouse).select(warehouseHeadroom("Air Express", 10))

// @ts-expect-error StrictReadMustBeProvablyActive< "Packing", "perspective">
export const invalidOnParent = ShipmentChart.at(Warehouse).select(buildSealRecord("Air Express"))

// @ts-expect-error StrictReadMustBeProvablyActive< "Packing", "perspective">
export const invalidOnSibling = ShipmentChart.at(Sealed).select(fitsCarrierLimit(10))`,
          caption:
            "Anchoring `buildSealRecord` on `Warehouse`, anchoring `fitsCarrierLimit` on `Sealed`, or putting `fitsCarrierLimit` ahead of `Guard.active(Packing)` in `Guard.and` all fail at compile time with `StrictReadMustBeProvablyActive`.",
        },
        {
          _tag: "Paragraph",
          text: "See [Query.gen](/docs/data-and-queries/query-gen) for zero-argument generator queries, [Typestate Queries](/docs/data-and-queries/query-option) for strict versus optional reads across compound hierarchies, [Composing Queries](/docs/data-and-queries/composing-queries) for combining returned queries with `Query.all` and `Query.flatMap`, and [Guards](/docs/events-and-transitions/guards) for structural guard composition.",
        },
      ],
    },
  ],
})

import { queryFnExplorable } from "../../demos/QueryFnExplorable.js"
import { defineLesson } from "../authoring.js"

const helpers = `export const fitsCarrierLimit = Query.fn(function* (maxWeightKg: number) {
  const { itemsKg, itemCount } = yield* Packing
  return itemCount > 0 && (yield* Warehouse).tareKg + itemsKg <= maxWeightKg
})

export const buildSealRecord = Query.fn(function* (carrier: string) {
  return sealRecord(carrier, yield* Shipment, yield* Warehouse, yield* Packing)
})

export const warehouseHeadroom = Query.fn(function* (carrier: string, limit: number) {
  const packing = yield* Query.option(Packing)
  return headroom(carrier, limit, yield* Shipment, yield* Warehouse, packing)
})`

export const queryFn = defineLesson({
  id: "data-and-queries/query-fn",
  title: "Query.fn",
  pageLayout: "reference",
  examplePrefix: "query-fn",
  deck: "Use `Query.fn` to pass arguments to a query. Try two carriers on the same snapshot.",
  summary:
    "Pass arguments to a query from a selection, a combinator or a rule. See which reads require an active state and when TypeScript rejects a selection.",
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
    "Query.flatMap",
    "Query.option",
    "Query.event",
    "Guard.and",
    "Guard.active",
    "Selection.option",
    "chart.at",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "ReadMustBelongToChart",
    "ReferenceMustBelongToChart",
    "QueryEventMustMatchTrigger",
  ],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "live-explorable",
      heading: "Preview a shipment",
      blocks: [
        {
          _tag: "Code",
          filename: "shipment-queries.ts",
          language: "ts",
          expand: true,
          code: `import { Query } from "@radiantops/motive"
import { Shipment, Warehouse, Packing, sealRecord, headroom } from "./shipment.js"

${helpers}`,
        },
        {
          _tag: "Explorable",
          ...queryFnExplorable,
          outcome:
            'Editing carrier or maxWeightKg recomputes the selected queries on the same snapshot. Seal is refused above the limit. After Seal succeeds, Packing is absent but Warehouse stays active until Dispatch. Selecting buildSealRecord at Warehouse fails with StrictReadMustBeProvablyActive<"Packing", "perspective">.',
        },
        {
          _tag: "Paragraph",
          text: "Add two items and the box weighs 11.5 kg, over the Air Express limit. Switch to Ground and send `Seal` to save the preview in `Sealed`.",
        },
        {
          _tag: "Code",
          filename: "shipment.ts",
          language: "ts",
          code: `import { Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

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

export function sealRecord(carrier: string, shipment: Shipment, warehouse: Warehouse, box: Packing) {
  const grossKg = warehouse.tareKg + box.itemsKg
  const route = \`\${shipment.orderId} · \${warehouse.depot} → \${carrier}\`
  const manifest = \`\${route} (\${box.itemCount} items, \${grossKg} kg)\`
  return { carrier, manifest, grossKg }
}

export function headroom(
  carrier: string,
  limit: number,
  shipment: Shipment,
  warehouse: Warehouse,
  box: Option.Option<Packing>,
) {
  const label = \`\${shipment.orderId} · \${warehouse.depot} (\${carrier})\`
  const grossKg = Option.map(box, p => warehouse.tareKg + p.itemsKg)
  return { label, grossKg, headroomKg: Option.map(grossKg, kg => limit - kg) }
}

${helpers}

const addItem = Query.fn(function* () {
  const { weightKg } = yield* Query.event(AddItem)
  const { itemsKg, itemCount } = yield* Packing
  return { itemsKg: itemsKg + weightKg, itemCount: itemCount + 1 }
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
    on(AddItem).update(Packing, addItem),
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
})

const start = Effect.runSync(
  Simulator.make(ShipmentChart, {
    input: { orderId: "ORD-408", depot: "West", tareKg: 1.5, initialItemsKg: 4, initialItemCount: 2 },
  }),
)
const fitsAir = ShipmentChart.at(Packing).select(Query.flatMap(Query.of(10), fitsCarrierLimit))
export const preview = Selection.option(fitsAir, start.snapshot)
export const sealed = Result.getOrThrow(
  start.send(Seal.make({ carrier: "Air Express", maxWeightKg: 10 })),
)`,
        },
      ],
    },
    {
      id: "direct-calls-vs-rules",
      heading: "Who supplies the argument?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `Query.gen` for a fixed query. `Query.fn(make)` wraps your generator as `(...args) => Query.gen(() => make(...args))`. Calling `fitsCarrierLimit(10)` builds a lazy query. It reads the box weight only when the query runs.",
        },
        {
          _tag: "Paragraph",
          text: "A selection, `yield*` and the query inputs of `Query.map`, `Query.zip` and `Query.all` take the resulting query. The second argument to `Query.flatMap` is a callback. In `Query.flatMap(Query.of(10), fitsCarrierLimit)`, Motive calls the helper with `10` and evaluates the query it returns.",
        },
        {
          _tag: "Table",
          headers: ["Placement", "Example", "Who calls the helper?"],
          rows: [
            [
              "Selection",
              "`ShipmentChart.at(Packing).select(fitsCarrierLimit(10))`",
              "You supply the limit when building the selection.",
            ],
            [
              "Fixed guard",
              "`.when(fitsCarrierLimit(10))`",
              "You supply the limit once. Motive runs the query each time it checks the guard.",
            ],
            [
              "Guard on `Seal`",
              "`.when(({ event }) => fitsCarrierLimit(event.maxWeightKg))`",
              "The guard passes the limit from the incoming event.",
            ],
            [
              "Update on `AddItem`",
              "`.update(Packing, addItem)`",
              "Motive calls the helper with the rule arguments. Here `addItem` can ignore them and read the event with `Query.event(AddItem)`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "In the public TypeScript callback types, an event-triggered `on` rule types its guard, transition producer and action callbacks with `{ state, event, meta }`. An update also types `target`. Only a send to a family types `to` to address a member, and input producers for `invoke`, `arm` and `spawn` type `state` and `meta` without an `event`.",
        },
      ],
    },
    {
      id: "strict-and-optional-reads",
      heading: "Which reads does a helper require?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript tracks strict, optional and event reads through nested queries. A strict read of `Packing` still requires proof that it is active, even if a flag skips that branch at runtime. A helper that reads `Query.event(AddItem)` needs a matching trigger.",
        },
        {
          _tag: "Paragraph",
          text: "In `warehouseHeadroom`, the order comes from `Shipment` and the depot from `Warehouse`. The weights depend on `Query.option(Packing)`. With the selection anchored at `Warehouse`, the outer `Option` reports whether the warehouse is active. Each inner `Option` reports whether the box is still being packed.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "Outer `Some` / inner `Some`", detail: "During packing, both weights are available." },
            {
              lead: "Outer `Some` / inner `None`",
              detail: "After sealing, the label remains available but `Packing` has exited.",
            },
            {
              lead: "Outer `None`",
              detail: "After dispatch, `Warehouse` has exited. `Selection.option` skips the query.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Typestate Queries](/docs/data-and-queries/query-option) for the activation rules and [Composing Queries](/docs/data-and-queries/composing-queries) for how combinators preserve read requirements.",
        },
      ],
    },
    {
      id: "compile-time-failures",
      heading: "Why TypeScript rejects the anchor",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Warehouse` can contain either `Packing` or `Sealed`. A selection there must work in both states, even when the current snapshot happens to show `Packing`.",
        },
        {
          _tag: "Code",
          filename: "query-fn-invalid-anchor.ts",
          language: "ts",
          code: `import { Guard } from "@radiantops/motive"
import { ShipmentChart, Packing, Warehouse, Sealed, buildSealRecord, fitsCarrierLimit } from "./shipment.js"

const record = buildSealRecord("Air Express")
export const valid = ShipmentChart.at(Packing).select(record)

// @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "perspective">
ShipmentChart.at(Warehouse).select(record)
// @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "perspective">
ShipmentChart.at(Sealed).select(fitsCarrierLimit(10))
// @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "guard">
ShipmentChart.when(Guard.and(Guard.active(Warehouse), fitsCarrierLimit(10), Guard.active(Packing)))`,
        },
        {
          _tag: "Table",
          renderCode: (h, code) =>
            h.code
              .class("ms-inline-code")
              .children(code.split(/(?=<)|(?<=[(,])/u).flatMap((part, i) => (i ? [h.wbr, part] : [part]))),
          headers: ["Mistake", "Compile-time diagnostic", "Fix"],
          rows: [
            [
              "Select `buildSealRecord` at `Warehouse` or `Sealed`.",
              '`StrictReadMustBeProvablyActive<"Packing", "perspective">`',
              "Anchor at `Packing` or use an optional read as in `warehouseHeadroom`.",
            ],
            [
              "Use `fitsCarrierLimit(10)` as a guard on `Warehouse` alone.",
              '`StrictReadMustBeProvablyActive<"Packing", "rule">`',
              "Move the rule to `Packing` or check `Guard.active(Packing)` first.",
            ],
            [
              "At `Warehouse`, check the weight before `Guard.active(Packing)` in `Guard.and`.",
              '`StrictReadMustBeProvablyActive<"Packing", "guard">`',
              "Use `Guard.and(Guard.active(Packing), fitsCarrierLimit(10))` so the proof precedes the read.",
            ],
            [
              "Read an unknown state tagged `Foreign`, strictly or optionally.",
              '`Problem<"ReadMustBelongToChart", "Foreign">`',
              "Import the state class used by the chart.",
            ],
            [
              "Use `Query.event` in a selection or with the wrong trigger.",
              "`QueryEventMustMatchTrigger`",
              "Pass the value to `Query.fn` as an argument or use a matching rule.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "TypeScript checks state types structurally. A different, unbranded `Packing` class with the same tag and fields can pass both strict and optional checks. When the read runs, Motive checks the actual class and throws `ReferenceMustBelongToChart` for the foreign reference.",
        },
        {
          _tag: "Paragraph",
          text: "See [Query.gen](/docs/data-and-queries/query-gen) for the generator syntax and [Guards](/docs/events-and-transitions/guards) for how a guard proves a state is active.",
        },
      ],
    },
  ],
})

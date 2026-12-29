import {
  type Frame,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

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
      `${orderId} · ${warehouse} · ${itemCount} items · ${phase}`,
  ),
)

// Strict: Packing | Collecting, Optional: never (both branches union statically)
export const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty") : Query.map(warehouse, (name) => `${count} items in ${name}`),
)

export const emptyTuple = Query.all([])
export const emptyRecord = Query.all({})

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
    onNone: () => `${name} (ready)`,
    onSome: ({ items }) => `${name} (${items.length} items)`,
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

export const order = { orderId: "order-123", warehouse: "West", initialItems: ["label", "seal"] }
export const startPacking = () => Effect.runSync(Simulator.make(PackingListChart, { input: order }))
const commands = {
  Populated: SetItems.make({ items: order.initialItems }),
  Empty: SetItems.make({ items: [] }),
  FinishPacking: FinishPacking.make({}),
  ReopenPacking: ReopenPacking.make({ items: order.initialItems }),
  Ship: Ship.make({}),
}
export function isCommand(id: string): id is keyof typeof commands {
  return Object.hasOwn(commands, id)
}
export function dispatchPacking(run: ReturnType<typeof startPacking>, id: keyof typeof commands) {
  return Result.getOrThrow(run.send(commands[id]))
}

export function activePath(snapshot: Frame) {
  return snapshot.active.map((index) => snapshot.program.nodes[index]!.tag)
}
const isReady = PackingListChart.at(Ready)
const count = PackingListChart.at(Collecting).select(itemCount)
export function controls(snapshot: Frame) {
  const items = Selection.option(count, snapshot)
  const ready = isReady.isPresent(snapshot)
  return { collecting: Option.isSome(items), populated: Option.exists(items, (n) => n > 0), ready }
}

export const anchors = ["Collecting", "Packing", "PackingList"] as const
export type Anchor = (typeof anchors)[number]
const ancestry = ["PackingList", "Packing", "Collecting"] as const
export const proof = (anchor: Anchor) => ancestry.slice(0, ancestry.indexOf(anchor) + 1)

const collecting = PackingListChart.at(Collecting)
const packing = PackingListChart.at(Packing)
const root = PackingListChart.at(PackingList)
type Read = Selection.Of<typeof PackingListChart, unknown>
interface Combinator {
  readonly id: string
  readonly label: string
  readonly expression: string
  readonly resultNames?: readonly string[]
  readonly strict: readonly Anchor[]
  readonly optional: readonly Anchor[]
  readonly selections: Partial<Record<Anchor, readonly Read[]>>
}

// Keep every legal selection checked by TypeScript. Invalid combinations
// only describe the missing proof and never attempt a snapshot read.
export const combinators = [
  {
    id: "all-record",
    label: "all (record)",
    expression: "const fields = Query.all({ phase, orderId, warehouse, itemCount })",
    strict: ancestry,
    optional: [],
    selections: { Collecting: [collecting.select(fields)] },
  },
  {
    id: "all-tuple",
    resultNames: ["scannerTuple", "zippedPair"],
    label: "all (tuple) / zip",
    expression:
      "const scannerTuple = Query.all([orderId, itemCount])\nconst zippedPair = Query.zip(orderId, itemCount)",
    strict: ["PackingList", "Collecting"],
    optional: [],
    selections: { Collecting: [collecting.select(scannerTuple), collecting.select(zippedPair)] },
  },
  {
    id: "map",
    label: "map",
    expression: `const formatted = fields.pipe(Query.map(
  ({ phase, orderId, warehouse, itemCount }) =>
    \`\${orderId} · \${warehouse} · \${itemCount} items · \${phase}\`
))`,
    strict: ancestry,
    optional: [],
    selections: { Collecting: [collecting.select(formatted)] },
  },
  {
    id: "flatMap",
    label: "flatMap",
    expression: `const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty")
    : Query.map(warehouse, (name) => \`\${count} items in \${name}\`)
)`,
    strict: ["Packing", "Collecting"],
    optional: [],
    selections: { Collecting: [collecting.select(itemLabel)] },
  },
  {
    id: "zipWith-mixed",
    label: "zipWith + option",
    expression: `const deskSummary = Query.zipWith(
  warehouse, Query.option(Collecting),
  (name, collecting) => Option.match(collecting, {
    onNone: () => \`\${name} (ready)\`,
    onSome: ({ items }) => \`\${name} (\${items.length} items)\`,
  })
)`,
    strict: ["Packing"],
    optional: ["Collecting"],
    selections: { Collecting: [collecting.select(deskSummary)], Packing: [packing.select(deskSummary)] },
  },
  {
    id: "all-empty",
    resultNames: ["emptyTuple", "emptyRecord"],
    label: "all ([]) / ({})",
    expression: "const emptyTuple = Query.all([])\nconst emptyRecord = Query.all({})",
    strict: [],
    optional: [],
    selections: {
      Collecting: [collecting.select(emptyTuple), collecting.select(emptyRecord)],
      Packing: [packing.select(emptyTuple), packing.select(emptyRecord)],
      PackingList: [root.select(emptyTuple), root.select(emptyRecord)],
    },
  },
] as const satisfies readonly Combinator[]
export type CombinatorId = (typeof combinators)[number]["id"]

export function evaluateCombinator(snapshot: Frame, id: CombinatorId, anchor: Anchor) {
  const query: Combinator = combinators.find((q) => q.id === id)!
  const missing = query.strict.filter((state) => !proof(anchor).includes(state))
  const selections = query.selections[anchor]
  const diagnostic = selections
    ? undefined
    : "StrictReadMustBeProvablyActive<" +
      missing.map((name) => JSON.stringify(name)).join(" | ") +
      ', "perspective">'
  const results = selections?.map((selection) => Selection.option(selection, snapshot))
  const label = results?.[0]
  const branch =
    id !== "flatMap" || !label
      ? undefined
      : Option.isNone(label)
        ? "anchor inactive"
        : label.value === "Empty"
          ? 'Query.of("Empty") ran (warehouse skipped, still required in S)'
          : "warehouse branch ran"
  return { query, missing, diagnostic, results, branch }
}

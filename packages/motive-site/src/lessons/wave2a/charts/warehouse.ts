import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  warehouse: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing", {
  warehouse: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: FinishPacking,
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Packing({ warehouse: input.warehouse }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", warehouse: "West", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })

const packingList = Query.gen(function* () {
  return yield* PackingList
})
const packing = Query.gen(function* () {
  return yield* Packing
})
const collecting = Query.gen(function* () {
  return yield* Collecting
})
export const callbackSummary = Query.zipWith(
  packingList,
  Query.zipWith(packing, collecting, ({ warehouse }, { items }) => ({ warehouse, count: items.length })),
  ({ orderId }, { warehouse, count }) => `${orderId} · ${warehouse} · ${count} items`,
)
export const callback = PackingListChart.at(Collecting).select(callbackSummary)

export const packingSummary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return `${orderId} · ${warehouse} · ${items.length} items`
})
export const generator = PackingListChart.at(Collecting).select(packingSummary)

export const compactStatus = Query.gen(function* () {
  yield* PackingList
  yield* Packing
  const { items } = yield* Collecting
  return `${items.length} left`
})
export const detailedStatus = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return `${orderId} · ${warehouse} · ${items.length} items remaining`
})
export const compact = PackingListChart.at(Collecting).select(compactStatus)
export const detailed = PackingListChart.at(Collecting).select(detailedStatus)

type StatusFormat = "compact" | "detailed"
export const packingStatus = Query.fn(function* (format: StatusFormat) {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return format === "compact"
    ? `${items.length} left`
    : `${orderId} · ${warehouse} · ${items.length} items remaining`
})
export const warehouseLabel = Query.fn(function* (prefix: string) {
  return prefix + (yield* Packing).warehouse
})
export const short = PackingListChart.at(Collecting).select(packingStatus("compact"))
export const long = PackingListChart.at(Collecting).select(packingStatus("detailed"))
export const location = PackingListChart.at(Packing).select(warehouseLabel("Warehouse "))

export const packingView = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return `${orderId} · ${warehouse} · ${items.length} items · packing`
})
export const original = PackingListChart.at(Collecting).select(packingView)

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
export const fields = Query.all({ phase, orderId, warehouse, itemCount })
export const pair = Query.all([orderId, itemCount])
export const formatted = Query.map(
  fields,
  ({ phase, orderId, warehouse, itemCount }) => `${orderId} · ${warehouse} · ${itemCount} items · ${phase}`,
)
export const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty") : Query.map(warehouse, (name) => `${count} items in ${name}`),
)
export const record = PackingListChart.at(Collecting).select(formatted)
export const tuple = PackingListChart.at(Collecting).select(pair)
export const label = PackingListChart.at(Collecting).select(itemLabel)

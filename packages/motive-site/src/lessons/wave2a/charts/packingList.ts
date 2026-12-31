import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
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
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })

export const collecting = Query.gen(function* () {
  return yield* Collecting
})
export const itemCount = Query.map(collecting, ({ items }) => items.length)
export const count = PackingListChart.at(Collecting).select(itemCount)

export const packingList = Query.gen(function* () {
  return yield* PackingList
})
export const summary = Query.zipWith(
  packingList,
  collecting,
  ({ orderId }, { items }) => `${orderId} · ${items.length} items`,
)
export const label = PackingListChart.at(Collecting).select(summary)
export const root = PackingListChart.at(PackingList).select()
export const ready = PackingListChart.at(Ready).select()

import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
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

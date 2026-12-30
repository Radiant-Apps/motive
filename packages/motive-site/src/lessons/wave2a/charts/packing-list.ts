import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const AddItem = Schema.TaggedStruct("AddItem", { item: Schema.String })
export const ClearItems = Schema.TaggedStruct("ClearItems", {})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
export const ReopenPacking = Schema.TaggedStruct("ReopenPacking", {
  items: Schema.Array(Schema.String),
})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}

export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(Collecting, ({ target, event }) => ({
      items: [...target.items, event.item],
    })),
    on(ClearItems).update(Collecting, () => ({ items: [] })),
    on(FinishPacking, Ready),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(ReopenPacking, Collecting, ({ event }) => ({ items: event.items })),
  ])
}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: [AddItem, ClearItems, FinishPacking, ReopenPacking],
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Collecting({ items: input.initialItems }),
  ],
})

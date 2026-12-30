import { Guard, Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
const AddItem = Schema.TaggedStruct("AddItem", { item: Schema.String })
const ClearItems = Schema.TaggedStruct("ClearItems", {})
const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const ReopenPacking = Schema.TaggedStruct("ReopenPacking", {
  items: Schema.Array(Schema.String),
})
const rules = Rules.of<typeof PackingList>()

const collecting = Query.gen(function* () {
  return yield* Collecting
})

const itemCount = Query.map(collecting, ({ items }) => items.length)

const summary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { items } = yield* Collecting
  return `${orderId} · ${items.length} items`
})

class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}

class Collecting extends State.Atomic<Collecting>()("Collecting", {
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

class Ready extends State.Atomic<Ready>()("Ready") {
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

export const count = PackingListChart.at(Collecting).select(itemCount)
export const label = PackingListChart.at(Collecting).select(summary)

const hasItems = Query.gen(function* () {
  return (yield* Collecting).items.length > 0
})

export const nonEmptySummary = PackingListChart.when(Guard.and(Guard.active(Collecting), hasItems)).select(
  summary,
)

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const fromReady = PackingListChart.at(Ready).select(summary)

// StrictReadMustBeProvablyActive<"Collecting", "perspective">
// export const fromRoot = PackingListChart.at(PackingList).select(summary)

export const orderStatus = PackingListChart.at(PackingList).select(
  Query.gen(function* () {
    const { orderId } = yield* PackingList
    const activeItems = Option.map(yield* Query.option(Collecting), ({ items }) => items.length)
    return { orderId, activeItems }
  }),
)

export const firstItem = PackingListChart.at(Collecting).select(
  Query.map(collecting, ({ items }) => Option.fromUndefinedOr(items[0])),
)
export const root = PackingListChart.at(PackingList).select()
const initialItems = ["label", "seal"]
export const startList = () =>
  Effect.runSync(
    Simulator.make(PackingListChart, {
      input: { orderId: "order-123", initialItems },
    }),
  )
export type ListRun = ReturnType<typeof startList>
export const events = {
  AddItem: AddItem.make({ item: "tape" }),
  ClearItems: ClearItems.make({}),
  FinishPacking: FinishPacking.make({}),
  ReopenPacking: ReopenPacking.make({ items: initialItems }),
}

export function listReads({ snapshot }: ListRun) {
  return {
    count: Selection.option(count, snapshot),
    firstItem: Selection.option(firstItem, snapshot),
    orderStatus: Selection.option(orderStatus, snapshot),
    root: Selection.option(root, snapshot),
  }
}

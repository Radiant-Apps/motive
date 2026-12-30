import { Guard, Query, type Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { Collecting, PackingList, PackingListChart } from "./packing-list.js"

export type PackingListClient = Statechart.Client<typeof PackingListChart>

const collecting = Query.gen(function* () {
  return yield* Collecting
})

const itemCount = Query.map(collecting, (c) => c.items.length)

const summary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { items } = yield* Collecting
  return `${orderId} · ${items.length} items`
})

export const count = PackingListChart.at(Collecting).select(itemCount)
export const label = PackingListChart.at(Collecting).select(summary)

const first = Query.map(collecting, ({ items }) => Option.fromUndefinedOr(items[0]))
export const firstItem = PackingListChart.at(Collecting).select(first)
export const root = PackingListChart.at(PackingList).select()

const hasItems = Query.map(collecting, (c) => c.items.length > 0)
const collectingWithItems = Guard.and(Guard.active(Collecting), hasItems)
export const readyToShip = PackingListChart.when(collectingWithItems).select(summary)

export const orderStatus = PackingListChart.at(PackingList).select(
  Query.gen(function* () {
    const { orderId } = yield* PackingList
    const activeItems = Option.map(yield* Query.option(Collecting), ({ items }) => items.length)
    return { orderId, activeItems }
  }),
)

import { Selection, Simulator } from "@radiantops/motive"
import { Effect } from "effect"
import {
  AddItem,
  ClearItems,
  FinishPacking,
  PackingListChart,
  ReopenPacking,
} from "../../lessons/wave2a/charts/packing-list.js"
import { count, firstItem, orderStatus, root } from "../../lessons/wave2a/charts/packing-queries.js"

const initialItems = ["label", "seal"]
export const startList = () =>
  Effect.runSync(
    Simulator.make(PackingListChart, {
      input: { orderId: "order-123", initialItems },
    }),
  )
type ListRun = ReturnType<typeof startList>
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

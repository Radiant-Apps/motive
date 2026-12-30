// The opening excerpt assumes a snapshot of the machine defined immediately below it.
export function packingOverview(code: string) {
  return `import { Query, Selection, Simulator } from "@radiantops/motive"
import { Effect } from "effect"
import { Collecting, PackingListChart } from "./packing-list.js"

const { snapshot } = Effect.runSync(Simulator.make(PackingListChart, {
  input: { orderId: "order-123", initialItems: ["label", "seal"] },
}))

${code}
`
}

import { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { AccessCode } from "./venue.js"

type Code = typeof AccessCode.source
export function codeStore() {
  const cells = new Map<string, Resource.SettlementCell<string>>()
  const staged = new Map<string, string>()
  let loads = 0
  const hooks = AccessCode.of({
    prepare: ({ grant, path, material }: Resource.Operation<Code> & { material: string }) =>
      Effect.sync(() => {
        staged.set(JSON.stringify([grant.id, path]), material)
        return "code-1"
      }),
    abandon: ({ grant, path }: Resource.Operation<Code>) =>
      Effect.sync(() => {
        staged.delete(JSON.stringify([grant.id, path]))
      }),
    settle: (op: Resource.Settlement<Code>) =>
      Effect.sync(() => {
        const key = JSON.stringify([op.provider, op.key])
        const preparation = JSON.stringify([op.grant.id, op.path])
        const next = Resource.orderedSettlement(cells.get(key), op, () => {
          loads++
          const material = staged.get(preparation)
          if (material === undefined) throw new Error("Missing material for " + op.key)
          return material
        })
        cells.set(key, next)
        if (op._tag === "Publish") staged.delete(preparation)
      }),
  })
  return { hooks, cells, staged, loads: () => loads }
}

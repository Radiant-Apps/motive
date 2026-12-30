import { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { AccessCode } from "./venue.js"

type Code = typeof AccessCode.source
export function codeStore() {
  const cells = new Map<string, Resource.SettlementCell<string>>()
  const staged = new Map<string, Map<string, string>>()
  let loads = 0
  const hooks = AccessCode.of({
    prepare: ({ grant, path, material }: Resource.Operation<Code> & { material: string }) =>
      Effect.sync(() => {
        const paths = staged.get(grant.id) ?? new Map<string, string>()
        paths.set(JSON.stringify(path), material)
        staged.set(grant.id, paths)
        return "code-1"
      }),
    abandon: ({ grant }: Resource.Operation<Code>) =>
      Effect.sync(() => {
        staged.delete(grant.id)
      }),
    settle: (op: Resource.Settlement<Code>) =>
      Effect.sync(() => {
        const key = JSON.stringify([op.provider, op.key])
        const paths = staged.get(op.grant.id)
        const path = JSON.stringify(op.path)
        const next = Resource.orderedSettlement(cells.get(key), op, () => {
          loads++
          const material = paths?.get(path)
          if (material === undefined) throw new Error("Missing material for " + op.key)
          return material
        })
        cells.set(key, next)
        if (op._tag === "Publish" && paths) {
          paths.delete(path)
          if (!paths.size) staged.delete(op.grant.id)
        }
      }),
  })
  return { hooks, cells, staged, loads: () => loads }
}

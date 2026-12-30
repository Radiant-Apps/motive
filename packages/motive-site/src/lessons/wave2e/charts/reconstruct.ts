import { Provenance, type StatechartEngine } from "@radiantops/motive"
import { Option } from "effect"

interface Position {
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
}
export interface IndexedStep extends Position {
  readonly provenance: StatechartEngine.Provenance
}
export type ChainLink =
  | { kind: "Step"; row: IndexedStep; hasCorrelation: boolean }
  | { kind: "PrunedAncestor"; target: Position; actionIndex: number }

const keyOf = ({ chartName, instanceId, seq }: Position) => JSON.stringify([chartName, instanceId, seq])

export function reconstructChain(rows: readonly IndexedStep[], start: Position) {
  const byKey = new Map(rows.map((row) => [keyOf(row), row]))
  const chain: ChainLink[] = []
  const visited = new Set<string>()
  let row = byKey.get(keyOf(start))
  while (row && !visited.has(keyOf(row))) {
    visited.add(keyOf(row))
    chain.push({
      kind: "Step",
      row,
      hasCorrelation: Option.isSome(Provenance.correlationOf(row.provenance)),
    })
    // On Cluster SQL, an Activity packet can end the walk here, even with every row retained.
    if (row.provenance._tag === "ExternalAdmission") break
    const { owner, seq, actionIndex } = row.provenance
    const target: Position = { ...owner, seq }
    row = byKey.get(keyOf(target))
    if (!row) chain.push({ kind: "PrunedAncestor", target, actionIndex })
  }
  return chain
}

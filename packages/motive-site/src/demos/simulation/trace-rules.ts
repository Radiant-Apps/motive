import type { Simulator } from "@radiantops/motive"
import { DoorChart } from "./simulation-door.js"

export function winningRules(entry: Simulator.TraceEntry) {
  const step = entry.step
  if (!step?.trace) return []
  const { nodes } = step.snapshot.program
  return step.trace.flatMap(({ winners }) =>
    winners.map(({ source, position, branch }) => {
      const path = nodes[source]!.path || DoorChart.name
      const rule = path + "#" + position
      return branch === undefined ? rule : rule + " branch " + branch
    }),
  )
}

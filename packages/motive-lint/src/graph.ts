import { issues, type Statechart } from "@radiantops/motive"
import type { ChartAdvisories, ChartAdvisory } from "./advisories.js"

export type { ChartAdvisories, ChartAdvisory }

export interface ChartFinding {
  readonly _tag: ChartAdvisory
  readonly path: string
  readonly detail: string
}

/** Inspect a complete machine, including imported states, placements and extensions.
 * Only selected advisories are reported. No guards or producers are evaluated. */
export function analyzeChart(
  chart: Statechart.AnyStatechart,
  options: ChartAdvisories = {},
): readonly ChartFinding[] {
  if (!(options.unsourcedListeners || options.shadowedHandlers || options.unconditionalSelfLoops)) return []
  // Reuse the 0.1.x graph walk so old and new callers agree on trigger identity and priority.
  return issues(chart, options).filter(
    (issue): issue is ChartFinding =>
      issue._tag === "ListenerMustHaveSource" ||
      issue._tag === "ShadowedHandler" ||
      issue._tag === "UnconditionalSelfLoop",
  )
}

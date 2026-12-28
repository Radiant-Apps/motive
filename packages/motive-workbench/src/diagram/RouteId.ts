import * as Layout from "@radiantops/motive-ui/Layout"
import type { DiagramEdge } from "./Measure.js"

/** The layout's ID for the route to one target. `target` indexes the edge's
 * targets, so it can differ from the number of a `match` branch. */
export const routeId = (edge: DiagramEdge, target: number) =>
  new Layout.SemanticId({ value: `branch:${target}:${edge.id.value}` })

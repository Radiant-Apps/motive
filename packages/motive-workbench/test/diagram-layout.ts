import * as Layout from "@radiantops/motive-ui/Layout"
import { Effect } from "effect"

/** Deterministic positions for renderer and scheduling tests. The Chromium
 * suite measures real ELK output, including ports, arrowheads and collisions. */
export function position(
  request: Layout.LayoutRequest,
  stamp: {
    readonly anatomySignature?: string
    readonly generation?: Layout.LayoutGeneration
  } = {},
) {
  const nodes: Layout.PositionedNode[] = []
  const labels: Layout.PositionedLabel[] = []
  function visit(node: Layout.LayoutNode) {
    const x = 20 + nodes.length * 32
    const y = 12 + nodes.length * 60
    const { width, height } = node.size
    nodes.push(
      new Layout.PositionedNode({ id: node.id, bounds: new Layout.Bounds({ x, y, width, height }) }),
    )
    for (const child of node.children) visit(child)
  }
  for (const root of request.roots) visit(root)
  const transitions = request.transitions.map((edge, i) => {
    const y = 1000 + i * 40
    const { width, height } = edge.label.size
    labels.push(
      new Layout.PositionedLabel({
        id: edge.label.id,
        bounds: new Layout.Bounds({ x: 220, y, width, height }),
      }),
    )
    return new Layout.RoutedTransition({
      transitionId: edge.id,
      junctions: [],
      sections: edge.branches.map(
        (branch, j) =>
          new Layout.RoutedSection({
            id: branch.id,
            branchId: branch.id,
            order: j,
            terminal: true,
            start: new Layout.Point({ x: 50, y }),
            // Each branch ends at its own point, so a test can tell the arrows apart.
            end: new Layout.Point({ x: 180, y: y + j * 8 }),
            bends: [],
          }),
      ),
    })
  })
  return new Layout.LayoutResult({
    generation: stamp.generation ?? request.generation,
    anatomySignature: stamp.anatomySignature ?? request.anatomySignature,
    decision: new Layout.LayoutDecision({ direction: "down", tier: "downTieBreak" }),
    contentSize: new Layout.Size({ width: 900, height: 1600 }),
    nodes,
    ports: [],
    labels,
    transitions,
  })
}

export function layoutService(layout: Layout.Service["layout"]) {
  return Layout.Layout.of({ layout, dispose: Effect.succeed(new Layout.LayoutDisposed({})) })
}

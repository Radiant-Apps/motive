/** Remove the small steps ELK leaves beside a node when two ports almost line up. */
import * as Layout from "@radiantops/motive-ui/Layout"

/** A shorter step reads as a kink, not as a change of direction. */
const kink = 12
/** Leave a rounded corner and an arrowhead clear at each end of a side. */
const corner = 16
const portGap = 14

export interface PortEnd {
  readonly portId: string
  readonly bounds: Layout.Bounds
}

export interface StraightenInput {
  readonly points: ReadonlyArray<Layout.Point>
  readonly source: PortEnd | undefined
  readonly target: PortEnd | undefined
  readonly label: Layout.Bounds | undefined
}

type Axis = "x" | "y"
const across = (axis: Axis): Axis => (axis === "x" ? "y" : "x")
const at = (point: Layout.Point, axis: Axis, value: number) =>
  new Layout.Point(axis === "x" ? { x: value, y: point.y } : { x: point.x, y: value })

function runsAlong(a: Layout.Point, b: Layout.Point): Axis | undefined {
  if (a.y === b.y && a.x !== b.x) return "x"
  if (a.x === b.x && a.y !== b.y) return "y"
  return undefined
}

/** Slide the last port sideways when only a kink separates it from the wire.
 * Returns the shorter route, or nothing if the port has no room to move. */
function slideEnd(
  points: ReadonlyArray<Layout.Point>,
  end: PortEnd,
  label: Layout.Bounds | undefined,
  ports: Map<string, Layout.Point>,
  siblings: ReadonlyArray<string>,
): ReadonlyArray<Layout.Point> | undefined {
  const [before, step, bend, tip] = points.slice(-4)
  if (!before || !step || !bend || !tip) return undefined
  const flow = runsAlong(bend, tip)
  if (!flow || runsAlong(before, step) !== flow) return undefined
  const side = across(flow)
  if (runsAlong(step, bend) !== side) return undefined
  // Both legs must travel the same way. A hairpin is a deliberate return.
  if ((step[flow] - before[flow]) * (tip[flow] - bend[flow]) <= 0) return undefined
  const delta = step[side] - tip[side]
  if (Math.abs(delta) >= kink) return undefined
  const port = ports.get(end.portId)
  if (!port) return undefined
  const { bounds } = end
  const extent = side === "x" ? bounds.width : bounds.height
  const next = port[side] + delta
  if (next < bounds[side] + corner || next > bounds[side] + extent - corner) return undefined
  for (const id of siblings) {
    const other = ports.get(id)
    if (!other || id === end.portId || Math.abs(other[flow] - port[flow]) > 2) continue
    if (Math.abs(other[side] - next) < portGap) return undefined
  }
  // The label is centered on its own leg, which must therefore stay put.
  if (label) {
    const length = flow === "x" ? label.width : label.height
    const middle = label[flow] + length / 2
    if (middle > Math.min(bend[flow], tip[flow]) && middle < Math.max(bend[flow], tip[flow]))
      return undefined
  }
  ports.set(end.portId, at(port, side, next))
  return [...points.slice(0, -3), at(tip, side, step[side])]
}

/** Visit routes in authored order, so the same request always settles the same way. */
export function straighten(
  routes: ReadonlyArray<StraightenInput>,
  ports: Map<string, Layout.Point>,
  siblings: (portId: string) => ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<Layout.Point>> {
  return routes.map(({ points, source, target, label }) => {
    let route = points
    if (target) route = slideEnd(route, target, label, ports, siblings(target.portId)) ?? route
    if (source) {
      const back = slideEnd(route.toReversed(), source, label, ports, siblings(source.portId))
      if (back) route = back.toReversed()
    }
    return route
  })
}

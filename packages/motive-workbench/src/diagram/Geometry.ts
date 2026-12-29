import { semanticId } from "@radiantops/motive-ui/DiagramModel"
import * as Layout from "@radiantops/motive-ui/Layout"
import type * as ReadModel from "@radiantops/motive-ui/ReadModel"
import type { Point } from "./Camera.js"
import { glyphPitch, ownership } from "./Ownership.js"
import { routeId } from "./RouteId.js"
import { initialId, labelId, reentryId, type DiagramAnatomy, type DiagramEdge } from "./Measure.js"

type Polyline = { readonly start: Point; readonly bends: readonly Point[]; readonly end: Point }

const xy = (p: Point) => `${p.x} ${p.y}`

function tangent(a: Point, b: Point) {
  const x = b.x - a.x
  const y = b.y - a.y
  const length = Math.hypot(x, y)
  if (length === 0) throw new RangeError("Empty route segment")
  return { x: x / length, y: y / length, length }
}

function offset(origin: Point, direction: Point, along: number, across = 0): Point {
  return {
    x: origin.x + direction.x * along - direction.y * across,
    y: origin.y + direction.y * along + direction.x * across,
  }
}

export function terminalTangent(section: Polyline): Point {
  const { start, bends, end } = section
  const last = bends.findLast((p) => p.x !== end.x || p.y !== end.y) ?? start
  const { x, y } = tangent(last, end)
  return { x, y }
}

/** True circular arcs. Limiting each adjacent corner to half the segment
 * also covers short doglegs with opposite turns and repeated ELK points. */
export function routePath(section: Polyline, radius = 5): string {
  return roundedPath(section, radius, false)
}

export function morphPath(section: Polyline) {
  return roundedPath(section, 5, true)
}

function roundedPath(section: Polyline, radius: number, morph: boolean) {
  const points = [section.start, ...section.bends, section.end].filter((point, i, all) => {
    const prev = all[i - 1]
    return !prev || prev.x !== point.x || prev.y !== point.y
  })
  let path = `M${xy(section.start)}`
  for (const [i, point] of points.entries()) {
    const before = points[i - 1]
    const after = points[i + 1]
    if (!before || !after) continue
    const incoming = tangent(before, point)
    const outgoing = tangent(point, after)
    const cross = incoming.x * outgoing.y - incoming.y * outgoing.x
    const r = Math.min(radius, 5, incoming.length / 2, outgoing.length / 2)
    if (cross === 0 || (morph && Math.abs(cross) < 1e-6) || r <= 0) {
      path += ` L${xy(point)}`
    } else if (morph && Math.abs(cross) < 0.99999) {
      // An interpolated elbow can be oblique. Keep the curve tangent to
      // both legs as it straightens, even at a very shallow angle.
      path += ` L${xy(offset(point, incoming, -r))} Q${xy(point)} ${xy(offset(point, outgoing, r))}`
    } else {
      path += ` L${xy(offset(point, incoming, -r))} A${r} ${r} 0 0 ${cross > 0 ? 1 : 0} ${xy(offset(point, outgoing, r))}`
    }
  }
  return `${path} L${xy(section.end)}`
}

/** Orient by the raw final segment, independent of corner smoothing. */
export function arrowPath(section: Polyline, length = 9): string {
  const direction = terminalTangent(section)
  const left = offset(section.end, direction, -length, length * 0.42)
  const notch = offset(section.end, direction, -length * 0.76)
  const right = offset(section.end, direction, -length, -length * 0.42)
  return `M${xy(left)} L${xy(section.end)} L${xy(right)} L${xy(notch)} Z`
}

/** Stop the stroke inside the arrowhead. A heavy line drawn all the way to
 * the target would square off the tip and show past the node's border. */
export function clearArrow(section: Polyline): Polyline {
  const last =
    section.bends.findLast((p) => p.x !== section.end.x || p.y !== section.end.y) ?? section.start
  const { x, y, length } = tangent(last, section.end)
  return { ...section, end: offset(section.end, { x, y }, -Math.min(6, length / 2)) }
}

export function tickAt(point: Point, section: Polyline): string {
  const direction = terminalTangent(section)
  return `M${xy(offset(point, direction, 0, -5))} L${xy(offset(point, direction, 0, 5))}`
}

/** The title band above every container's body. */
export const headerHeight = 32

export interface HeaderRun {
  readonly x: number
  readonly width: number
  readonly insetStart?: boolean
  readonly insetEnd?: boolean
}

/** A nested route may pass through the 32px inset ELK reserves above
 * children. Subtract those crossings before placing the title and badges. */
function headerRuns(
  bounds: Layout.Bounds,
  routes: readonly SceneRoute[],
  extraBlocked: readonly (readonly [number, number])[] = [],
): HeaderRun[] {
  const lo = bounds.x + 10
  const hi = bounds.x + bounds.width - 10
  // A route ending on the border never enters the title band.
  const top = bounds.y + 1
  const bottom = bounds.y + headerHeight
  const blocked: Array<[number, number]> = []
  for (const [start, end] of extraBlocked) {
    const s = Math.max(lo, start)
    const e = Math.min(hi, end)
    if (s < e) blocked.push([s, e])
  }
  function exclude(x1: number, y1: number, x2: number, y2: number) {
    if (Math.min(y1, y2) > bottom || Math.max(y1, y2) < top) return
    const start = Math.max(lo, Math.min(x1, x2) - 6)
    const end = Math.min(hi, Math.max(x1, x2) + 6)
    if (start < end) blocked.push([start, end])
  }
  for (const { sections, label } of routes) {
    // A label starting at the body boundary leaves the title above it free.
    // Its incoming stroke still needs the full screen-space clearance.
    if (label && label.y < bottom) exclude(label.x, label.y, label.x + label.width, label.y + label.height)
    for (const { section } of sections) {
      let prev = section.start
      for (const point of [...section.bends, section.end]) {
        exclude(prev.x, prev.y, point.x, point.y)
        prev = point
      }
    }
  }
  const free: HeaderRun[] = []
  let cursor = lo
  for (const [start, end] of blocked.sort(([a], [b]) => a - b)) {
    if (start > cursor)
      free.push({ x: cursor, width: start - cursor, insetStart: cursor > lo, insetEnd: true })
    cursor = Math.max(cursor, end)
  }
  if (cursor < hi) free.push({ x: cursor, width: hi - cursor, insetStart: cursor > lo })
  return free
}

/** Choose the title run first. Prefer the leading run, but leave enough
 * room for both trailing marks, even when two different routes split them.
 * Route strokes do not scale with the camera. Grow the six-unit inset
 * computed above to keep six screen pixels clear at smaller scales. */
export function placeHeader(free: readonly HeaderRun[], preferred: number, zoom = 1) {
  const clearance = Math.max(0, 6 / zoom - 6)
  const runs = free.map(({ x, width, insetStart, insetEnd }) => {
    // At the far zoom stop still keep a run for even the narrowest title.
    const inset = Math.min(clearance, width / 4)
    const start = insetStart ? inset : 0
    return { x: x + start, width: width - start - (insetEnd ? inset : 0) }
  })
  const markerWidth = 22
  const countWidth = 38
  const gap = 6
  let best: { title: HeaderRun; count?: HeaderRun; marker?: number } | undefined
  let score = -1
  for (const title of runs) {
    // Try a compact pair at the trailing edge, then split it across runs.
    // If there isn't space, keep the title even on a very narrow lane.
    for (const marker of [...runs.toReversed(), undefined]) {
      const room = (run: HeaderRun) => run.width - (run === marker ? markerWidth : 0)
      if (marker && room(marker) < 0) continue
      const count =
        runs.findLast((run) => room(run) >= countWidth + (run === title ? preferred + gap : 0)) ??
        (room(title) >= countWidth + gap + 32 ? title : undefined)
      const shared = title === marker || title === count
      const width = room(title) - (title === count ? countWidth : 0) - (shared ? gap : 0)
      if (width <= 0) continue
      // Keep the status at the trailing edge. A slightly tighter title is
      // preferable to a marker beside the incoming initial arrow.
      const trailing = marker === runs.at(-1)
      const rank =
        Math.min(1, width / preferred) +
        (marker ? 2 : 0) +
        (count ? 2 : 0) +
        (width >= 32 ? 5 : 0) +
        (width >= preferred * 0.75 ? 1.5 : 0) +
        (trailing ? 1 : 0)
      if (rank <= score) continue
      score = rank
      best = {
        title: { x: title.x, width },
        ...(marker && { marker: marker.x + marker.width - markerWidth / 2 }),
        ...(count && { count: { x: count.x + room(count) - countWidth, width: countWidth } }),
      }
    }
  }
  return best
}

export interface SceneState {
  readonly header: readonly HeaderRun[]
  readonly id: string
  readonly state: ReadModel.StateFact
  readonly bounds: Layout.Bounds
  readonly initial?: Layout.Bounds
  readonly stays: readonly SceneRoute[]
}

export interface SceneRoute {
  readonly edge: DiagramEdge
  readonly label?: Layout.Bounds
  readonly sections: readonly {
    readonly path: string
    readonly arrow?: string
    readonly tick?: string
    readonly outside: boolean
    /** The index of the edge's target that this section leads to. */
    readonly target: number
    readonly section: Layout.RoutedSection
  }[]
  readonly junctions: readonly {
    readonly point: Point
    /** The targets whose sections pass through this point. */
    readonly targets: readonly number[]
  }[]
}

export interface DiagramScene {
  readonly chartName: string
  readonly size: Layout.Size
  readonly states: readonly SceneState[]
  readonly routes: readonly SceneRoute[]
}

function required<T>(map: ReadonlyMap<string, T>, key: string): T {
  const value = map.get(key)
  if (value === undefined) throw new RangeError(`Missing diagram geometry for ${key}`)
  return value
}

function passes({ start, bends, end }: Polyline, p: Point) {
  const points = [start, ...bends, end]
  return points.some((b, i) => {
    const a = points[i - 1] ?? b
    const between = (lo: number, hi: number, v: number) =>
      v >= Math.min(lo, hi) - 0.5 && v <= Math.max(lo, hi) + 0.5
    return between(a.x, b.x, p.x) && between(a.y, b.y, p.y)
  })
}

function dockHeaderStays(
  bounds: Layout.Bounds,
  state: ReadModel.StateFact,
  routes: readonly SceneRoute[],
  stateStays: readonly SceneRoute[],
): { readonly header: readonly HeaderRun[]; readonly stays: readonly SceneRoute[] } {
  if (!state.children.length) return { header: [], stays: stateStays }
  const baseHeader = headerRuns(bounds, routes)
  if (!stateStays.length) return { header: baseHeader, stays: stateStays }
  const titleNeed =
    Math.max(48, state.identity.id.length * 10 + 30) + ownership(state).length * glyphPitch * 1.5
  const markerSlot = 40
  const dockedBoxes: Array<readonly [number, number]> = []
  let rightEdge = bounds.x + bounds.width - 10 - markerSlot
  const nextStays = stateStays.map((stay) => {
    if (!stay.label) return stay
    const w = stay.label.width
    const x = rightEdge - w
    const fits = baseHeader.some(
      (run) => run.x <= x && run.x + run.width >= x + w && x - run.x >= titleNeed,
    )
    if (!fits) return stay
    dockedBoxes.push([x - 4, x + w + 4])
    rightEdge = x - 6
    return {
      ...stay,
      label: new Layout.Bounds({ x, y: bounds.y + 4, width: w, height: 24 }),
    }
  })
  if (!dockedBoxes.length) return { header: baseHeader, stays: stateStays }
  return {
    header: headerRuns(bounds, routes, dockedBoxes),
    stays: nextStays,
  }
}

/** One immutable geometry pass per accepted result. Painting and camera changes
 * reuse these paths, root-coordinate boxes and semantic identities. */
export function projectScene(
  anatomy: DiagramAnatomy,
  layout: Layout.LayoutResult,
  generation?: number,
): DiagramScene {
  if (
    layout.anatomySignature !== anatomy.signature ||
    (generation !== undefined && generation !== layout.generation.value)
  )
    throw new RangeError("Stale diagram layout")
  const nodes = new Map(layout.nodes.map((node) => [node.id.value, node.bounds]))
  const ports = new Map(layout.ports.map((port) => [port.id.value, port.point]))
  const labels = new Map(layout.labels.map((label) => [label.id.value, label.bounds]))
  const transitions = new Map(layout.transitions.map((t) => [t.transitionId.value, t]))
  const stays = new Map<string, SceneRoute[]>()
  const routes: SceneRoute[] = []
  for (const edge of anatomy.edges) {
    const route = required(transitions, edge.id.value)
    const reentry = ports.get(reentryId(edge).value)
    // A leaf returning to itself already ends in an arrowhead at that border.
    const loop = edge.targets.every((target) => target.value === edge.owner.value)
    const sections = route.sections.map((section, i) => {
      const outside = edge.kind === "reentry" && i === 0
      return {
        section,
        outside,
        target: edge.targets.findIndex((_, n) => routeId(edge, n).value === section.branchId.value),
        path: routePath(section.terminal ? clearArrow(section) : section),
        ...(section.terminal && { arrow: arrowPath(section) }),
        ...(outside && !loop && { tick: tickAt(reentry ?? section.end, section) }),
      }
    })
    const projected = {
      edge,
      sections,
      junctions: route.junctions.map(({ point }) => ({
        point,
        targets: sections.flatMap(({ section, target }) => (passes(section, point) ? [target] : [])),
      })),
      ...(edge.kind !== "initial" && { label: required(labels, labelId(edge.id).value) }),
    }
    if (edge.kind === "stay") {
      const list = stays.get(edge.owner.value) ?? []
      list.push(projected)
      stays.set(edge.owner.value, list)
    } else routes.push(projected)
  }
  const states = anatomy.index.statesInDocumentOrder.map((state) => {
    const id = semanticId(state).value
    const bounds = required(nodes, id)
    const docked = dockHeaderStays(bounds, state, routes, stays.get(id) ?? [])
    return {
      id,
      state,
      bounds,
      header: docked.header,
      stays: docked.stays,
      ...(state.anatomy.initialPaths.length > 0 && {
        initial: required(nodes, initialId(state.identity.path).value),
      }),
    }
  })
  return { chartName: anatomy.index.chartName, size: layout.contentSize, states, routes }
}

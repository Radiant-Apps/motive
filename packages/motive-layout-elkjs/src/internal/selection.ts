import * as Layout from "@radiantops/motive-ui/Layout"
import type { CandidateLayout } from "./translate.js"

const epsilon = 1e-7
const materialFitRatio = 1.1

export const layoutCandidates: ReadonlyArray<Layout.LayoutCandidate> = ["right", "down"]

export interface CandidateMetrics {
  readonly invalid: boolean
  readonly nonOrthogonal: number
  readonly containmentFailures: number
  readonly labelCollisions: number
  readonly crossings: number
  readonly grossRoutes: number
  readonly fit: number
  readonly bends: number
  readonly routeExcess: number
  readonly routes: ReadonlyArray<RouteMetric>
}

export interface RouteMetric {
  readonly transitionId: string
  readonly branchId: string
  readonly routedLength: number
  readonly minimumLength: number
  readonly excess: number
  readonly gross: boolean
}

interface Segment {
  readonly routeId: string
  readonly start: Layout.Point
  readonly end: Layout.Point
}

const routeId = (transition: Layout.RoutedTransition, section: Layout.RoutedSection) =>
  JSON.stringify([transition.transitionId.value, section.branchId.value])

const segments = (result: CandidateLayout): ReadonlyArray<Segment> => {
  const lines: Array<Segment> = []
  for (const transition of result.transitions) {
    for (const section of transition.sections) {
      const id = routeId(transition, section)
      let start = section.start
      for (const end of [...section.bends, section.end]) {
        lines.push({ routeId: id, start, end })
        start = end
      }
    }
  }
  return lines
}

const finiteDifference = (end: number, start: number): number => {
  const difference = end - start
  if (!Number.isFinite(difference)) throw new Error("Layout segment difference must be finite")
  return difference
}

const properIntersection = (left: Segment, right: Segment): boolean => {
  const leftX = finiteDifference(left.end.x, left.start.x)
  const leftY = finiteDifference(left.end.y, left.start.y)
  const rightX = finiteDifference(right.end.x, right.start.x)
  const rightY = finiteDifference(right.end.y, right.start.y)
  const denominator = leftX * rightY - leftY * rightX
  if (Math.abs(denominator) <= epsilon) return false
  const deltaX = finiteDifference(right.start.x, left.start.x)
  const deltaY = finiteDifference(right.start.y, left.start.y)
  const leftPosition = (deltaX * rightY - deltaY * rightX) / denominator
  const rightPosition = (deltaX * leftY - deltaY * leftX) / denominator
  return (
    leftPosition > epsilon &&
    leftPosition < 1 - epsilon &&
    rightPosition > epsilon &&
    rightPosition < 1 - epsilon
  )
}

const crossingCount = (values: ReadonlyArray<Segment>): number => {
  let count = 0
  for (const [leftIndex, left] of values.entries()) {
    for (let rightIndex = leftIndex + 1; rightIndex < values.length; rightIndex++) {
      const right = values[rightIndex]
      if (right !== undefined && left.routeId !== right.routeId && properIntersection(left, right)) count++
    }
  }
  return count
}

const contains = (parent: Layout.Bounds, child: Layout.Bounds): boolean =>
  child.x >= parent.x - epsilon &&
  child.y >= parent.y - epsilon &&
  child.x + child.width <= parent.x + parent.width + epsilon &&
  child.y + child.height <= parent.y + parent.height + epsilon

const containmentFailureCount = (request: Layout.LayoutRequest, result: CandidateLayout): number => {
  const bounds = new Map(result.nodes.map((node) => [node.id.value, node.bounds]))
  let failures = 0
  const visit = (node: Layout.LayoutNode): void => {
    if (node.parentId !== undefined) {
      const parent = bounds.get(node.parentId.value)
      const child = bounds.get(node.id.value)
      if (parent === undefined || child === undefined || !contains(parent, child)) failures++
    }
    node.children.forEach(visit)
  }
  request.roots.forEach(visit)
  return failures
}

const overlaps = (left: Layout.Bounds, right: Layout.Bounds): boolean =>
  Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x) > epsilon &&
  Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y) > epsilon

const labelCollisionCount = (result: CandidateLayout): number => {
  let count = 0
  for (const [leftIndex, left] of result.labels.entries()) {
    for (let rightIndex = leftIndex + 1; rightIndex < result.labels.length; rightIndex++) {
      const right = result.labels[rightIndex]
      if (right !== undefined && overlaps(left.bounds, right.bounds)) count++
    }
  }
  return count
}

export const bendCount = (result: CandidateLayout): number =>
  result.transitions.reduce(
    (total, transition) =>
      total + transition.sections.reduce((count, section) => count + section.bends.length, 0),
    0,
  )

export const fittedScale = (request: Layout.LayoutRequest, result: CandidateLayout): number => {
  const width = request.viewport.width - request.viewport.padding * 2
  const height = request.viewport.height - request.viewport.padding * 2
  return width > 0 && height > 0
    ? Math.min(width / result.contentSize.width, height / result.contentSize.height)
    : 0
}

const routeMetrics = (
  result: CandidateLayout,
): {
  readonly grossRoutes: number
  readonly routeExcess: number
  readonly routes: ReadonlyArray<RouteMetric>
} => {
  const routes = new Map<
    string,
    {
      readonly transitionId: string
      readonly branchId: string
      readonly sections: Array<Layout.RoutedSection>
    }
  >()
  for (const transition of result.transitions) {
    for (const section of transition.sections) {
      const key = routeId(transition, section)
      const route = routes.get(key) ?? {
        transitionId: transition.transitionId.value,
        branchId: section.branchId.value,
        sections: [],
      }
      route.sections.push(section)
      routes.set(key, route)
    }
  }
  let grossRoutes = 0
  let routeExcess = 0
  const routeReports: Array<RouteMetric> = []
  for (const value of routes.values()) {
    const route = [...value.sections].sort((left, right) => left.order - right.order)
    let routedLength = 0
    for (const section of route) {
      let start = section.start
      for (const end of [...section.bends, section.end]) {
        routedLength +=
          Math.abs(finiteDifference(end.x, start.x)) + Math.abs(finiteDifference(end.y, start.y))
        start = end
      }
    }
    const first = route[0]
    const last = route.at(-1)
    if (first === undefined || last === undefined) continue
    const minimumLength =
      Math.abs(finiteDifference(last.end.x, first.start.x)) +
      Math.abs(finiteDifference(last.end.y, first.start.y))
    const excess = Math.max(0, routedLength - minimumLength)
    const gross = excess > minimumLength + epsilon && excess > 128 + epsilon
    routeExcess += excess
    if (gross) grossRoutes++
    routeReports.push({
      transitionId: value.transitionId,
      branchId: value.branchId,
      routedLength,
      minimumLength,
      excess,
      gross,
    })
  }
  return { grossRoutes, routeExcess, routes: routeReports }
}

export const measureCandidate = (
  request: Layout.LayoutRequest,
  result: CandidateLayout,
): CandidateMetrics => {
  const lines = segments(result)
  const nonOrthogonal = lines.filter(
    ({ start, end }) => Math.abs(end.x - start.x) > epsilon && Math.abs(end.y - start.y) > epsilon,
  ).length
  const containmentFailures = containmentFailureCount(request, result)
  const labelCollisions = labelCollisionCount(result)
  const route = routeMetrics(result)
  return {
    invalid: nonOrthogonal > 0 || containmentFailures > 0 || labelCollisions > 0,
    nonOrthogonal,
    containmentFailures,
    labelCollisions,
    crossings: crossingCount(lines),
    grossRoutes: route.grossRoutes,
    fit: fittedScale(request, result),
    bends: bendCount(result),
    routeExcess: route.routeExcess,
    routes: route.routes,
  }
}

const differs = (left: number, right: number): boolean =>
  Math.abs(left - right) > Math.max(Math.abs(left), Math.abs(right), 1) * 1e-9

const materiallyBetterFit = (left: number, right: number): boolean => {
  const larger = Math.max(left, right)
  const smaller = Math.min(left, right)
  return smaller <= epsilon ? larger > epsilon : larger >= smaller * materialFitRatio
}

const rankedPair = (
  left: { readonly result: CandidateLayout; readonly metrics: CandidateMetrics },
  right: { readonly result: CandidateLayout; readonly metrics: CandidateMetrics },
): { readonly winner: CandidateLayout; readonly tier: Layout.LayoutDecisionTier } => {
  if (left.metrics.invalid !== right.metrics.invalid)
    return { winner: left.metrics.invalid ? right.result : left.result, tier: "admission" }
  if (left.metrics.invalid && left.metrics.nonOrthogonal !== right.metrics.nonOrthogonal)
    return {
      winner: left.metrics.nonOrthogonal < right.metrics.nonOrthogonal ? left.result : right.result,
      tier: "nonOrthogonal",
    }
  if (left.metrics.crossings !== right.metrics.crossings)
    return {
      winner: left.metrics.crossings < right.metrics.crossings ? left.result : right.result,
      tier: "crossings",
    }
  if (
    differs(left.metrics.fit, right.metrics.fit) &&
    materiallyBetterFit(left.metrics.fit, right.metrics.fit)
  )
    return {
      winner: left.metrics.fit > right.metrics.fit ? left.result : right.result,
      tier: "materialFit",
    }
  if (left.metrics.grossRoutes !== right.metrics.grossRoutes)
    return {
      winner: left.metrics.grossRoutes < right.metrics.grossRoutes ? left.result : right.result,
      tier: "grossRoutes",
    }
  if (differs(left.metrics.fit, right.metrics.fit))
    return {
      winner: left.metrics.fit > right.metrics.fit ? left.result : right.result,
      tier: "fit",
    }
  if (left.metrics.bends !== right.metrics.bends)
    return {
      winner: left.metrics.bends < right.metrics.bends ? left.result : right.result,
      tier: "bends",
    }
  if (differs(left.metrics.routeExcess, right.metrics.routeExcess))
    return {
      winner: left.metrics.routeExcess < right.metrics.routeExcess ? left.result : right.result,
      tier: "routeExcess",
    }
  return {
    winner: left.result.candidate === "down" ? left.result : right.result,
    tier: "downTieBreak",
  }
}

export const chooseCandidate = (
  request: Layout.LayoutRequest,
  results: ReadonlyArray<CandidateLayout>,
): Layout.LayoutResult => {
  const [left, right] = results
  if (results.length !== 2 || left === undefined || right === undefined)
    throw new Error(`Expected two layout candidates, received ${results.length}`)
  const selected = rankedPair(
    { result: left, metrics: measureCandidate(request, left) },
    { result: right, metrics: measureCandidate(request, right) },
  )
  return new Layout.LayoutResult({
    generation: selected.winner.generation,
    anatomySignature: selected.winner.anatomySignature,
    decision: new Layout.LayoutDecision({
      direction: selected.winner.candidate,
      tier: selected.tier,
    }),
    contentSize: selected.winner.contentSize,
    nodes: selected.winner.nodes,
    ports: selected.winner.ports,
    labels: selected.winner.labels,
    transitions: selected.winner.transitions,
  })
}

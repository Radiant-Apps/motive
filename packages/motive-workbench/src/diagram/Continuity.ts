import type { Point } from "./Camera.js"
import type { DiagramScene, SceneRoute, SceneState } from "./Geometry.js"

function unique<A>(items: readonly A[], key: (item: A) => string | undefined) {
  const index = new Map<string, A | undefined>()
  for (const item of items) {
    const name = key(item)
    if (name !== undefined) index.set(name, index.has(name) ? undefined : item)
  }
  return index
}

const name = (node: SceneState) => node.state.identity.id
const isRoot = (node: SceneState) => node.state.parentPath === undefined
const routes = (scene: DiagramScene) => [...scene.routes, ...scene.states.flatMap((s) => s.stays)]

/** Map destination objects back to their source. Count names in the entire
 * scene, so an exact match cannot make another ambiguous name look unique. */
export function matchScenes(before: DiagramScene, after: DiagramScene) {
  const states = new Map<SceneState, SceneState>()
  const ids = new Map(before.states.map((s) => [s.id, s]))
  const oldNames = unique(before.states, name)
  const newNames = unique(after.states, name)
  const endpoints = new Map<string, string>()
  // All charts use the same empty root path. Descendant ids are local to
  // that root too, so even identically named children cannot bridge charts.
  const root = before.states.find(isRoot)
  const nextRoot = after.states.find(isRoot)
  const sameRoot = root && nextRoot && name(root) === name(nextRoot)
  for (const node of sameRoot ? after.states : []) {
    const prior =
      ids.get(node.id) ?? (newNames.get(name(node)) === node ? oldNames.get(name(node)) : undefined)
    if (!prior || isRoot(prior) !== isRoot(node)) continue
    states.set(node, prior)
    endpoints.set(prior.id, node.id)
    endpoints.set("initial:" + prior.state.identity.path, "initial:" + node.state.identity.path)
  }

  // A rule slot can be reused or redirected. Even when both ends survive,
  // crossing a new container boundary calls for a fresh wire. Siblings
  // wrapped together still share a parent and keep their wire.
  function parents(scene: DiagramScene) {
    const index = new Map<string, string>()
    for (const { id, state } of scene.states) {
      if (state.parentPath !== undefined) index.set(id, "state:" + state.parentPath)
      index.set("initial:" + state.identity.path, id)
    }
    return index
  }
  const oldParents = parents(before)
  const newParents = parents(after)
  function signature(
    { edge }: SceneRoute,
    index: Map<string, string>,
    translate: (id: string) => string | undefined,
  ) {
    const ids = [edge.owner, ...edge.targets].map((id) => id.value)
    const ends = ids.map(translate)
    if (ends.includes(undefined)) return
    const containers = ids.map((id) => index.get(id))
    const boundary = containers.every((value) => value === containers[0])
      ? []
      : containers.map((id) => (id === undefined ? null : translate(id)))
    if (!boundary.includes(undefined)) return JSON.stringify([edge.kind, edge.label, ends, boundary])
  }
  const source = (route: SceneRoute) => signature(route, oldParents, (id) => endpoints.get(id))
  const target = (route: SceneRoute) => signature(route, newParents, (id) => id)
  const oldRoutes = routes(before)
  const newRoutes = routes(after)
  const byId = new Map(oldRoutes.map((r) => [r.edge.id.value, r]))
  const claimed = new Set<SceneRoute>()
  const originals = unique(oldRoutes, source)
  const destinations = unique(newRoutes, target)
  const transitions = new Map<SceneRoute, SceneRoute>()
  for (const route of newRoutes) {
    const exact = byId.get(route.edge.id.value)
    if (exact && source(exact) === target(route)) {
      transitions.set(route, exact)
      claimed.add(exact)
    }
  }
  for (const route of newRoutes) {
    if (transitions.has(route)) continue
    const key = target(route)
    if (!key) continue
    const prior = destinations.get(key) === route ? originals.get(key) : undefined
    if (prior && !claimed.has(prior)) transitions.set(route, prior)
  }
  const kept = new Set([...states.values(), ...transitions.values()])
  const removed = new Set<string>()
  for (const node of before.states) if (!kept.has(node)) removed.add(node.id)
  for (const route of oldRoutes) if (!kept.has(route)) removed.add(route.edge.id.value)
  // A lone root is the whole picture. Otherwise require a quarter of the
  // larger chart's descendants to survive in either direction.
  const total = Math.max(before.states.length, after.states.length) - 1
  const atomic = before.states.length === 1 || after.states.length === 1
  const dissolve = !sameRoot || (!atomic && (states.size - 1) * 4 < total)
  return { states, transitions, removed, dissolve }
}

export interface MovingPoint extends Point {
  readonly vx?: number
  readonly vy?: number
}

function measure(points: readonly MovingPoint[]) {
  const distances = [0]
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    length += Math.hypot(b.x - a.x, b.y - a.y)
    distances.push(length)
  }
  return distances.map((d) => (length ? d / length : 0))
}

function sample(
  points: readonly MovingPoint[],
  distances: readonly number[],
  fractions: readonly number[],
) {
  let i = 1
  return fractions.map((t) => {
    if (t === 0 || points.length === 1) return points[0]!
    if (t === 1) return points[points.length - 1]!
    while (i < distances.length - 1 && distances[i]! < t) i++
    const a = points[i - 1]!
    const b = points[i]!
    const u = (t - distances[i - 1]!) / (distances[i]! - distances[i - 1]! || 1)
    const mix = (x = 0, y = 0) => x + (y - x) * u
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), vx: mix(a.vx, b.vx), vy: mix(a.vy, b.vy) }
  })
}

/** Split at both sets of elbows as well as regular arc-length intervals.
 * Uniform samples alone would cut across corners on the first/last frame. */
export function resamplePair(source: readonly MovingPoint[], to: readonly Point[]) {
  const from = source.filter((p, i) => i === 0 || source[i - 1]?.x !== p.x || source[i - 1]?.y !== p.y)
  const a = measure(from)
  const b = measure(to)
  const steps = Array.from({ length: 16 }, (_, i) => i / 15)
  // Retargeting must not keep accumulating subdivisions on straight legs.
  const bends = a.filter((_, i) => {
    const p = from[i - 1],
      q = from[i]!,
      r = from[i + 1]
    return p && r && Math.abs((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x)) > 1e-6
  })
  const fractions = [...new Set([...steps, ...b, ...bends])].sort((x, y) => x - y)
  const start = sample(from, a, fractions)
  const end = sample(to, b, fractions)
  return start.map((point, i) => ({ from: point, to: end[i]!, fraction: fractions[i]! }))
}

interface Box extends MovingPoint {
  readonly width: number
  readonly height: number
  readonly vw?: number
  readonly vh?: number
}

type Section = SceneRoute["sections"][number]
export interface Pose {
  readonly chartOpacity: number
  readonly exitOpacity: number
  readonly fold?: {
    readonly expansion: number
    readonly leaf: SceneState
    readonly container: SceneState
  }
  readonly boxes: Map<Box, Box>
  readonly points: Map<Point, MovingPoint>
  readonly lines: Map<Section, readonly MovingPoint[]>
  readonly entering: Map<string, number>
  readonly ink: Map<string, number>
}

export const morphDuration = 460
export const morphOmega = 14.5
const exitEnd = 120
const childStart = 70
const childEnd = 300
const wireStart = 170
const wireEnd = 410
export const crossover = 130
const dissolveDuration = 320
const tailStart = 0.78

function ramp(ms: number, start: number, end: number) {
  return Math.max(0, Math.min(1, (ms - start) / (end - start)))
}

function easeOutCubic(u: number) {
  return 1 - (1 - u) ** 3
}

/** Smooth C1-continuous window: 1.0 over the first 78% of the flight (pure
 * critically damped spring with exact physical velocity handoff), then
 * smoothly tapers the final ~1% residual to exact rest at the deadline. */
function landingEnvelope(ms: number, total: number) {
  const u = Math.max(0, Math.min(1, ms / total))
  if (u <= tailStart) return { w: 1, dwDt: 0 }
  if (u >= 1) return { w: 0, dwDt: 0 }
  const span = 1 - tailStart
  const s = (u - tailStart) / span
  const w = 1 - s * s * (3 - 2 * s)
  const dwDs = -6 * s * (1 - s)
  const dwDt = dwDs / (span * (total / 1000))
  return { w, dwDt }
}

/** Evaluate one degree of freedom on the authored critically damped spring
 * with a C1-smooth landing at totalMs. Shared by node morphing and camera
 * framing so both move in lockstep with true physical velocity on interrupt. */
export function evaluateAuthoredSpring(
  a: number,
  b: number,
  v = 0,
  ms: number,
  totalMs = morphDuration,
): { readonly position: number; readonly velocity: number } {
  if (ms <= 0) return { position: a, velocity: v }
  if (ms >= totalMs) return { position: b, velocity: 0 }
  const t = ms / 1000
  const offset = a - b
  const slope = v + morphOmega * offset
  const decay = Math.exp(-morphOmega * t)
  const r = (offset + slope * t) * decay
  const drDt = (v - morphOmega * slope * t) * decay
  const { w, dwDt } = landingEnvelope(ms, totalMs)
  return {
    position: b + r * w,
    velocity: drDt * w + r * dwDt,
  }
}

function spring(ms: number) {
  const value = (a: number, b: number, v = 0) => evaluateAuthoredSpring(a, b, v, ms, morphDuration)
  const unit = value(0, 1, 0)
  const progress = unit.position
  const arc = 4 * progress * (1 - progress)
  const slope = 4 * (1 - 2 * progress) * unit.velocity
  function point(a: MovingPoint, b: Point, lift = 0) {
    const px = value(a.x, b.x, a.vx)
    const py = value(a.y, b.y, a.vy)
    return {
      x: px.position,
      y: py.position + arc * lift,
      vx: px.velocity,
      vy: py.velocity + slope * lift,
    }
  }
  function box(a: Box, b: Box, lift = 0, grow = 0) {
    const p = point(a, b, lift)
    const pw = value(a.width, b.width, a.vw)
    const ph = value(a.height, b.height, a.vh)
    return {
      ...p,
      width: Math.max(1, pw.position),
      height: Math.max(1, ph.position + arc * grow),
      vw: pw.velocity,
      vh: ph.velocity + slope * grow,
    }
  }
  return { point, box, arc, progress }
}

function vertices({ section }: Section) {
  return [section.start, ...section.bends, section.end]
}

// ELK can reverse a row when a compound takes ownership of an edge.
// Separate counter-travelling leaves and carry their ports along the arc.
function crossingOffsets(states: Map<SceneState, SceneState>, boxes: Map<Box, Box>) {
  const offsets = new Map<string, number>()
  const leaves = [...states.keys()].filter((node) => !node.state.children.length)
  for (const node of leaves) {
    const b = node.bounds
    const a = boxes.get(b)!
    for (const other of leaves) {
      const d = other.bounds
      const c = boxes.get(d)!
      if (a.x >= c.x || b.x <= d.x) continue
      const at = (c.x - a.x) / (c.x - a.x + b.x - d.x)
      const gap = (a.y - c.y) * (1 - at) + (b.y - d.y) * at
      const height = Math.max(a.height, b.height, c.height, d.height)
      if (Math.abs(gap) > height) continue
      const movesFurther = Math.abs(b.x - a.x) > Math.abs(d.x - c.x)
      offsets.set(movesFurther ? node.id : other.id, height)
      offsets.set(movesFurther ? other.id : node.id, -height * 0.55)
    }
  }
  return offsets
}

export function planMorph(before: DiagramScene, after: DiagramScene, previous?: Pose) {
  const { states, transitions, removed, dissolve } = matchScenes(before, after)
  const pose: Pose = {
    chartOpacity: 1,
    exitOpacity: 1,
    boxes: new Map(),
    points: new Map(),
    lines: new Map(),
    entering: new Map(),
    ink: new Map(),
  }
  if (dissolve || (previous && previous.chartOpacity < 1)) {
    return {
      dissolve: true,
      retiring: false,
      duration: dissolveDuration,
      removed,
      sample: (ms: number): Pose => ({
        ...pose,
        exitOpacity: (previous?.chartOpacity ?? 1) * (1 - ramp(ms, 0, crossover)) ** 2,
        chartOpacity: easeOutCubic(ramp(ms, crossover, dissolveDuration)),
      }),
    }
  }
  const boxes = new Map<Box, Box>()
  const points = new Map<Point, MovingPoint>()
  const lines = new Map<Section, { start: number; end: number; pairs: ReturnType<typeof resamplePair> }>()
  const fades = new Map<string, { start: number; delay: number; end: number }>()
  function appear(id: string, oldId: string | undefined, delay: number, end: number) {
    const start = oldId ? (previous?.entering.get(oldId) ?? 1) : 0
    if (start < 1) fades.set(id, { start, delay: oldId && start > 0 ? 0 : delay, end })
  }
  function pair(a?: Box, b?: Box) {
    if (a && b) boxes.set(b, previous?.boxes.get(a) ?? a)
  }
  for (const node of after.states) {
    const old = states.get(node)
    pair(old?.bounds, node.bounds)
  }
  const offsets = crossingOffsets(states, boxes)
  const lift = new Map<Box, number>()

  const dim = new Map<string, { from: number; crossing: boolean }>()
  const root = after.states[0]?.bounds
  const top = Math.min(0, ...offsets.values())
  const room = Math.max(0, ...offsets.values()) - top
  if (root) lift.set(root, top)
  const byId = new Map(after.states.map((node) => [node.id, node]))
  const contained = new Map<SceneState, SceneState>()
  const initials = new Map<string, SceneState>()
  for (const node of after.states) {
    const old = states.get(node)
    if (node.initial) initials.set("initial:" + node.state.identity.path, node)
    const parent =
      node.state.parentPath === undefined ? undefined : byId.get("state:" + node.state.parentPath)
    // A new wrapper travels with the surviving child. Newly added children
    // wait for the parent's expansion and use its current coordinate space.
    const initial = node.state.anatomy.initialPaths[0]
    const child = initial === undefined ? undefined : byId.get("state:" + initial)
    const prior = child && boxes.get(child.bounds)
    if (!old && child && prior) {
      // Reserve the header and its inset even when the two leaves start
      // on slightly different rows.
      const clearance = 40
      boxes.set(node.bounds, {
        width: node.bounds.width,
        x: node.bounds.x + prior.x - child.bounds.x,
        y: node.bounds.y + prior.y - child.bounds.y - clearance,
        height: node.bounds.height + clearance,
      })
      offsets.set(node.id, offsets.get(child.id) ?? 0)
    } else if (!old && parent) contained.set(node, parent)
    appear(node.id, old?.id, contained.has(node) ? childStart : 0, contained.has(node) ? childEnd : 220)
    const dy = offsets.get(node.id)
    if (dy) lift.set(node.bounds, dy)
  }
  for (const route of routes(after)) {
    let old = transitions.get(route)
    if (route.edge.kind === "initial" && old) {
      const owner = initials.get(route.edge.owner.value)
      // A direction reversal can sweep the initial marker through a
      // sibling. Retire the dot and its arrow as a single unit.
      if (route.edge.targets.some((target) => offsets.has(target.value))) {
        removed.add(old.edge.id.value)
        old = undefined
      } else if (owner) pair(states.get(owner)?.initial, owner.initial)
    }
    appear(route.edge.id.value, old?.edge.id.value, wireStart, wireEnd)
    if (!old) continue
    const start = offsets.get(route.edge.owner.value) ?? 0
    pair(old.label, route.label)
    const end = offsets.get(route.edge.targets[0]?.value ?? "") ?? (route.edge.kind === "stay" ? start : 0)
    // A reversing wire can pass directly over a title. Lower its contrast
    // through the crossing while preserving its geometry and full hit path.
    const from = previous?.ink.get(old.edge.id.value) ?? 1
    const crossing = start !== end
    if (crossing || from !== 1) dim.set(route.edge.id.value, { from, crossing })
    if (route.label) lift.set(route.label, (start + end) / 2)
    for (const [i, junction] of route.junctions.entries()) {
      const a = old.junctions[i]?.point
      if (a) points.set(junction.point, previous?.points.get(a) ?? a)
    }
    for (const [i, section] of route.sections.entries()) {
      const a = old.sections[i]
      if (a) {
        lines.set(section, {
          start,
          end,
          pairs: resamplePair(previous?.lines.get(a) ?? vertices(a), vertices(section)),
        })
      }
    }
  }
  const retiring = removed.size > 0
  const atomic = before.states.length === 1
  const fold = atomic !== (after.states.length === 1)
  const startExpansion = previous?.fold?.expansion ?? (atomic ? 0 : 1)
  const endExpansion = after.states.length === 1 ? 0 : 1
  function sample(ms: number) {
    const motion = spring(ms)
    for (const [b, a] of boxes) pose.boxes.set(b, motion.box(a, b, lift.get(b), b === root ? room : 0))
    for (const [node, parent] of contained) {
      const at = pose.boxes.get(parent.bounds)
      if (!at) continue
      const sx = at.width / parent.bounds.width
      const sy = at.height / parent.bounds.height
      const b = node.bounds
      pose.boxes.set(b, {
        x: at.x + (b.x - parent.bounds.x) * sx,
        y: at.y + (b.y - parent.bounds.y) * sy,
        width: b.width * sx,
        height: b.height * sy,
      })
    }
    for (const [b, a] of points) pose.points.set(b, motion.point(a, b))
    for (const [section, { start, end, pairs }] of lines) {
      pose.lines.set(
        section,
        pairs.map(({ from, to, fraction }) => motion.point(from, to, start + (end - start) * fraction)),
      )
    }
    for (const [id, { from, crossing }] of dim) {
      const ink = from + (1 - from) * motion.progress
      pose.ink.set(id, crossing ? ink * (0.16 + 0.84 * (1 - motion.arc) ** 2) : ink)
    }
    for (const [id, { start, delay, end }] of fades) {
      const u = ramp(ms, delay, end)
      pose.entering.set(id, start + (1 - start) * easeOutCubic(u))
    }
    return {
      ...pose,
      exitOpacity: (1 - ramp(ms, 0, exitEnd)) ** 3,
      ...(fold && {
        fold: {
          expansion: startExpansion + (endExpansion - startExpansion) * motion.progress,
          leaf: (atomic ? before : after).states[0]!,
          container: (atomic ? after : before).states[0]!,
        },
      }),
    }
  }
  return { dissolve: false, retiring, duration: morphDuration, removed, sample }
}

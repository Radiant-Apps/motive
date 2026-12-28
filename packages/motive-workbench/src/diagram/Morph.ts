import type { SemanticLodTier } from "../Contracts.js"
import { crossover, planMorph, type Pose } from "./Continuity.js"
import type { DiagramScene, SceneState } from "./Geometry.js"
import type { SelectionPaint } from "./Paint.js"
import { drawFrame, type Vector } from "./Svg.js"

export interface Drawing {
  readonly scene: DiagramScene
  readonly paint: SelectionPaint
  readonly lod: SemanticLodTier
  readonly zoom: number
  readonly shapes: readonly Vector[]
}

function shapes({ scene, paint, lod, zoom, shapes }: Drawing, pose?: Pose) {
  return pose ? drawFrame(scene, paint, lod, zoom, pose) : shapes
}

const identity = (shape: Vector) => shape.attributes["data-state"] ?? shape.attributes["data-route"]

// Ghosts never carry live semantic ids, button targets or pointer overrides.
// Generate them from the last painted vectors, not already reconciled DOM.
function ghost(shape: Vector, pose?: Pose): SVGElement {
  const node = document.createElementNS("http://www.w3.org/2000/svg", shape.tag)
  for (const [key, value] of Object.entries(shape.attributes)) {
    if (value !== undefined && !key.startsWith("data-") && key !== "pointer-events")
      node.setAttribute(key, value)
  }
  const id = identity(shape)
  if (id && pose) fade(node, (pose.entering.get(id) ?? 1) * (pose.ink.get(id) ?? 1))
  if (typeof shape.children === "string") node.textContent = shape.children
  else for (const child of shape.children) node.append(ghost(child, pose))
  return node
}

function fade(node: SVGElement, opacity: number, shrink = 0, origin?: string) {
  if (opacity >= 1) {
    node.style.removeProperty("opacity")
    node.style.removeProperty("transform-box")
    node.style.removeProperty("transform-origin")
    node.style.removeProperty("transform")
    return
  }
  node.style.opacity = String(opacity)
  if (!shrink) return
  if (origin) {
    node.style.removeProperty("transform-box")
    node.style.transformOrigin = origin
  } else {
    node.style.transformBox = "fill-box"
    node.style.transformOrigin = "center"
  }
  node.style.transform = `scale(${1 - shrink * (1 - opacity)})`
}

const geometry = ["x", "y", "width", "height", "rx", "cx", "cy", "d", "transform", "font-size"] as const

/** Effect UI owns structure, paint and text. Only borrow numeric drawing
 * attributes until the destination frame. No layout/CTM reads. */
function patch(node: SVGElement, shape: Vector, pose?: Pose) {
  const id = identity(shape)
  if (id) {
    fade(node, pose?.entering.get(id) ?? 1)
    const ink = pose?.ink.get(id)
    if (ink !== undefined) node.style.opacity = String(ink * (pose?.entering.get(id) ?? 1))
  }
  for (const key of geometry) {
    const value = shape.attributes[key]
    if (value === undefined) continue
    const existing = node.getAttribute(key)
    if (existing === value) continue
    // Avoid sub-0.3px glyph cache thrashing while text containers animate.
    if (
      key === "font-size" &&
      pose &&
      existing !== null &&
      Math.abs(Number(existing) - Number(value)) < 0.3
    )
      continue
    node.setAttribute(key, value)
  }
  if (typeof shape.children === "string") return
  for (const [index, child] of shape.children.entries()) {
    const el = node.children[index]
    if (el instanceof SVGElement) patch(el, child, pose)
  }
}

export function paintMorph(
  svg: SVGSVGElement,
  current: Drawing,
  frame?: Pose,
  sceneEl?: SVGGElement | null,
  origin?: string,
) {
  const scene = sceneEl ?? svg.querySelector<SVGGElement>("[data-diagram-scene]")
  if (scene) fade(scene, frame?.chartOpacity ?? 1, 0.025, origin)
  const layer = scene ?? svg.firstElementChild
  if (!layer) return
  let node = layer.firstElementChild
  for (const shape of shapes(current, frame)) {
    if (!(node instanceof SVGElement)) break
    patch(node, shape, frame)
    node = node.nextElementSibling
  }
}

// An atomic card and a compound header have different child lists. Keep
// the old skin over the live root as both follow the same moving bounds.
// Exiting children are above it and can retire before contraction starts.
function foldRoot(svg: SVGSVGElement, before: Drawing, after: Drawing) {
  const layer = svg.querySelector<SVGGElement>("[data-diagram-shell]")
  const root = before.scene.states[0]!
  const target = after.scene.states[0]!
  const scene = { ...before.scene, states: [{ ...root, stays: [] }], routes: [] }
  const boxes: Pose["boxes"] = new Map()
  let shell: SVGElement | undefined
  return {
    paint(frame: Pose) {
      const bounds = frame.boxes.get(target.bounds)
      if (!layer || !bounds || !frame.fold) return
      const opacity = root.state.children.length ? frame.fold.expansion : 1 - frame.fold.expansion
      boxes.set(root.bounds, bounds)
      const shape = drawFrame(scene, before.paint, before.lod, before.zoom, { ...frame, boxes })[0]!
      if (shell) patch(shell, shape)
      else {
        shell = ghost(shape)
        shell.style.pointerEvents = "none"
        layer.append(shell)
      }
      fade(shell, opacity)
    },
    clear() {
      shell?.remove()
    },
  }
}

// Native focus rings have destination layout. Follow moving SVG targets
// by translation only. Parent scaling is handled by the camera.
function followTargets(anchors: HTMLElement | null, scene: DiagramScene) {
  const buttons = new Map(
    Array.from(anchors?.querySelectorAll<HTMLElement>("[data-anchor]") ?? [], (node) => [
      node.dataset.anchor,
      node,
    ]),
  )
  const targets = new Map<HTMLElement, { box: SceneState["bounds"]; header: boolean }>()
  function bind(id: string, box?: SceneState["bounds"], header = false) {
    const button = buttons.get(id)
    if (button && box) targets.set(button, { box, header })
  }
  for (const state of scene.states) {
    bind(state.id, state.bounds, !!(state.state.children.length || state.stays.length))
    for (const stay of state.stays) bind(stay.edge.id.value, stay.label)
  }
  for (const route of scene.routes) bind(route.edge.id.value, route.label)
  const last = new Map<HTMLElement, string>()
  return (pose?: Pose) => {
    for (const [button, { box, header }] of targets) {
      const at = pose?.boxes.get(box)
      const next = at
        ? `${at.x - box.x + (at.width - box.width) / 2}px ${at.y - box.y + (header ? 0 : (at.height - box.height) / 2)}px`
        : ""
      if (last.get(button) === next) continue
      last.set(button, next)
      button.style.translate = next
    }
  }
}

export function beginMorph(
  svg: SVGSVGElement,
  anchors: HTMLElement | null,
  before: Drawing,
  after: Drawing,
  previous?: Pose,
) {
  const follow = followTargets(anchors, after.scene)
  const plan = planMorph(before.scene, after.scene, previous)
  let pose = plan.sample(0)
  const fold = pose.fold && foldRoot(svg, before, after)
  const scene = svg.querySelector<SVGGElement>("[data-diagram-scene]")
  const exits = svg.querySelector<SVGGElement>("[data-diagram-exits]")
  const sceneOrigin = `${after.scene.size.width / 2}px ${after.scene.size.height / 2}px`
  const exitOrigin = `${before.scene.size.width / 2}px ${before.scene.size.height / 2}px`
  function remove(shape: Vector) {
    const id = identity(shape)
    if (!plan.dissolve && (!id || !plan.removed.has(id))) {
      if (typeof shape.children !== "string")
        for (const child of shape.children) if (identity(child)) remove(child)
      return
    }
    const copy = ghost(shape, previous)
    copy.setAttribute("data-diagram-exit-ghost", "")
    copy.setAttribute("aria-hidden", "true")
    copy.style.pointerEvents = "none"
    exits?.append(copy)
  }
  if (plan.dissolve || plan.removed.size) for (const shape of shapes(before, previous)) remove(shape)

  function clear() {
    fold?.clear()
    follow()
    exits?.replaceChildren()
    if (exits) fade(exits, 1)
    if (anchors) anchors.style.removeProperty("opacity")
  }
  let current = after
  let started = performance.now()
  function finish() {
    clear()
    paintMorph(svg, current, undefined, scene, sceneOrigin)
  }
  function advance(time: number) {
    // A real browser rAF timestamp can predate performance.now() taken mid-frame.
    // Re-anchor once so the very first painted frame visibly advances.
    if (time < started) started = time - 16
    const elapsed = Math.max(0, time - started)
    if (elapsed >= plan.duration) {
      finish()
      return false
    }
    if (elapsed) pose = plan.sample(elapsed)
    if (exits?.firstChild) {
      if (pose.exitOpacity === 0) exits.replaceChildren()
      else fade(exits, pose.exitOpacity, plan.dissolve ? 0.025 : 0, exitOrigin)
    }
    if (anchors && plan.dissolve) anchors.style.opacity = String(pose.chartOpacity)
    if (plan.dissolve && scene && elapsed) {
      // Both pictures are rigid. Leave the destination geometry untouched.
      fade(scene, pose.chartOpacity, 0.025, sceneOrigin)
    } else {
      paintMorph(svg, current, pose, scene, sceneOrigin)
      fold?.paint(pose)
      follow(pose)
    }
    return true
  }
  advance(started)
  return {
    retiring: plan.retiring,
    duration: plan.duration,
    fitAt: plan.dissolve ? started + crossover : undefined,
    get pose() {
      return pose
    },
    rebind(drawing: Drawing) {
      current = drawing
      paintMorph(svg, current, pose, scene, sceneOrigin)
    },
    advance,
    finish,
    clear,
  }
}

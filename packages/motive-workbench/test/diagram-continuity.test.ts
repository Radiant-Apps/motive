import { Bounds } from "@radiantops/motive-ui/Layout"
import { describe, expect, it } from "vitest"
import { anatomyFor, buildLayoutRequest, sceneFor } from "../src/Diagram.js"
import { matchScenes, planMorph, resamplePair } from "../src/diagram/Continuity.js"
import { lamps } from "./diagram-lamp.js"
import { position } from "./diagram-layout.js"

function scene(model: (typeof lamps)[number]) {
  return sceneFor(anatomyFor(model), position(buildLayoutRequest(model, { width: 900, height: 600 }, 1)))
}
const flat = scene(lamps[1])
const wrapped = scene(lamps[2])
const shared = scene(lamps[3])

describe("authored chart continuity", () => {
  it("preserves exact ids and matches only unambiguous wrapped or unwrapped names", () => {
    const dimmed = flat.states.find((s) => s.id === "state:Dimmed")!
    const inner = wrapped.states.find((s) => s.id === "state:On.Dimmed")!
    const off = wrapped.states.find((s) => s.id === "state:Off")!
    expect(matchScenes(flat, wrapped).states.get(inner)).toBe(dimmed)
    expect(matchScenes(wrapped, flat).states.get(dimmed)).toBe(inner)
    const duplicate = { ...inner, id: "state:Other.Dimmed" }
    const ambiguous = { ...wrapped, states: [...wrapped.states, duplicate] }
    expect(matchScenes(flat, ambiguous).states.has(inner)).toBe(false)
    expect(matchScenes(ambiguous, flat).states.has(dimmed)).toBe(false)
    expect(matchScenes(flat, ambiguous).states.get(off)?.id).toBe(off.id)
  })
  it("dissolves unrelated roots sequentially, even when both have the empty path", () => {
    const atomic = scene(lamps[5])
    for (const [from, to] of [
      [atomic, wrapped],
      [wrapped, atomic],
      [atomic, scene(lamps[4])],
    ] as const) {
      expect(matchScenes(from, to).states.size).toBe(0)
      const plan = planMorph(from, to)
      expect(plan.dissolve).toBe(true)
      expect(plan.duration).toBe(320)
      expect(plan.sample(0)).toMatchObject({ chartOpacity: 0, exitOpacity: 1 })
      expect(plan.sample(65).chartOpacity).toBe(0)
      expect(plan.sample(65).exitOpacity).toBeCloseTo(0.25)
      expect(plan.sample(130)).toMatchObject({ chartOpacity: 0, exitOpacity: 0 })
      expect(plan.sample(225).exitOpacity).toBe(0)
      expect(plan.sample(225).chartOpacity).toBeGreaterThan(0.5)
      expect(plan.sample(225).chartOpacity).toBeLessThan(1)
      expect(plan.sample(320)).toMatchObject({ chartOpacity: 1, exitOpacity: 0 })
      for (let t = 0; t <= plan.duration; t++) {
        const frame = plan.sample(t)
        expect(frame.chartOpacity * frame.exitOpacity).toBe(0)
        expect(frame.boxes.size).toBe(0)
      }
    }
  })
  it("requires a quarter of the larger chart's descendants when both roots are containers", () => {
    const root = flat.states[0]!
    const off = flat.states.find((s) => s.id === "state:Off")!
    const other = flat.states.find((s) => s.id === "state:Bright")!
    const quarter = { ...flat, states: [root, off] }
    expect(matchScenes(quarter, wrapped).dissolve).toBe(false)
    expect(matchScenes(quarter, { ...wrapped, states: [...wrapped.states, other] }).dissolve).toBe(true)
  })
  it("unfolds and refolds the same Lamp root while its children enter and exit", () => {
    const atomic = scene(lamps[4])
    const leaf = atomic.states[0]!
    const cycle = scene(lamps[0])
    // The deterministic layout fixture reports measured minimums, before ELK
    // grows the container around its children.
    const root = { ...cycle.states[0]!, bounds: new Bounds({ x: 4, y: 8, width: 540, height: 420 }) }
    const children = cycle.states.slice(1)
    const expanded = { ...cycle, states: [root, ...children] }
    expect(children.map((node) => node.id)).toEqual(["state:Off", "state:Dimmed"])
    expect(matchScenes(atomic, expanded).states.get(root)).toBe(leaf)
    const open = planMorph(atomic, expanded)
    const close = planMorph(expanded, atomic)
    expect(open.dissolve).toBe(false)
    expect(close.dissolve).toBe(false)
    expect(open.sample(0).boxes.get(root.bounds)).toMatchObject(leaf.bounds)
    expect(close.sample(0).boxes.get(leaf.bounds)).toMatchObject(root.bounds)
    for (const [plan, box, time] of [
      [open, root.bounds, 80],
      [close, leaf.bounds, 80],
    ] as const) {
      const mid = plan.sample(time).boxes.get(box)!
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(mid[key]).toBeGreaterThan(Math.min(leaf.bounds[key], root.bounds[key]))
        expect(mid[key]).toBeLessThan(Math.max(leaf.bounds[key], root.bounds[key]))
      }
    }
    for (const t of [0, 60, 70, 140, 250, open.duration]) {
      const frame = open.sample(t)
      const parent = frame.boxes.get(root.bounds)!
      for (const child of children) {
        const at = frame.boxes.get(child.bounds)!
        expect(at.x).toBeGreaterThanOrEqual(parent.x)
        expect(at.y).toBeGreaterThanOrEqual(parent.y)
        expect(at.x + at.width).toBeLessThanOrEqual(parent.x + parent.width)
        expect(at.y + at.height).toBeLessThanOrEqual(parent.y + parent.height)
        expect((frame.entering.get(child.id) ?? 0) > 0).toBe(t > 70)
        expect(close.removed.has(child.id)).toBe(true)
      }
    }
    expect(close.sample(60).exitOpacity).toBeCloseTo(0.125)
    expect(close.sample(120).exitOpacity).toBe(0)
    expect(open.sample(open.duration).boxes.get(root.bounds)).toMatchObject(root.bounds)
    expect(close.sample(close.duration).boxes.get(leaf.bounds)).toMatchObject(leaf.bounds)
  })
  it("keeps a new child within the expanding parent's bounds", () => {
    const parent = { ...flat.states[0]!, bounds: new Bounds({ x: 0, y: 0, width: 900, height: 800 }) }
    const child = flat.states.find((s) => s.id === "state:Bright")!
    const plan = planMorph(scene(lamps[0]), { ...flat, states: [parent, ...flat.states.slice(1)] })
    expect(plan.sample(65).entering.get(child.id)).toBe(0)
    expect(plan.sample(140).entering.get(child.id)).toBeGreaterThan(0)
    expect(plan.sample(460).entering.get(child.id)).toBe(1)
    for (const t of [70, 120, 210, 320, 460]) {
      const frame = plan.sample(t)
      const outer = frame.boxes.get(parent.bounds)!
      const inner = frame.boxes.get(child.bounds)!
      expect(inner.x).toBeGreaterThanOrEqual(outer.x)
      expect(inner.y).toBeGreaterThanOrEqual(outer.y)
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)
    }
  })
  it("glides sibling edges but retires redirected and boundary-crossing rules", () => {
    const match = matchScenes(flat, wrapped)
    const plan = planMorph(flat, wrapped)
    expect(plan.dissolve).toBe(false)
    expect(plan.sample(50).exitOpacity).toBeGreaterThan(0)
    expect(plan.sample(120).exitOpacity).toBe(0)
    for (const old of flat.routes.filter((r) => r.edge.label.startsWith("Switch"))) {
      expect(match.removed.has(old.edge.id.value)).toBe(true)
    }
    const gliding = wrapped.routes.filter((r) => ["Dim", "Brighten"].includes(r.edge.label))
    expect(gliding).toHaveLength(2)
    for (const route of gliding) {
      const prior = match.transitions.get(route)
      expect(prior?.edge.label).toBe(route.edge.label)
      const old = prior!.sections[0]!.section
      const section = route.sections[0]!
      const mid = plan.sample(140)
      expect(mid.entering.has(route.edge.id.value)).toBe(false)
      const point = mid.lines.get(section)![0]!
      expect(point.y).toBeGreaterThan(Math.min(old.start.y, section.section.start.y))
      expect(point.y).toBeLessThan(Math.max(old.start.y, section.section.start.y))
    }
    const replaced = wrapped.routes.filter(
      (r) => r.edge.label.startsWith("Switch") || r.edge.id.value === "start:On",
    )
    expect(replaced).toHaveLength(4)
    for (const route of replaced) {
      const id = route.edge.id.value
      expect(match.transitions.has(route)).toBe(false)
      expect(plan.sample(140).lines.has(route.sections[0]!)).toBe(false)
      expect(plan.sample(170).entering.get(id)).toBe(0)
      expect(plan.sample(240).entering.get(id)).toBeGreaterThan(0)
      expect(plan.sample(460).entering.get(id)).toBe(1)
    }
    const next = matchScenes(wrapped, shared)
    expect([...next.removed].sort()).toEqual(["transition:On.Bright#0", "transition:On.Dimmed#0"])
    for (const route of shared.routes.filter((r) => r.edge.fact)) {
      expect(next.transitions.get(route)?.edge.label).toBe(
        route.edge.label === "SwitchOff" ? undefined : route.edge.label,
      )
    }
  })
  it("samples by arc length, preserves corners and tolerates repeated and collapsed points", () => {
    const a = { x: 0, y: 0 },
      b = { x: 30, y: 0 },
      c = { x: 30, y: 70 },
      d = { x: 100, y: 0 }
    const pairs = resamplePair([a, a, b, b, c], [a, d])
    expect(pairs[0]).toMatchObject({ from: a, to: a })
    expect(pairs.at(-1)).toMatchObject({ from: c, to: d })
    expect(pairs.find((p) => p.from.x === 30 && p.from.y === 0)?.to.x).toBeCloseTo(30)
    expect(pairs.length).toBeGreaterThanOrEqual(16)
    for (const pair of pairs) expect(pair.from.x + pair.from.y).toBeCloseTo(pair.to.x)
    for (const pair of resamplePair([b, b], [a, d])) expect(pair.from).toMatchObject(b)
  })
  it("retargets the last painted coordinates and velocities, including an entering shell", () => {
    const node = wrapped.states.find((s) => s.id === "state:On.Dimmed")!
    const first = planMorph(flat, wrapped).sample(172)
    const current = first.boxes.get(node.bounds)!
    expect(Math.abs(current.vy ?? 0)).toBeGreaterThan(0)
    const next = planMorph(wrapped, shared, first).sample(0)
    const target = shared.states.find((s) => s.id === node.id)!
    expect(next.boxes.get(target.bounds)?.y).toBeCloseTo(current.y)
    expect(next.boxes.get(target.bounds)?.vy).toBeCloseTo(current.vy!)
    expect(next.entering.get("state:On")).toBe(first.entering.get("state:On"))
  })
})

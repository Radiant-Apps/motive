import {
  Activity,
  HistoryDefault,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Bounds } from "@radiantops/motive-ui/Layout"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Schema } from "effect"
import { expect, it } from "vitest"
import {
  anatomyFor,
  buildLayoutRequest,
  emptyLayout,
  planLayout,
  renderDiagramSvg,
  sceneFor,
  type Vector,
} from "../src/Diagram.js"
import { planMorph } from "../src/diagram/Continuity.js"
import { selectionPaint } from "../src/diagram/Paint.js"
import { drawFrame } from "../src/diagram/Svg.js"
import { position } from "./diagram-layout.js"
import { recovery } from "./diagram-recovery.js"

const view = { width: 900, height: 600 }
function children(node: Vector) {
  if (typeof node.children === "string") throw new Error("Expected a group")
  return node.children
}

it("only promises parent retention when every alternative preserves the source", () => {
  for (const mode of ["retain", "reenter", "escalate"] as const) {
    const model = recovery(mode)
    const anatomy = anatomyFor(model)
    const scene = sceneFor(anatomy, position(buildLayoutRequest(model, view)))
    const svg = renderDiagramSvg(scene, view)
    const route = anatomy.edges.find((edge) => edge.fact)!
    expect(route.targets.map((id) => id.value)).toEqual(["state:Retrying"])
    expect(svg.includes("data-internal-anchor")).toBe(mode === "retain")
    expect(selectionPaint(anatomy.edges, {}).route(route).title.includes("Parent stays active")).toBe(
      mode === "retain",
    )
  }
})

it("rejects cached scenes when a same-name revision changes only a match arm's lifetime", () => {
  const original = anatomyFor(recovery("retain"))
  const first = planLayout(emptyLayout, original, view)
  const cached = position(first.request!)
  sceneFor(original, cached)
  for (const mode of ["reenter", "escalate"] as const) {
    const revised = anatomyFor(recovery(mode))
    const next = planLayout({ ...first.frame, geometry: cached }, revised, view, cached)
    expect(next.request?.anatomySignature).toBe(revised.signature)
    expect(next.frame.geometry).toBeNull()
    expect(() => sceneFor(revised, cached)).toThrow("Stale diagram layout")
  }
})

it("projects each kind of work once, with the authored names in its title", () => {
  const Started = Schema.TaggedStruct("Started", {})
  const Stopped = Schema.TaggedStruct("Stopped", {})
  const Charge = Activity.make("Charge", { success: Schema.Never })
  const Reminder = Timer.relative("Reminder")
  const Cart = Resource.make("Cart", { key: Schema.String, resource: Schema.String })
  class Audit extends State.Atomic<Audit>()("Audit") {}
  const audit = Statechart.make(Audit)
  const rules = Rules.of<typeof Checkout>()
  class Checkout extends State.Atomic<Checkout>()("Checkout") {
    static rules = rules(this, ({ entry, exit, invoke, arm, provide, spawn, on }) => [
      entry().emit(Started),
      exit().emit(Stopped),
      invoke(Charge),
      arm(Reminder),
      on(Reminder.Done).emit(Started),
      provide(Cart),
      spawn(audit),
    ])
  }
  const model = ReadModel.projectStatechart(Statechart.make(Checkout))
  const anatomy = anatomyFor(model)
  const scene = sceneFor(anatomy, position(buildLayoutRequest(model, view)))
  const [state] = drawFrame(scene, selectionPaint(anatomy.edges, {}), "focus", 1)
  const glyphs = children(state!).filter((item) => item.attributes["data-ownership"])
  expect(glyphs.map((item) => [item.attributes["data-ownership"], children(item)[0]?.children])).toEqual([
    ["entry", "On entry, emit Started"],
    ["exit", "On exit, emit Stopped"],
    ["invoke", "Invokes Charge"],
    ["arm", "Arms Reminder"],
    ["provide", "Provides Cart"],
    ["emit", "Emits Started, Stopped"],
    ["spawn", "Spawns Audit"],
  ])
})

it("keeps titled ownership glyphs inside the moving compound throughout an authored expansion", () => {
  const model = recovery("retain")
  const anatomy = anatomyFor(model)
  const scene = sceneFor(anatomy, position(buildLayoutRequest(model, view)))
  const root = scene.states[0]!
  const bounds = new Bounds({ x: 12, y: 15, width: 780, height: 480 })
  const expanded = {
    ...scene,
    states: [{ ...root, bounds, header: [{ x: 22, width: 760 }] }, ...scene.states.slice(1)],
  }
  const morph = planMorph(scene, expanded)
  const paint = selectionPaint(anatomy.edges, {})
  for (const time of [0, 60, 150, 300, morph.duration]) {
    const pose = morph.sample(time)
    const box = pose.boxes.get(bounds)!
    const [parent, child] = drawFrame(expanded, paint, "focus", 1, pose)
    const glyph = children(parent!).find((part) => part.attributes["data-ownership"] === "invoke")!
    expect(children(glyph)[0]).toMatchObject({ tag: "title", children: "Invokes Attempt" })
    expect(children(child!).some((part) => part.attributes["data-ownership"])).toBe(false)
    const [, x, , scale] = /^translate\((\S+) (\S+)\) scale\((\S+)\)$/.exec(glyph.attributes.transform!)!
    expect(Number(x)).toBeGreaterThan(box.x)
    expect(Number(scale)).toBeGreaterThan(0)
    expect(Number(x) + 16 * Number(scale)).toBeLessThan(box.x + box.width)
  }
})

it("leaves a visible gap between named shallow and deep history rings at 30% zoom", () => {
  class Editor extends State.Compound<Editor>()("Editor") {
    static states = States.make(() => [Writing, Last, Saved])
  }
  class Writing extends State.Atomic<Writing>()("Writing") {}
  class Last extends State.ShallowHistory()("Last") {
    static default = HistoryDefault.make(this, () => Writing)
  }
  class Saved extends State.DeepHistory()("Saved") {
    static default = HistoryDefault.make(this, () => Writing)
  }
  const model = ReadModel.projectStatechart(Statechart.make(Editor))
  const anatomy = anatomyFor(model)
  for (const viewport of [view, { width: 320, height: 844 }]) {
    const scene = sceneFor(anatomy, position(buildLayoutRequest(model, viewport)))
    const shapes = drawFrame(scene, selectionPaint(anatomy.edges, {}), "macro", 0.3)
    for (const [name, mark] of [
      ["Last", "H"],
      ["Saved", "H*"],
    ]) {
      const parts = children(shapes.find((node) => node.attributes["data-state"] === "state:" + name)!)
      expect(parts.filter((p) => p.tag === "text").map((p) => p.children)).toEqual([mark, name])
      const rings = parts.filter((p) => p.tag === "circle").map((p) => p.attributes)
      expect(rings).toHaveLength(2)
      const [outer, inner] = rings
      const gap =
        (Number(outer!.r) - Number(inner!.r)) * 0.3 -
        (Number(outer!["stroke-width"]) + Number(inner!["stroke-width"])) / 2
      expect(gap).toBeGreaterThan(1)
    }
  }
})

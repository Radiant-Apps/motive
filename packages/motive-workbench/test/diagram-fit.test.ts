import { createRequire } from "node:module"
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { Layout, ReadModel } from "@radiantops/motive-ui"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { measureCandidate } from "../../motive-layout-elkjs/src/internal/selection.js"
import { OrderChart as FlatChart } from "../../motive-site/src/lessons/wave2a/charts/orderFlat.js"
import { DeskChart } from "../../motive-site/src/scenarios/charts/deskChart.js"
import { TicketChart } from "../../motive-site/src/scenarios/charts/ticketChart.js"
import * as Diagram from "../src/Diagram.js"
import { selectionPaint } from "../src/diagram/Paint.js"
import { OrderChart } from "./order-chart.js"
import { chart as Incident } from "./workbench-chromium-model.js"

// Use the provider's installed ELK dispatcher in process, including both
// candidate layouts and the admission checks that precede the fit comparison.
const elkRequire = createRequire(new URL("../../motive-layout-elkjs/package.json", import.meta.url))
const { Worker }: typeof import("elkjs/lib/elk-worker.min.js") = elkRequire("elkjs/lib/elk-worker.min.js")
class ElkPort extends Worker implements LayoutElkjs.ElkWorkerPort {
  onmessageerror = null
  onerror = null
  terminate() {
    // This dispatcher runs in-process and has no worker thread to release.
  }
}
const live = LayoutElkjs.layerWith({ workerFactory: () => new ElkPort() })

// Two of its three outer edges lead back to Idle, where it starts.
const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()
class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}
const CallChart = Statechart.make(Call, { accepts: CallEvent })

const desk = ReadModel.projectStatechart(DeskChart)
const ticket = ReadModel.projectStatechart(TicketChart)
const incident = ReadModel.projectStatechart(Incident)
const call = ReadModel.projectStatechart(CallChart)
const order = ReadModel.projectStatechart(OrderChart)
const flat = ReadModel.projectStatechart(FlatChart)

async function arrange(model: ReadModel.StatechartReadModel, view: Diagram.Viewport) {
  const anatomy = Diagram.diagramAnatomy(model)
  const request = Diagram.measureAnatomy(anatomy, view)
  const result = await Effect.runPromise(
    Effect.flatMap(Layout.Layout, (service) => service.layout(request)).pipe(Effect.provide(live)),
  )
  const { zoom } = Diagram.fitBoundsToViewport(result.contentSize, view)
  const scene = Diagram.projectScene(anatomy, result)
  const paint = selectionPaint(anatomy.edges, { signals: Diagram.initialSignals(anatomy.index) })
  const shapes = Diagram.drawScene(scene, paint, Diagram.resolveLod(zoom), zoom)
  return { result, scene, shapes }
}

it("exposes the LOD resolver while keeping label measurements internal", () => {
  expect(Diagram.resolveLod(0.5)).toBe("mid")
  expect(Diagram).not.toHaveProperty("labelSizes")
})

it.each([
  { model: desk, width: 580, height: 580, minZoom: 0.42 },
  { model: desk, width: 588, height: 525, minZoom: 0.49 },
  // An arrow through the header leaves the title behind its counter's slot.
  { model: desk, width: 1078, height: 635, minZoom: 0.68 },
  { model: ticket, width: 578, height: 396, minZoom: 0.56 },
  // The site's lesson frame.
  { model: desk, width: 568, height: 449, minZoom: 0.58 },
  { model: ticket, width: 350, height: 360, minZoom: 0.5 },
  { model: ticket, width: 356, height: 244, minZoom: 0.37 },
  { model: incident, width: 350, height: 360, minZoom: 0.35 },
])(
  "fits $model.chartName vertically at $width × $height without shrinking its labels",
  async ({ model, width, height, minZoom }) => {
    const view = { width, height }
    const anatomy = Diagram.diagramAnatomy(model)
    const request = Diagram.measureAnatomy(anatomy, view)
    const result = await Effect.runPromise(
      Effect.flatMap(Layout.Layout, (service) => service.layout(request)).pipe(Effect.provide(live)),
    )
    const { decision, ...geometry } = result
    expect(decision.direction).toBe("down")
    const metrics = measureCandidate(request, { ...geometry, candidate: decision.direction })
    expect(metrics).toMatchObject({ invalid: false, labelCollisions: 0, crossings: 0 })
    const { zoom } = Diagram.fitBoundsToViewport(result.contentSize, view)
    expect(zoom).toBeGreaterThanOrEqual(minZoom)

    // Inspect the actual fitted font sizes, after allocation of route clearance,
    // status icons and visit counters. A higher zoom alone can still lose text.
    const scene = Diagram.projectScene(anatomy, result)
    const paint = selectionPaint(anatomy.edges, { signals: Diagram.initialSignals(anatomy.index) })
    const sizes = new Map<string, number>()
    function inspect(node: Diagram.Vector) {
      if (typeof node.children === "string") return
      const id = node.attributes["data-state"] ?? node.attributes["data-edge-label"]
      const title = node.children.find((child) => child.tag === "text")
      if (id && title) sizes.set(id, Number(title.attributes["font-size"]) * zoom)
      node.children.forEach(inspect)
    }
    Diagram.drawScene(scene, paint, Diagram.resolveLod(zoom), zoom).forEach(inspect)
    const states = scene.states.filter(({ state }) => state.kind !== "History").map(({ id }) => id)
    const labels = anatomy.edges.filter((edge) => edge.label).map((edge) => edge.id.value)
    const below = (px: number) => (id: string) => (sizes.get(id) ?? 0) < px
    expect(states.filter(below(9))).toEqual([])
    expect(labels.filter(below(7.5))).toEqual([])
  },
)

it.each([
  { width: 1078, height: 635, axis: "x" },
  { width: 578, height: 396, axis: "y" },
] as const)(
  "starts at the initial state even when most edges lead back to it, at $width px",
  async (view) => {
    const { result } = await arrange(call, view)
    const near = (id: string) => result.nodes.find((node) => node.id.value === id)?.bounds[view.axis]
    expect(near("state:Idle")).toBeLessThan(near("state:Connected") ?? 0)
  },
)

it("keeps a ring of states two abreast in a wide, short frame", async () => {
  const view = { width: 756, height: 246 }
  const { result } = await arrange(flat, view)
  expect(result.decision.direction).toBe("right")
  expect(Diagram.fitBoundsToViewport(result.contentSize, view).zoom).toBeGreaterThan(0.78)
})

it("draws every sibling card and every trigger at one size", async () => {
  const { scene, shapes } = await arrange(order, { width: 1078, height: 635 })
  const leaves = new Set(scene.states.filter(({ state }) => !state.children.length).map(({ id }) => id))
  const titles = new Set<string>()
  const triggers = new Set<string>()
  function inspect(node: Diagram.Vector) {
    if (typeof node.children === "string") return
    const text = node.children.find((child) => child.tag === "text")
    const size = Number(text?.attributes["font-size"]).toFixed(3)
    if (leaves.has(node.attributes["data-state"] ?? "")) titles.add(size)
    if (node.attributes["data-edge-label"]) triggers.add(size)
    node.children.forEach(inspect)
  }
  shapes.forEach(inspect)
  expect(titles.size).toBe(1)
  expect(triggers.size).toBe(1)
})

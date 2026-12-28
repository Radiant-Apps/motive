import { it } from "@effect/vitest"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import { Array as Arr, Effect } from "effect"
import { Worker as FakeWorker } from "elkjs/lib/elk-worker.min.js"
import { afterEach, assert, expect, vi } from "vitest"
import { makeClient } from "../src/internal/elk-client.js"
import { layoutCandidates } from "../src/internal/selection.js"
import { fromElkGraph, toElkGraph } from "../src/internal/translate.js"
import {
  absoluteFrameRequest,
  canvasRootRequest,
  initialCycleRequest,
  productionPorts,
  reenteringRequest,
  representativeRequest,
  sameSourceRequest,
} from "./support/request.js"

// Use the installed FakeWorker's GWT dispatcher with a microtask boundary.
// Its Node postMessage shim otherwise adds a wall-clock timer to every command.
class ElkPort implements LayoutElkjs.ElkWorkerPort {
  readonly worker = new FakeWorker()
  readonly commands: Array<unknown> = []
  terminations = 0
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onmessageerror = null
  onerror = null

  constructor() {
    this.worker.onmessage = (event) => this.onmessage?.(event)
  }
  postMessage(message: unknown) {
    this.commands.push(message)
    const data = structuredClone(message)
    queueMicrotask(() => this.worker.dispatcher.saveDispatch({ data }))
  }
  terminate() {
    this.terminations++
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const live = LayoutElkjs.layerWith({ workerFactory: () => new ElkPort() })
const layout = (request: Layout.LayoutRequest) =>
  Effect.flatMap(Layout.Layout, (service) => service.layout(request))
const distance = (a: Layout.Point, b: Layout.Point) => Math.hypot(a.x - b.x, a.y - b.y)
const digest = (result: Layout.LayoutResult) =>
  JSON.stringify(result, (_key, value: unknown) =>
    typeof value === "number" ? Math.round(value * 1000) / 1000 : value,
  )

it.effect("keeps the initial state and its first forward transition ahead of the return edge", () =>
  Effect.gen(function* () {
    const result = yield* layout(initialCycleRequest())
    const axis = result.decision.direction === "right" ? "x" : "y"
    const positions = new Map(result.nodes.map((value) => [value.id.value, value.bounds[axis]]))
    const initial = positions.get("initial")
    const locked = positions.get("locked")
    const unlocked = positions.get("unlocked")
    assert.isDefined(initial)
    assert.isDefined(locked)
    assert.isDefined(unlocked)
    expect(initial).toBeLessThan(locked)
    expect(locked).toBeLessThan(unlocked)
  }).pipe(Effect.provide(live)),
)

it.effect("routes nested and root reentry through one outside loop and a connected continuation", () =>
  Effect.gen(function* () {
    for (const root of [false, true]) {
      const result = yield* layout(reenteringRequest(root))
      const owner = result.nodes.find((node) => node.id.value === "owner")?.bounds
      assert.isDefined(owner)
      expect(result.transitions).toHaveLength(1)
      const route = Arr.getUnsafe(result.transitions, 0)
      expect(route.transitionId.value).toBe("reenter")
      expect(route.sections.map((section) => section.terminal)).toEqual([false, true])
      const [outside, continuation] = route.sections
      assert.isDefined(outside)
      assert.isDefined(continuation)
      expect(outside.bends.length).toBeGreaterThanOrEqual(2)
      expect(
        outside.bends.some(
          ({ x, y }) =>
            x < owner.x || x > owner.x + owner.width || y < owner.y || y > owner.y + owner.height,
        ),
      ).toBe(true)
      expect(distance(outside.end, continuation.start)).toBeLessThanOrEqual(1)
      expect(result.nodes.map(({ id }) => id.value)).not.toContain("__motive_layout_root__")
    }
  }).pipe(Effect.provide(live)),
)

it.effect("runs both directions through the default module Worker and terminates it exactly once", () =>
  Effect.gen(function* () {
    const workers: Array<ElkPort> = []
    vi.stubGlobal(
      "Worker",
      class extends ElkPort {
        constructor(
          readonly url: URL,
          readonly options: WorkerOptions,
        ) {
          super()
          workers.push(this)
        }
      },
    )
    const request = representativeRequest()
    const result = yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      expect(workers).toHaveLength(1)
      const value = yield* service.layout(request)
      expect((yield* service.dispose)._tag).toBe("LayoutDisposed")
      expect((yield* Effect.flip(service.layout(request)))._tag).toBe("LayoutUnavailable")
      return value
    }).pipe(Effect.provide(LayoutElkjs.layer))
    expect(workers).toHaveLength(1)
    const worker = Arr.getUnsafe(workers, 0)
    expect(worker).toMatchObject({
      url: expect.objectContaining({ pathname: expect.stringMatching(/\/internal\/elk-worker\.js$/) }),
      options: { name: "motive-elk-layout", type: "module" },
      terminations: 1,
    })
    expect(worker.commands).toMatchObject([
      { id: 0, cmd: "register", algorithms: ["layered"] },
      ...["RIGHT", "DOWN"].map((direction, index) => ({
        id: index + 1,
        cmd: "layout",
        graph: { layoutOptions: { "elk.direction": direction } },
        layoutOptions: {},
        options: { logging: false, measureExecutionTime: false },
      })),
    ])
    expect(result.generation).toEqual(request.generation)
    expect(result.anatomySignature).toBe(request.anatomySignature)
    expect(result.transitions.map(({ transitionId }) => transitionId.value)).toEqual([
      "approve",
      "self",
      "internal-targetless",
    ])
    expect(result.transitions[2]?.sections).toEqual([])
  }),
)

it.effect("also speaks the installed Node FakeWorker's postMessage protocol under virtual timers", () =>
  Effect.gen(function* () {
    vi.useFakeTimers()
    class NodePort extends ElkPort {
      override postMessage(message: unknown) {
        this.worker.postMessage(structuredClone(message))
        vi.advanceTimersByTime(0)
      }
    }
    const worker = new NodePort()
    const result = yield* layout(representativeRequest()).pipe(
      Effect.provide(LayoutElkjs.layerWith({ workerFactory: () => worker })),
    )
    expect(result.transitions[0]?.junctions).toHaveLength(1)
    expect(worker.terminations).toBe(1)
  }),
)

it.effect("locates the semantic root port on its sole boundary in both candidates", () =>
  Effect.gen(function* () {
    const request = productionPorts(canvasRootRequest())
    const client = yield* Effect.acquireRelease(
      Effect.sync(() => makeClient(new ElkPort())),
      (elk) => Effect.sync(() => elk.terminate()),
    )
    for (const direction of layoutCandidates) {
      const { graph, index } = toElkGraph(request, direction)
      const result = fromElkGraph(request, direction, yield* client.layout(graph), index)
      expect(result.nodes.filter((value) => value.id.value === "order")).toHaveLength(1)
      const root = result.nodes.find((value) => value.id.value === "order")?.bounds
      const source = result.ports.find((value) => value.id.value === "order:review-out")?.point
      assert.isDefined(root)
      assert.isDefined(source)
      const x = source.x - root.x
      const y = source.y - root.y
      expect(x).toBeGreaterThanOrEqual(-1)
      expect(x).toBeLessThanOrEqual(root.width + 1)
      expect(y).toBeGreaterThanOrEqual(-1)
      expect(y).toBeLessThanOrEqual(root.height + 1)
      expect(
        Math.min(Math.abs(x), Math.abs(x - root.width), Math.abs(y), Math.abs(y - root.height)),
      ).toBeLessThanOrEqual(1)
    }
  }),
)

it.effect(
  "keeps root, recursive, cross-hierarchy and self edges in the absolute root frame within 1px",
  () =>
    Effect.gen(function* () {
      const request = absoluteFrameRequest()
      const result = yield* layout(request)
      const ports = new Map(result.ports.map((value) => [value.id.value, value.point]))
      for (const transition of request.transitions) {
        const route = result.transitions.find((value) => value.transitionId.value === transition.id.value)
        assert.isDefined(route)
        const junctions = route.junctions.map((junction) => junction.point)
        for (const branch of transition.branches) {
          const source = ports.get(branch.sourcePortId.value)
          const target = ports.get(branch.targetPortId.value)
          assert.isDefined(source)
          assert.isDefined(target)
          const sections = route.sections.filter((value) => value.branchId.value === branch.id.value)
          expect(sections.length).toBeGreaterThan(0)
          for (const section of sections) {
            expect(
              Math.min(...[source, ...junctions].map((p) => distance(section.start, p))),
            ).toBeLessThanOrEqual(1)
            expect(
              Math.min(...[target, ...junctions].map((p) => distance(section.end, p))),
            ).toBeLessThanOrEqual(1)
          }
        }
      }
    }).pipe(Effect.provide(live)),
)

it.effect("keeps the multi-target junction and every branch inside their lowest common ancestor", () =>
  Effect.gen(function* () {
    const result = yield* layout(representativeRequest())
    const order = result.nodes.find((node) => node.id.value === "order")?.bounds
    const approve = result.transitions.find(({ transitionId }) => transitionId.value === "approve")
    assert.isDefined(order)
    assert.isDefined(approve)
    expect(approve.junctions).toHaveLength(1)
    expect(approve.junctions[0]?.transitionId.value).toBe("approve")
    expect(approve.sections.map((value) => value.branchId.value)).toEqual([
      "approve:paid",
      "approve:packed",
    ])
    const points = [
      ...approve.junctions.map(({ point }) => point),
      ...approve.sections.flatMap(({ start, bends, end }) => [start, ...bends, end]),
    ]
    for (const { x, y } of points) {
      expect(x).toBeGreaterThanOrEqual(order.x)
      expect(x).toBeLessThanOrEqual(order.x + order.width)
      expect(y).toBeGreaterThanOrEqual(order.y)
      expect(y).toBeLessThanOrEqual(order.y + order.height)
    }
  }).pipe(Effect.provide(live)),
)

it.effect("keeps independent junctions for two declarations leaving the same state", () =>
  Effect.gen(function* () {
    const result = yield* layout(sameSourceRequest())
    const [first, second] = result.transitions
    assert.isDefined(first)
    assert.isDefined(second)
    expect(first.transitionId.value).toBe("approve")
    expect(second.transitionId.value).toBe("second")
    expect(first.junctions).toHaveLength(1)
    expect(second.junctions).toHaveLength(1)
    expect(first.junctions[0]?.point).not.toEqual(second.junctions[0]?.point)
    expect(first.sections[0]?.start).not.toEqual(second.sections[0]?.start)
  }).pipe(Effect.provide(live)),
)

it.effect("produces one rounded digest across 10 fresh workers and 10 warm requests", () =>
  Effect.gen(function* () {
    const workers: Array<ElkPort> = []
    const layer = LayoutElkjs.layerWith({
      workerFactory: () => {
        const port = new ElkPort()
        workers.push(port)
        return port
      },
    })
    const run = layout(representativeRequest())
    const fresh = yield* Effect.forEach(Arr.range(1, 10), () =>
      run.pipe(Effect.provide(layer, { local: true })),
    )
    expect(workers).toHaveLength(10)
    const warm = yield* Effect.forEach(Arr.range(1, 10), () => run).pipe(Effect.provide(layer))
    expect(workers).toHaveLength(11)
    expect(workers.every((worker) => worker.terminations === 1)).toBe(true)
    expect(workers.at(-1)?.commands).toHaveLength(21)
    expect(new Set([...fresh, ...warm].map(digest)).size).toBe(1)
  }),
)

it.effect("routes one shared reentry loop through the owner's boundary port to both descendants", () =>
  Effect.gen(function* () {
    for (const root of [true, false]) {
      const input = productionPorts(reenteringRequest(root, true))
      const result = yield* layout(input)
      const ports = new Map(result.ports.map((port) => [port.id.value, port.point]))
      const exit = ports.get("owner:exit")
      const reentry = ports.get("owner:reentry")
      assert.isDefined(exit)
      assert.isDefined(reentry)
      const route = Arr.getUnsafe(result.transitions, 0)
      const loops = route.sections.filter((section) => !section.terminal)
      expect(loops).toHaveLength(1)
      const loop = Arr.getUnsafe(loops, 0)
      expect(distance(loop.start, exit)).toBeLessThanOrEqual(1)
      expect(distance(loop.end, reentry)).toBeLessThanOrEqual(1)
      const continuations = route.sections.filter((section) => section.terminal)
      expect(continuations.map(({ branchId }) => branchId.value)).toEqual([
        "reenter:target",
        "reenter:peer",
      ])
      for (const section of continuations) {
        const target = ports.get(section.branchId.value === "reenter:target" ? "target:in" : "peer:in")
        assert.isDefined(target)
        expect(distance(section.start, reentry)).toBeLessThanOrEqual(1)
        expect(distance(section.end, target)).toBeLessThanOrEqual(1)
      }
      expect(result.labels.filter((label) => label.id.value === "reenter:label")).toHaveLength(1)
    }
  }).pipe(Effect.provide(live)),
)

it.effect("places one inline label on the multi-target route and keeps the self-loop label clear", () =>
  Effect.gen(function* () {
    const result = yield* layout(representativeRequest())
    const labels = result.labels.filter((value) => value.id.value === "approve:label")
    const selfLabels = result.labels.filter((value) => value.id.value === "self:label")
    expect(labels).toHaveLength(1)
    expect(selfLabels).toHaveLength(1)
    expect(result.labels).toHaveLength(result.nodes.length + 2)
    const approve = Arr.getUnsafe(labels, 0).bounds
    const center = { x: approve.x + approve.width / 2, y: approve.y + approve.height / 2 }
    const self = Arr.getUnsafe(selfLabels, 0).bounds
    const overlaps = (other: Layout.Bounds) =>
      other.x < self.x + self.width &&
      other.x + other.width > self.x &&
      other.y < self.y + self.height &&
      other.y + other.height > self.y
    const paid = result.nodes.find((node) => node.id.value === "paid")
    assert.isDefined(paid)
    expect(overlaps(paid.bounds)).toBe(false)
    expect(
      result.labels
        .filter((label) => label.id.value !== "self:label")
        .some((label) => overlaps(label.bounds)),
    ).toBe(false)
    const route = result.transitions.find((value) => value.transitionId.value === "approve")
    assert.isDefined(route)
    let nearest = Infinity
    for (const section of route.sections) {
      let start = section.start
      for (const end of [...section.bends, section.end]) {
        const left = Math.min(start.x, end.x)
        const right = Math.max(start.x, end.x)
        const top = Math.min(start.y, end.y)
        const bottom = Math.max(start.y, end.y)
        expect(left === right || top === bottom).toBe(true)
        nearest = Math.min(
          nearest,
          Math.hypot(
            Math.max(0, left - center.x, center.x - right),
            Math.max(0, top - center.y, center.y - bottom),
          ),
        )
        expect(
          left < self.x + self.width && right > self.x && top < self.y + self.height && bottom > self.y,
        ).toBe(false)
        start = end
      }
    }
    expect(nearest).toBeLessThanOrEqual(1)
  }).pipe(Effect.provide(live)),
)

it.effect("correlates concurrent generations when all four worker replies arrive in reverse order", () =>
  Effect.gen(function* () {
    class Reversed extends ElkPort {
      readonly pending: Array<unknown> = []
      override postMessage(message: unknown) {
        if (this.commands.length === 0) {
          super.postMessage(message)
          return
        }
        this.pending.push(message)
        if (this.pending.length === 4) {
          for (const command of this.pending.reverse()) super.postMessage(command)
        }
      }
    }
    const worker = new Reversed()
    const [order, door] = yield* Effect.all(
      [layout(representativeRequest()), layout(initialCycleRequest())],
      { concurrency: 2 },
    ).pipe(Effect.provide(LayoutElkjs.layerWith({ workerFactory: () => worker })))
    expect(worker.commands).toMatchObject([{ id: 0 }, { id: 4 }, { id: 3 }, { id: 2 }, { id: 1 }])
    expect(order.generation.value).toBe(7)
    expect(order.nodes[0]?.id.value).toBe("order")
    expect(door.generation.value).toBe(17)
    expect(door.nodes[0]?.id.value).toBe("door")
    expect(worker.terminations).toBe(1)
  }),
)

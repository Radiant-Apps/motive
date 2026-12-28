import { describe, expect, it } from "vitest"
import type { DiagramCameraState, SemanticLodTier } from "../src/Contracts.js"
import { advanceFlight, flyTo } from "../src/diagram/CameraMotion.js"
import {
  advanceSpring,
  cameraTransform,
  dragSpring,
  fitBoundsToViewport,
  maxZoom,
  minZoom,
  panBy,
  pinchCamera,
  resolveLod,
  retargetSpring,
  screenToWorld,
  snapCamera,
  wheelCamera,
  worldToScreen,
  zoomToCursor,
  type Point,
  type Viewport,
} from "../src/Diagram.js"

function seeded(seed: number) {
  let value = seed
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 2 ** 32
  }
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const stage = { width: 1280, height: 800 }
const start = { cx: -437.25, cy: 82.7, zoom: 1.25, dpr: 1.5 }

describe("World camera", () => {
  it("falsifies a zoom that holds the origin instead of the cursor", () => {
    const anchor = { x: 177.5, y: 642.25 }
    const error = (next: DiagramCameraState) =>
      distance(screenToWorld(start, stage, anchor), screenToWorld(next, stage, anchor))
    const correct = zoomToCursor(start, stage, anchor, -120)
    const origin = cameraTransform(start, stage)
    const broken = {
      ...correct,
      cx: (stage.width / 2 - origin.tx) / correct.zoom,
      cy: (stage.height / 2 - origin.ty) / correct.zoom,
    }
    expect(error(correct)).toBeLessThan(0.01)
    expect(error(broken)).toBeGreaterThan(100)
    console.info("planted origin drift", error(broken))
  })
  it("keeps the exact point under the cursor through 1,000 seeded zoom, pan, resize and DPR sequences", () => {
    const random = seeded(0x8a5e2026)
    const viewport = (): Viewport => ({ width: 320 + random() * 2240, height: 300 + random() * 1700 })
    const cursor = (view: Viewport): Point => ({ x: random() * view.width, y: random() * view.height })
    let worst = 0
    let total = 0
    let invalid = 0
    const stops = new Set<number>()
    const dprs = new Set<number>()
    for (let i = 0; i < 1000; i++) {
      let view = viewport()
      let camera: DiagramCameraState = {
        cx: random() * 10000 - 5000,
        cy: random() * 10000 - 5000,
        zoom: 0.08 + random() * 3.92,
        dpr: 1,
      }
      for (let j = 0; j < 24; j++) {
        if (j % 3 === 0) {
          view = viewport()
          const dpr = (i + j / 3) % 3
          camera = { ...camera, dpr: dpr === 0 ? 1 : dpr === 1 ? 1.5 : 2 }
          dprs.add(camera.dpr)
        }
        const point = cursor(view)
        const delta = { x: random() * 200 - 100, y: random() * 200 - 100 }
        const before = screenToWorld(camera, view, point)
        camera = panBy(camera, delta)
        const moved = worldToScreen(camera, view, before)
        worst = Math.max(
          worst,
          distance({ x: point.x + delta.x, y: point.y + delta.y }, moved) / camera.zoom,
        )
        const world = screenToWorld(camera, view, point)
        const dy = j === 0 ? 10000 : j === 1 ? -10000 : (random() - 0.5) * 1500
        camera = zoomToCursor(camera, view, point, dy)
        const after = screenToWorld(camera, view, point)
        const inverse = worldToScreen(camera, view, after)
        if (![...Object.values(camera), after.x, after.y, inverse.x, inverse.y].every(Number.isFinite))
          invalid++
        if (camera.zoom < minZoom || camera.zoom > maxZoom) throw new Error("Zoom escaped limits")
        if (camera.zoom === minZoom || camera.zoom === maxZoom) stops.add(camera.zoom)
        worst = Math.max(worst, distance(world, after), distance(inverse, point) / camera.zoom)
        total++
      }
    }
    console.info("camera sequences", { seed: "8a5e2026", sequences: 1000, total, worst, invalid })
    expect([...dprs]).toEqual([1, 1.5, 2])
    expect([...stops]).toEqual([0.08, 4])
    expect(invalid).toBe(0)
    expect(worst).toBeLessThan(0.01)
  })

  it("normalizes fractional pan, ctrl-wheel pinch, mouse line and page detents", () => {
    const focal = { x: 257, y: 622 }
    const pan = { deltaX: 0.25, deltaY: -0.375, deltaMode: 0, ctrlKey: false }
    expect(wheelCamera(start, stage, focal, pan)).toEqual(panBy(start, { x: -0.25, y: 0.375 }))
    const ctrl = wheelCamera(start, stage, focal, { ...pan, ctrlKey: true })
    expect(ctrl.zoom).toBeCloseTo(1.25 * Math.exp(0.00375), 12)
    expect(wheelCamera(start, stage, focal, { ...pan, deltaMode: 1, deltaY: 3 })).toEqual(
      zoomToCursor(start, stage, focal, 48),
    )
    expect(wheelCamera(start, stage, focal, { ...pan, deltaMode: 2, deltaY: -1 }).zoom).toBe(4)
  })

  it("translates and scales between pinch centroids even when one sample is degenerate", () => {
    const p = { x: 120, y: 74 }
    const world = screenToWorld(start, stage, p)
    const next = pinchCamera(
      start,
      stage,
      [
        { x: 110, y: 74 },
        { x: 130, y: 74 },
      ],
      [
        { x: 200, y: 70 },
        { x: 200, y: 110 },
      ],
    )
    expect(next.zoom).toBe(2.5)
    expect(distance(worldToScreen(next, stage, world), { x: 200, y: 90 })).toBeLessThan(1e-9)
    const collapsed = pinchCamera(start, stage, [p, p], [p, p])
    expect(collapsed).toEqual(start)
  })

  it("reserves a quarter of fitted canvas, centers offset rectangles, and snaps the resting transform", () => {
    const rect = { x: 50, y: -30, width: 1600, height: 1000 }
    const camera = fitBoundsToViewport(rect, stage, 1.5)
    const center = worldToScreen(camera, stage, { x: 850, y: 470 })
    expect(distance(center, { x: 640, y: 400 })).toBeLessThan(0.5)
    expect(
      (rect.width * rect.height * camera.zoom ** 2) / (stage.width * stage.height),
    ).toBeLessThanOrEqual(0.75)
    expect(fitBoundsToViewport({ width: 64, height: 44 }, stage).zoom).toBe(1)
    for (const dpr of [1, 1.5, 2]) {
      const { tx, ty } = cameraTransform(snapCamera({ ...start, dpr }, stage), stage)
      for (const value of [tx, ty]) expect(value * dpr).toBeCloseTo(Math.round(value * dpr), 10)
    }
  })
})

describe("Motion and detail", () => {
  it("hands all moving camera axes to a new target continuously and snaps only the final translation", () => {
    const goal = { cx: 162.41, cy: 207.77, zoom: 2.12345, dpr: 1.5 }
    const first = advanceFlight(flyTo(start, stage, goal), stage, 0.08)
    if (!first.flight) throw new Error("Expected a moving camera")
    const end = { cx: 93.25, cy: -25.158, zoom: 0.72894, dpr: 1.5 }
    const reversed = flyTo(first.camera, stage, end, first.flight)
    const dt = 1e-8
    const step = advanceFlight(reversed, stage, dt)
    if (!step.flight) throw new Error("Expected a retargeted flight")
    for (const axis of ["x", "y", "scale"] as const) {
      expect(reversed[axis].velocity).toBe(first.flight[axis].velocity)
      expect(reversed[axis].position).toBe(first.flight[axis].position)
      const derivative = (step.flight[axis].position - reversed[axis].position) / dt
      expect(derivative).toBeCloseTo(first.flight[axis].velocity, 1)
    }
    const resting = advanceFlight(reversed, stage, 2)
    expect(resting.flight).toBeUndefined()
    expect(resting.camera).toEqual(snapCamera(end, stage))
    expect(resting.camera.zoom).toBe(end.zoom)
  })
  it("settles 98% in 292ms and is independent of frame subdivision", () => {
    const launch = retargetSpring(dragSpring(0), 100)
    const direct = advanceSpring(launch, 0.292)
    expect(direct.position).toBeCloseTo(98, 1)
    let subdivided = launch
    for (let frame = 0; frame < 35; frame++) subdivided = advanceSpring(subdivided, 0.292 / 35)
    expect(subdivided.position).toBeCloseTo(direct.position, 10)
    expect(subdivided.velocity).toBeCloseTo(direct.velocity, 10)
  })
  it("retains velocity on retarget, follows drag 1:1 and settles instantly under reduced motion", () => {
    const flight = advanceSpring(retargetSpring(dragSpring(-10), 30.68), 0.09)
    const reversed = retargetSpring(flight, -42.75)
    expect(reversed.position).toBe(flight.position)
    expect(reversed.velocity).toBeGreaterThan(0)
    expect(reversed.velocity).toBe(flight.velocity)
    const dt = 1e-8
    expect((advanceSpring(reversed, dt).position - flight.position) / dt).toBeCloseTo(flight.velocity, 3)
    expect(dragSpring(0.318)).toEqual({ position: 0.318, velocity: 0, target: 0.318 })
    expect(advanceSpring(flight, 0, 1.5, "reduced")).toEqual(dragSpring(46 / 1.5))
    expect(advanceSpring(flight, 1, 2)).toEqual(dragSpring(30.5))
  })
  it("holds both zoom dead bands and permits large one-frame jumps", () => {
    expect([0.34, 0.35, 0.79, 0.8].map((zoom) => resolveLod(zoom))).toEqual([
      "macro",
      "mid",
      "mid",
      "focus",
    ])
    const bands: readonly [SemanticLodTier, number, number][] = [
      ["macro", 0.35, 0.019],
      ["mid", 0.35, 0.019],
      ["mid", 0.78, 0.039],
      ["focus", 0.78, 0.039],
    ]
    for (const [tier, center, amplitude] of bands) {
      for (let j = 0; j < 100; j++) expect(resolveLod(center + Math.sin(j) * amplitude, tier)).toBe(tier)
    }
    expect(resolveLod(1, "macro")).toBe("focus")
    expect(resolveLod(0.08, "focus")).toBe("macro")
    expect(resolveLod(0.37, "macro")).toBe("mid")
    expect(resolveLod(0.74, "focus")).toBe("focus")
  })
})

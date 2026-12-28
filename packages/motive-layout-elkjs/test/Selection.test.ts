import * as Layout from "@radiantops/motive-ui/Layout"
import * as Struct from "effect/Struct"
import { describe, expect, it } from "vitest"
import { chooseCandidate, fittedScale, measureCandidate } from "../src/internal/selection.js"
import type { CandidateLayout } from "../src/internal/translate.js"
import { id, node, request, size } from "./support/request.js"

const p = (x: number, y: number) => new Layout.Point({ x, y })

const route = (
  name: string,
  start: Layout.Point,
  end: Layout.Point,
  bends: ReadonlyArray<Layout.Point> = [],
  branchId = "branch",
) =>
  new Layout.RoutedTransition({
    transitionId: id(name),
    sections: [
      new Layout.RoutedSection({
        id: id(`${name}:section`),
        branchId: id(branchId),
        order: 0,
        terminal: true,
        start,
        bends,
        end,
      }),
    ],
    junctions: [],
  })

const base = new Layout.LayoutRequest(
  Struct.assign(request(1, "tournament", [], []), {
    viewport: new Layout.ViewportConstraint({ width: 130, height: 130, padding: 10 }),
  }),
)

interface Geometry {
  readonly extent?: number
  readonly routes?: ReadonlyArray<Layout.RoutedTransition>
  readonly labels?: ReadonlyArray<Layout.PositionedLabel>
  readonly nodes?: ReadonlyArray<Layout.PositionedNode>
}

const candidate = (direction: Layout.LayoutCandidate, geometry: Geometry): CandidateLayout => ({
  generation: base.generation,
  anatomySignature: base.anatomySignature,
  candidate: direction,
  contentSize: size(geometry.extent ?? 110, geometry.extent ?? 110),
  nodes: geometry.nodes ?? [],
  ports: [],
  labels: geometry.labels ?? [],
  transitions: geometry.routes ?? [],
})

const decision = (right: Geometry, down: Geometry, input = base) =>
  chooseCandidate(input, [candidate("right", right), candidate("down", down)]).decision
const measure = (geometry: Geometry, input = base) => measureCandidate(input, candidate("right", geometry))
const horizontal = route("horizontal", p(0, 5), p(10, 5))
const vertical = route("vertical", p(5, 0), p(5, 10))
const diagonal = route("diagonal", p(0, 0), p(10, 10))
const detour = (depth: number, width = 20) =>
  route("detour", p(0, 0), p(width, 0), [p(0, depth), p(width, depth)])
const gross = detour(100)

describe("direction tournament", () => {
  it("admits orthogonal geometry before crossings or fit", () => {
    expect(decision({ routes: [diagonal] }, { extent: 1000, routes: [horizontal, vertical] })).toEqual({
      direction: "down",
      tier: "admission",
    })
  })

  it("counts non-orthogonal segments before crossings when both are inadmissible", () => {
    const two = route("two", p(0, 0), p(4, 0), [p(2, 3)])
    expect(measure({ routes: [two] }).nonOrthogonal).toBe(2)
    expect(decision({ routes: [diagonal, vertical] }, { routes: [two] })).toEqual({
      direction: "right",
      tier: "nonOrthogonal",
    })
  })

  it("ranks fewer crossings above a material gain in fit", () => {
    expect(decision({ extent: 10, routes: [horizontal, vertical] }, { extent: 1000 })).toEqual({
      direction: "down",
      tier: "crossings",
    })
  })

  it("ranks an exact 1.1x fit gain above a gross route", () => {
    expect(measure({ extent: 100 }).fit).toBe(1.1)
    expect(measure({ routes: [gross] }).grossRoutes).toBe(1)
    expect(decision({ extent: 100, routes: [gross] }, { extent: 110 })).toEqual({
      direction: "right",
      tier: "materialFit",
    })
  })

  it("prefers fewer gross routes below the material threshold", () => {
    expect(decision({ extent: 100, routes: [gross] }, { extent: 109.99 })).toEqual({
      direction: "down",
      tier: "grossRoutes",
    })
  })

  it("uses exact fit before bends once gross routes tie", () => {
    expect(decision({ extent: 109, routes: [detour(10)] }, { extent: 110 })).toEqual({
      direction: "right",
      tier: "fit",
    })
  })

  it("ranks bends ahead of route excess", () => {
    const three = route("three", p(0, 0), p(20, 0), [p(2, 0), p(4, 0), p(6, 0)])
    expect(decision({ routes: [detour(10)] }, { routes: [three] })).toEqual({
      direction: "right",
      tier: "bends",
    })
  })

  it("uses lower route excess before the down tie break", () => {
    expect(decision({ routes: [detour(5)] }, { routes: [detour(20)] })).toEqual({
      direction: "right",
      tier: "routeExcess",
    })
  })

  it("favors down on a tie regardless of input order or sub-tolerance fit noise", () => {
    const right = candidate("right", { extent: 110 - 1e-10 })
    const down = candidate("down", {})
    for (const pair of [
      [right, down],
      [down, right],
    ]) {
      expect(chooseCandidate(base, pair).decision).toEqual({ direction: "down", tier: "downTieBreak" })
    }
    expect(decision({}, {})).toEqual({ direction: "down", tier: "downTieBreak" })
    expect(() => chooseCandidate(base, [right])).toThrow("Expected two layout candidates")
  })

  it("counts excess over both the minimum length and 128px as gross", () => {
    expect(measure({ routes: [detour(64)] }).grossRoutes).toBe(0)
    expect(measure({ routes: [detour(65)] }).grossRoutes).toBe(1)
    expect(measure({ routes: [detour(100, 200)] }).grossRoutes).toBe(0)
    expect(measure({ routes: [detour(100, 199)] }).routes).toEqual([
      {
        transitionId: "detour",
        branchId: "branch",
        routedLength: 399,
        minimumLength: 199,
        excess: 200,
        gross: true,
      },
    ])
  })

  it("measures a multi-section branch once, in section order", () => {
    const route = new Layout.RoutedTransition({
      transitionId: id("reentry"),
      junctions: [],
      sections: [
        new Layout.RoutedSection({
          id: id("in"),
          branchId: id("a"),
          order: 1,
          terminal: true,
          start: p(10, 0),
          end: p(5, 0),
          bends: [],
        }),
        new Layout.RoutedSection({
          id: id("out"),
          branchId: id("a"),
          order: 0,
          terminal: false,
          start: p(0, 0),
          end: p(10, 0),
          bends: [],
        }),
      ],
    })
    expect(measure({ routes: [route] }).routes).toEqual([
      {
        transitionId: "reentry",
        branchId: "a",
        routedLength: 15,
        minimumLength: 5,
        excess: 10,
        gross: false,
      },
    ])
  })

  it("clamps fit at zero when viewport padding consumes either axis", () => {
    const input = new Layout.LayoutRequest(
      Struct.assign(base, {
        viewport: new Layout.ViewportConstraint({ width: 10, height: 100, padding: 5 }),
      }),
    )
    expect(fittedScale(input, candidate("right", {}))).toBe(0)
  })
})

describe("admission boundaries", () => {
  const bounds = (x: number, y: number, extent: number) =>
    new Layout.Bounds({ x, y, width: extent, height: extent })
  const labels = (offset: number) => [
    new Layout.PositionedLabel({ id: id("left"), bounds: bounds(0, 0, 20) }),
    new Layout.PositionedLabel({ id: id("right"), bounds: bounds(offset, 0, 20) }),
  ]

  it("counts overlapping labels but allows touching and sub-epsilon overlap", () => {
    expect(measure({ labels: labels(20) }).labelCollisions).toBe(0)
    expect(measure({ labels: labels(20 - 1e-8) }).labelCollisions).toBe(0)
    expect(measure({ labels: labels(20 - 1e-6) }).labelCollisions).toBe(1)
    expect(decision({ labels: labels(10) }, { extent: 1000, labels: labels(20) })).toEqual({
      direction: "down",
      tier: "admission",
    })
  })

  it("rejects escaped or missing children and permits contact with the parent boundary", () => {
    const input = request(1, "tournament", [node("root", 0, [], [node("child", 0, [])])], [])
    const parent = new Layout.PositionedNode({ id: id("root"), bounds: bounds(0, 0, 100) })
    const nodes = (x: number, y: number) => [
      parent,
      new Layout.PositionedNode({ id: id("child"), bounds: bounds(x, y, 20) }),
    ]
    expect(measure({ nodes: [parent] }, input).containmentFailures).toBe(1)
    expect(measure({ nodes: nodes(-1e-8, 80) }, input).containmentFailures).toBe(0)
    for (const escaped of [nodes(-1, 0), nodes(0, -1), nodes(81, 80), nodes(80, 81)]) {
      expect(measure({ nodes: escaped }, input).containmentFailures).toBe(1)
      expect(decision({ nodes: nodes(80, 80), extent: 1000 }, { nodes: escaped }, input)).toEqual({
        direction: "right",
        tier: "admission",
      })
    }
  })
})

describe("crossing arithmetic", () => {
  it("counts only proper intersections of different transition/branch pairs", () => {
    const cases: ReadonlyArray<readonly [Layout.RoutedTransition, number]> = [
      [vertical, 1],
      [route("parallel", p(0, 6), p(10, 6)), 0],
      [route("collinear", p(2, 5), p(8, 5)), 0],
      [route("endpoint", p(10, 0), p(10, 10)), 0],
      [route("start", p(5, 5), p(5, 10)), 0],
      [route("near endpoint", p(1e-8, 0), p(1e-8, 10)), 0],
      [route("point", p(5, 5), p(5, 5)), 0],
      [route("horizontal", p(5, 0), p(5, 10)), 0],
      [route("horizontal", p(5, 0), p(5, 10), [], "different"), 1],
    ]
    for (const [other, count] of cases)
      expect(measure({ routes: [horizontal, other] }).crossings).toBe(count)
  })

  it("preserves the distinction between semantic ids containing colons", () => {
    const a = route("a:b", p(0, 5), p(10, 5), [], "c")
    const b = route("a", p(5, 0), p(5, 10), [], "b:c")
    expect(measure({ routes: [a, b] }).crossings).toBe(1)
    expect(measure({ routes: [a, b] }).routes).toHaveLength(2)
  })

  it("rejects overflowing vector and origin differences between finite points", () => {
    const max = Number.MAX_VALUE
    for (const routes of [
      [route("h", p(-max, 0), p(max, 0)), vertical],
      [route("h", p(-max, 0), p(-max / 2, 0)), route("v", p(max, -1), p(max, 1))],
    ])
      expect(() => measure({ routes })).toThrow("Layout segment difference must be finite")
  })
})

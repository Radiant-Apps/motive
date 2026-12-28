import * as Layout from "@radiantops/motive-ui/Layout"
import { Array as Arr, Struct } from "effect"
import { assert, describe, expect, it } from "vitest"
import type { ElkExtendedEdge, ElkNode } from "../src/internal/elk-types.js"
import { fromElkGraph, toElkGraph } from "../src/internal/translate.js"
import {
  branch,
  canvasRootRequest,
  id,
  initialCycleRequest,
  node,
  port,
  reenteringRequest,
  representativeRequest,
  request,
  sameSourceRequest,
  size,
  transition,
} from "./support/request.js"

const nodes = (root: ElkNode): ReadonlyArray<ElkNode> => [root, ...root.children.flatMap(nodes)]
const edges = (root: ElkNode) => nodes(root).flatMap((node) => node.edges)

const route = (edge: ElkExtendedEdge): ElkExtendedEdge => ({
  ...edge,
  labels: (edge.labels ?? []).map((label) => ({ ...label, x: 701, y: 503 })),
  sections: [
    {
      id: "one",
      startPoint: { x: 136, y: 102 },
      bendPoints: [{ x: 200, y: 102 }],
      endPoint: { x: 200, y: 150 },
    },
    { id: "two", startPoint: { x: 200, y: 150 }, endPoint: { x: 300, y: 150 } },
  ],
  junctionPoints: edge.id.startsWith("approve::")
    ? [
        { x: 220, y: 180 },
        { x: 200, y: 150 },
      ]
    : [],
})

const layoutGraph = (value: ElkNode): ElkNode => {
  const offsets = new Map([
    ["order", { x: 100, y: 50 }],
    ["payment-region", { x: 20, y: 30 }],
    ["idle", { x: 10, y: 15 }],
  ])
  return Struct.assign(value, {
    ...offsets.get(value.id),
    ports: (value.ports ?? []).map((port) => ({ ...port, x: 5, y: 6, width: 2, height: 2 })),
    children: value.children.map(layoutGraph),
    edges: value.edges.map(route).reverse(),
  })
}

describe("layered graph", () => {
  it("packs parallel layouts with a sibling history default at every width", () => {
    const standard = representativeRequest()
    const order = standard.roots[0]!
    const withHistory = node("order", 0, [], [...order.children, node("history", 2, [])])
    const mixed = request(8, "parallel-history", [withHistory], [])
    const viewport = new Layout.ViewportConstraint({ width: 525, height: 472, padding: 12 })
    const narrow = (value: Layout.LayoutRequest) =>
      new Layout.LayoutRequest(Struct.assign(value, { viewport }))
    for (const direction of ["down", "right"] as const) {
      const strategy = "org.eclipse.elk.layered.layering.strategy"
      const ranking = (value: Layout.LayoutRequest) =>
        toElkGraph(value, direction).graph.children[0]?.layoutOptions?.[strategy]
      expect(ranking(narrow(mixed))).toBe("LONGEST_PATH")
      expect(ranking(narrow(standard))).toBeUndefined()
      expect(ranking(mixed)).toBe("LONGEST_PATH")
      expect(ranking(standard)).toBeUndefined()
    }
  })

  it("keeps the initial transition forward when ELK breaks a cycle", () => {
    const { graph } = toElkGraph(initialCycleRequest(), "right")
    const priorities = new Map(edges(graph).map((edge) => [edge.id, edge.layoutOptions]))
    const straight = { "org.eclipse.elk.layered.priority.straightness": "100" }
    expect(priorities.get("initial-transition::branch::initial-locked")).toEqual(straight)
    expect(priorities.get("unlock::branch::unlock-unlocked")).toEqual({
      ...straight,
      "org.eclipse.elk.layered.priority.direction": "100",
    })
    expect(priorities.get("lock::branch::lock-locked")).toEqual(straight)
  })

  it("reserves fixed containment clearance, resizes ported leaves and lets ELK place ports", () => {
    const { graph } = toElkGraph(initialCycleRequest(), "down")
    const byId = new Map(nodes(graph).map((value) => [value.id, value]))
    expect(graph.layoutOptions).toMatchObject({
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "org.eclipse.elk.json.edgeCoords": "ROOT",
      "elk.layered.mergeEdges": "true",
      "elk.randomSeed": "1",
      "elk.padding": "[top=24,left=24,bottom=24,right=24]",
      "elk.layered.edgeLabels.centerLabelPlacementStrategy": "MEDIAN_LAYER",
      "elk.layered.edgeLabels.sideSelection": "SMART_DOWN",
      "org.eclipse.elk.spacing.edgeEdge": "12",
      "org.eclipse.elk.spacing.portPort": "20",
      "org.eclipse.elk.layered.spacing.edgeEdgeBetweenLayers": "10",
      "org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers": "14",
      "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "10",
    })
    expect(byId.get("door")?.layoutOptions?.["org.eclipse.elk.padding"]).toBe(
      "[top=48,left=28,bottom=28,right=28]",
    )
    expect(byId.get("locked")?.layoutOptions).toMatchObject({
      "org.eclipse.elk.padding": "[top=16,left=28,bottom=28,right=28]",
      "org.eclipse.elk.nodeSize.constraints": "[PORTS,MINIMUM_SIZE]",
      "org.eclipse.elk.nodeSize.minimum": "(120,80)",
    })
    expect(byId.get("initial")?.layoutOptions?.["org.eclipse.elk.nodeSize.constraints"]).toBeUndefined()
    expect(byId.get("locked")?.ports?.[0]?.layoutOptions).toBeUndefined()
    for (const edge of edges(graph)) {
      expect(edge.labels?.[0]?.layoutOptions).toEqual({
        "org.eclipse.elk.edgeLabels.inline": "true",
        "org.eclipse.elk.edgeLabels.placement": "CENTER",
      })
    }
  })

  it("retains exactly one semantic root below the private canvas and echoes only its geometry", () => {
    const input = canvasRootRequest()
    const { graph, index } = toElkGraph(input, "right")
    expect(graph.id).toBe("__motive_layout_root__")
    expect(graph.children.map(({ id }) => id)).toEqual(["order"])
    const owner = Arr.getUnsafe(graph.children, 0)
    expect(owner.ports?.map((value) => value.id)).toContain("order:review-out")
    expect(owner.edges.map((edge) => edge.id)).toContain("review::branch::review:packed")
    const result = fromElkGraph(input, "right", layoutGraph(graph), index)
    expect(result.nodes.map((value) => value.id.value)).toEqual([
      "order",
      "payment-region",
      "idle",
      "paid",
      "fulfillment-region",
      "packed",
    ])
    expect(result.ports.find((port) => port.id.value === "order:review-out")?.point).toEqual({
      x: 106,
      y: 57,
    })
    expect(JSON.stringify(result)).not.toContain("__motive_layout_root__")
  })

  it("keeps branches in their common ancestor, self edges on the state and targetless transitions unrouted", () => {
    const input = representativeRequest()
    const { graph, index } = toElkGraph(input, "right")
    const order = Arr.getUnsafe(graph.children, 0)
    const paid = nodes(graph).find((value) => value.id === "paid")
    expect(graph.edges).toEqual([])
    expect(order.edges.map((edge) => edge.sources)).toEqual([["idle:out"], ["idle:out"]])
    expect(order.edges.map((edge) => edge.labels?.length ?? 0)).toEqual([1, 0])
    expect(paid?.edges.map((edge) => edge.id)).toEqual(["self::branch::self:paid"])
    expect(edges(graph)).toHaveLength(3)
    const result = fromElkGraph(input, "right", layoutGraph(graph), index)
    expect(result.transitions.map((value) => value.transitionId.value)).toEqual([
      "approve",
      "self",
      "internal-targetless",
    ])
    const [approve, self, internal] = result.transitions
    assert.isDefined(approve)
    expect(approve.sections.map((value) => value.branchId.value)).toEqual([
      "approve:paid",
      "approve:paid",
      "approve:packed",
      "approve:packed",
    ])
    expect(approve.sections.map((value) => value.order)).toEqual([0, 1, 2, 3])
    expect(approve.sections.map((value) => value.terminal)).toEqual([false, true, false, true])
    expect(
      approve.junctions.map((value) => [value.id.value, value.transitionId.value, value.point]),
    ).toEqual([
      ["approve::junction::0", "approve", { x: 200, y: 150 }],
      ["approve::junction::1", "approve", { x: 220, y: 180 }],
    ])
    expect(self?.sections.map((value) => value.terminal)).toEqual([false, true])
    expect(internal?.sections).toEqual([])
    expect(internal?.junctions).toEqual([])
  })

  it("translates nested port centers and node labels once, leaving edge labels and routes in root coordinates", () => {
    const input = representativeRequest()
    const { graph, index } = toElkGraph(input, "right")
    const result = fromElkGraph(input, "right", layoutGraph(graph), index)
    const source = result.ports.find((value) => value.id.value === "idle:out")
    expect(source?.point).toEqual({ x: 136, y: 102 })
    expect(result.transitions[0]?.sections[0]?.start).toEqual(source?.point)
    expect(result.transitions[0]?.sections[0]?.bends).toEqual([{ x: 200, y: 102 }])
    expect(result.transitions[0]?.sections[0]?.end).toEqual({ x: 200, y: 150 })
    expect(result.labels.find((value) => value.id.value === "idle:label")?.bounds).toEqual({
      x: 138,
      y: 99,
      width: 72,
      height: 20,
    })
    expect(result.labels.find((value) => value.id.value === "approve:label")?.bounds).toEqual({
      x: 701,
      y: 503,
      width: 80,
      height: 20,
    })
  })

  it("retains the measured gap between a title and a stay label", () => {
    const owner = node("owner", 0, [])
    const stay = new Layout.MeasuredLabel({ id: id("stay"), ownerId: owner.id, size: size(64, 18) })
    const root = new Layout.LayoutNode(Struct.assign(owner, { labels: [...owner.labels, stay] }))
    const { graph } = toElkGraph(request(99, "labels", [root], []), "down")
    expect(graph.children[0]?.labels?.map((label) => [label.y, label.height])).toEqual([
      [4, 20],
      [32, 18],
    ])
  })

  it("separates different declarations by port while sharing branches of each declaration", () => {
    const { graph } = toElkGraph(sameSourceRequest(), "down")
    expect(edges(graph).map((edge) => edge.sources)).toEqual([
      ["idle:out"],
      ["idle:out"],
      ["second:out"],
      ["second:out"],
    ])
    expect(new Set(edges(graph).flatMap((edge) => edge.targets)).size).toBe(4)
  })

  it("allows direct routes from an internal transition anchor", () => {
    const anchor = node("anchor", 0, [port("out", "anchor")], [], "TransitionAnchor")
    const target = node("target", 1, [port("in", "target")])
    const owner = node("owner", 0, [], [anchor, target])
    const input = request(
      9,
      "anchor",
      [owner],
      [transition("direct", "owner", [branch("branch", "out", "in")], 0)],
    )
    const { graph } = toElkGraph(input, "right")
    expect(graph.children[0]?.edges[0]?.sources).toEqual(["out"])
    expect(
      graph.children[0]?.children[0]?.layoutOptions?.["org.eclipse.elk.nodeSize.constraints"],
    ).toBeUndefined()
  })

  it("refuses incomplete or unrecognized worker geometry", () => {
    const input = representativeRequest()
    const { graph, index } = toElkGraph(input, "down")
    expect(() => fromElkGraph(input, "down", graph, index)).toThrow("Missing ELK route")
    const laidOut = layoutGraph(graph)
    const unexpected = Struct.assign(laidOut, { children: [laidOut] })
    expect(() => fromElkGraph(input, "down", unexpected, index)).toThrow("Unexpected ELK shape")
  })
})

describe("reentry", () => {
  it("uses one labelled outside loop and one inward continuation per target at either depth", () => {
    for (const atRoot of [true, false]) {
      for (const multi of [true, false]) {
        const input = reenteringRequest(atRoot, multi)
        const { graph, index } = toElkGraph(input, "right")
        const outside = atRoot ? graph : Arr.getUnsafe(graph.children, 0)
        const owner = Arr.getUnsafe(outside.children, 0)
        expect(owner.id).toBe("owner")
        expect(outside.edges).toHaveLength(1)
        expect(outside.edges[0]).toMatchObject({
          id: "reenter::reentry::reenter:target",
          sources: ["owner:exit"],
          targets: ["owner:reentry"],
          labels: [{ id: "reenter:label" }],
        })
        expect(owner.edges.map((edge) => edge.targets)).toEqual(
          multi ? [["target:in"], ["peer:in"]] : [["target:in"]],
        )
        for (const edge of owner.edges) {
          expect(edge.sources).toEqual(["owner:reentry"])
          expect(edge.labels).toBeUndefined()
        }
        const result = fromElkGraph(input, "right", layoutGraph(graph), index)
        expect(result.transitions).toHaveLength(1)
        const route = Arr.getUnsafe(result.transitions, 0)
        expect(route.transitionId.value).toBe("reenter")
        expect(route.sections.slice(0, 2).map((value) => value.terminal)).toEqual([false, false])
        expect(
          route.sections.filter((value) => value.terminal).map((value) => value.branchId.value),
        ).toEqual(multi ? ["reenter:target", "reenter:peer"] : ["reenter:target"])
      }
    }
  })

  it("rejects wrong owners, the same exit and reentry, missing branches, mixed exits and non-descendants", () => {
    const input = reenteringRequest(false, true)
    const valid = branch("one", "owner:exit", "target:in")
    const invalid = (branches: ReadonlyArray<Layout.TransitionBranch>, reentry = "owner:reentry") =>
      new Layout.LayoutRequest(
        Struct.assign(input, {
          transitions: [
            transition("invalid", "owner", branches, 0, { _tag: "Reentering", reentryPortId: id(reentry) }),
          ],
        }),
      )
    for (const bad of [
      invalid([]),
      invalid([valid], "target:in"),
      invalid([valid], "owner:exit"),
      invalid([branch("one", "target:in", "peer:in")]),
      invalid([valid, branch("two", "owner:reentry", "peer:in", 1)]),
      invalid([branch("one", "owner:exit", "owner:reentry")]),
      invalid([branch("one", "owner:exit", "missing")]),
    ]) {
      expect(() => toElkGraph(bad, "right")).toThrow(
        "requires one owner exit, one owner re-entry, and proper-descendant targets",
      )
    }
    const direct = new Layout.LayoutRequest(
      Struct.assign(input, {
        transitions: [transition("reenter", "owner", [valid], 0)],
      }),
    )
    expect(edges(toElkGraph(direct, "right").graph).map((edge) => edge.id)).toEqual([
      "reenter::branch::one",
    ])
  })
})

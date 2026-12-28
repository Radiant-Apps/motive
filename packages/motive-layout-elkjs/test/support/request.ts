import * as Layout from "@radiantops/motive-ui/Layout"
import * as Arr from "effect/Array"
import * as Struct from "effect/Struct"

export const id = (value: string) => new Layout.SemanticId({ value })
export const size = (width: number, height: number) => new Layout.Size({ width, height })
export const port = (name: string, owner: string, width = 8) =>
  new Layout.LayoutPort({ id: id(name), ownerId: id(owner), size: size(width, width) })

export const label = (owner: string, width: number, height: number) =>
  new Layout.MeasuredLabel({ id: id(`${owner}:label`), ownerId: id(owner), size: size(width, height) })

export const node = (
  name: string,
  documentOrder: number,
  ports: ReadonlyArray<Layout.LayoutPort>,
  children: ReadonlyArray<Layout.LayoutNode> = [],
  role: Layout.ContainmentRole = "State",
): Layout.LayoutNode =>
  new Layout.LayoutNode({
    id: id(name),
    role,
    documentOrder,
    size: children.length === 0 ? size(120, 80) : size(360, 220),
    labels: [label(name, 72, 20)],
    ports,
    children: children.map((child) => new Layout.LayoutNode(Struct.assign(child, { parentId: id(name) }))),
  })

export const branch = (name: string, source: string, target: string, documentOrder = 0) =>
  new Layout.TransitionBranch({
    id: id(name),
    sourcePortId: id(source),
    targetPortId: id(target),
    documentOrder,
  })

export const transition = (
  name: string,
  owner: string,
  branches: ReadonlyArray<Layout.TransitionBranch>,
  documentOrder: number,
  routing: Layout.TransitionRouting = { _tag: "Direct" },
) =>
  new Layout.LayoutTransition({
    id: id(name),
    ownerNodeId: id(owner),
    routing,
    label: label(name, routing._tag === "Direct" ? 80 : 96, 20),
    documentOrder,
    branches,
  })

export const request = (
  generation: number,
  anatomySignature: string,
  roots: ReadonlyArray<Layout.LayoutNode>,
  transitions: ReadonlyArray<Layout.LayoutTransition>,
) =>
  new Layout.LayoutRequest({
    generation: new Layout.LayoutGeneration({ value: generation }),
    anatomySignature,
    viewport: new Layout.ViewportConstraint({ width: 1024, height: 768, padding: 24 }),
    roots,
    transitions,
  })

export const representativeRequest = (): Layout.LayoutRequest => {
  const idle = node("idle", 0, [port("idle:out", "idle")])
  const paid = node("paid", 1, [
    port("paid:approve-in", "paid"),
    port("paid:self-in", "paid"),
    port("paid:out", "paid"),
  ])
  const packed = node("packed", 0, [port("packed:approve-in", "packed")])
  const payment = node("payment-region", 0, [], [idle, paid], "Region")
  const fulfillment = node("fulfillment-region", 1, [], [packed], "Region")
  return request(
    7,
    "compound-parallel-multitarget-self-internal",
    [node("order", 0, [], [payment, fulfillment])],
    [
      transition(
        "approve",
        "idle",
        [
          branch("approve:paid", "idle:out", "paid:approve-in"),
          branch("approve:packed", "idle:out", "packed:approve-in", 1),
        ],
        0,
      ),
      transition("self", "paid", [branch("self:paid", "paid:out", "paid:self-in")], 1),
      transition("internal-targetless", "paid", [], 2),
    ],
  )
}

export const initialCycleRequest = () =>
  request(
    17,
    "initial-cycle",
    [
      node(
        "door",
        0,
        [],
        [
          node("initial", 0, [port("initial:out", "initial")], [], "Initial"),
          node("locked", 1, [port("locked:in", "locked"), port("locked:out", "locked")]),
          node("unlocked", 2, [port("unlocked:in", "unlocked"), port("unlocked:out", "unlocked")]),
        ],
      ),
    ],
    [
      transition(
        "initial-transition",
        "initial",
        [branch("initial-locked", "initial:out", "locked:in")],
        0,
      ),
      transition("unlock", "locked", [branch("unlock-unlocked", "locked:out", "unlocked:in")], 1),
      transition("lock", "unlocked", [branch("lock-locked", "unlocked:out", "locked:in")], 2),
    ],
  )

const withPorts = (root: Layout.LayoutNode, ports: ReadonlyArray<Layout.LayoutPort>): Layout.LayoutNode =>
  new Layout.LayoutNode(
    Struct.assign(root, {
      ports: [...root.ports, ...ports.filter((value) => value.ownerId.value === root.id.value)],
      children: root.children.map((child) => withPorts(child, ports)),
    }),
  )

export const canvasRootRequest = () => {
  const base = representativeRequest()
  const order = withPorts(Arr.getUnsafe(base.roots, 0), [
    port("order:review-out", "order"),
    port("packed:review-in", "packed"),
  ])
  return request(
    7,
    "canvas-semantic-root-and-recursive-ports",
    [order],
    [
      ...base.transitions,
      transition("review", "order", [branch("review:packed", "order:review-out", "packed:review-in")], 3),
    ],
  )
}

export const sameSourceRequest = () => {
  const base = representativeRequest()
  const order = withPorts(Arr.getUnsafe(base.roots, 0), [
    port("second:out", "idle"),
    port("second:paid-in", "paid"),
    port("second:packed-in", "packed"),
  ])
  return request(
    8,
    "two-transitions-one-source",
    [order],
    [
      Arr.getUnsafe(base.transitions, 0),
      transition(
        "second",
        "idle",
        [
          branch("second:paid", "second:out", "second:paid-in"),
          branch("second:packed", "second:out", "second:packed-in", 1),
        ],
        1,
      ),
    ],
  )
}

export const reenteringRequest = (ownerAtRoot: boolean, multi = false) => {
  const owner = node(
    "owner",
    0,
    [port("owner:exit", "owner"), port("owner:reentry", "owner")],
    [
      node("target", 0, [port("target:in", "target")]),
      ...(multi ? [node("peer", 1, [port("peer:in", "peer")])] : []),
    ],
  )
  const roots = ownerAtRoot ? [owner] : [node("chart", 0, [], [owner])]
  return request(
    ownerAtRoot ? 11 : 12,
    `reentering-${ownerAtRoot ? "root" : "nested"}-${multi ? "multi" : "single"}`,
    roots,
    [
      transition(
        "reenter",
        "owner",
        [
          branch("reenter:target", "owner:exit", "target:in"),
          ...(multi ? [branch("reenter:peer", "owner:exit", "peer:in", 1)] : []),
        ],
        0,
        { _tag: "Reentering", reentryPortId: id("owner:reentry") },
      ),
    ],
  )
}

// The renderer measures 1x1 CSS-pixel port markers. Routed endpoints lie on
// their boundary while Layout.PositionedPort gives their center.
export const productionPorts = (base: Layout.LayoutRequest) => {
  const resize = (value: Layout.LayoutNode): Layout.LayoutNode =>
    new Layout.LayoutNode(
      Struct.assign(value, {
        ports: value.ports.map(
          (measured) => new Layout.LayoutPort(Struct.assign(measured, { size: size(1, 1) })),
        ),
        children: value.children.map(resize),
      }),
    )
  return new Layout.LayoutRequest(Struct.assign(base, { roots: base.roots.map(resize) }))
}

export const absoluteFrameRequest = () => {
  const base = representativeRequest()
  const order = withPorts(Arr.getUnsafe(base.roots, 0), [port("order:out", "order")])
  const audit = node("audit", 1, [port("audit:root-in", "audit"), port("audit:cross-in", "audit")])
  return productionPorts(
    request(
      7,
      "absolute-root-edge-frames",
      [order, audit],
      [
        ...base.transitions,
        transition("root-edge", "order", [branch("root-edge:branch", "order:out", "audit:root-in")], 3),
        transition("cross-edge", "paid", [branch("cross-edge:branch", "paid:out", "audit:cross-in")], 4),
      ],
    ),
  )
}

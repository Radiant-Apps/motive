/** Translate between semantic geometry and ELK's hierarchical graph. */
import * as Layout from "@radiantops/motive-ui/Layout"
import { straighten, type PortEnd } from "./straighten.js"
import type { ElkExtendedEdge, ElkLabel, ElkNode, ElkPoint } from "./elk-types.js"

const rootId = "__motive_layout_root__"
/** The renderer paints a 32-unit title band across the top of every frame. */
const headerBand = 32
const roomy = 28
const spacing = {
  "org.eclipse.elk.spacing.edgeEdge": "12",
  "org.eclipse.elk.spacing.nodeSelfLoop": "18",
  "org.eclipse.elk.spacing.portPort": "20",
}
const centerLabel = {
  "org.eclipse.elk.edgeLabels.inline": "true",
  "org.eclipse.elk.edgeLabels.placement": "CENTER",
}

interface EdgeIdentity {
  readonly transitionId: Layout.SemanticId
  readonly branchId: Layout.SemanticId
  readonly terminalEdge: boolean
}

interface TranslationIndex {
  readonly edgeIdentities: ReadonlyMap<string, EdgeIdentity>
  readonly shapes: ReadonlySet<string>
}

export interface ElkTranslation {
  readonly graph: ElkNode
  readonly index: TranslationIndex
}

export interface CandidateLayout extends Omit<Layout.AcceptedGeometry, "decision"> {
  readonly generation: Layout.LayoutGeneration
  readonly anatomySignature: string
  readonly candidate: Layout.LayoutCandidate
}

interface Container {
  readonly role: Layout.ContainmentRole
  readonly parentId: string | undefined
  readonly edges: Array<ElkExtendedEdge>
}

const padding = (inset: number, top = inset): string =>
  `[top=${top},left=${inset},bottom=${inset},right=${inset}]`

export const toElkGraph = (
  request: Layout.LayoutRequest,
  candidate: Layout.LayoutCandidate,
): ElkTranslation => {
  const direction = candidate === "down" ? "DOWN" : "RIGHT"
  // Deeply nested frames can spend half a small viewport on empty gutters.
  // Keep the full title band, but tighten every other gap by the shorter side.
  const { width, height } = request.viewport
  const narrow = Math.min(width, height * 1.6) < 720
  const inset = narrow ? 16 : roomy
  // Leave visible air between the title rule and the first child or its arrow.
  const top = headerBand + (narrow ? 6 : 16)
  // The last leg of a route carries its arrowhead. Keep the bend clear of it.
  const [edgeEdge, edgeNode, nodeNode] = narrow ? [8, 10, 7] : [10, 14, 10]
  const gaps = {
    "org.eclipse.elk.spacing.edgeNode": narrow ? "12" : "16",
    "org.eclipse.elk.spacing.nodeNode": narrow ? "20" : "28",
    "org.eclipse.elk.layered.spacing.edgeEdgeBetweenLayers": String(edgeEdge),
    "org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers": String(edgeNode),
    "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": String(nodeNode),
  }
  const containers = new Map<string, Container>()
  const portOwners = new Map<string, string>()
  const shapes = new Set<string>()
  const rootEdges: Array<ElkExtendedEdge> = []
  const edgeIdentities = new Map<string, EdgeIdentity>()

  const shapeId = ({ value }: Layout.SemanticId) => {
    if (value === rootId || shapes.has(value)) throw new Error(`Duplicate or reserved layout id ${value}`)
    shapes.add(value)
    return value
  }

  const label = (value: Layout.MeasuredLabel): ElkLabel => ({
    id: shapeId(value.id),
    text: value.id.value,
    width: value.size.width,
    height: value.size.height,
  })

  // A history state beside the regions can otherwise push one entire region
  // into a separate layer. Pack those containers.
  const needsPacking = ({ children }: Layout.LayoutNode) =>
    children.some((child) => child.role === "Region") && children.some((child) => child.role === "State")

  const node = (value: Layout.LayoutNode, parentId?: string, inParallel = false): ElkNode => {
    const id = shapeId(value.id)
    const edges: Array<ElkExtendedEdge> = []
    containers.set(id, { role: value.role, parentId, edges })
    const leaf = value.children.length === 0
    // A frame around leaves still needs the full width for its own title
    // and status. Reclaim the repeated gutters around other frames.
    const parallel = needsPacking(value)
    const enclosesParallel = value.children.some(needsPacking)
    const side =
      narrow && (parallel || enclosesParallel || inParallel)
        ? 16
        : value.children.some((child) => child.children.length)
          ? inset
          : roomy
    const resizable = !leaf
      ? narrow
      : value.ports.length > 0 && value.role !== "Initial" && value.role !== "TransitionAnchor"
    let labelY = 4
    return {
      id,
      width: value.size.width,
      height: value.size.height,
      labels: value.labels.map((measured) => {
        const positioned = { ...label(measured), x: 8, y: labelY }
        labelY += measured.size.height + 8
        return positioned
      }),
      ports: value.ports.map((port) => {
        if (port.ownerId.value !== id) throw new Error(`Port ${port.id.value} does not belong to ${id}`)
        portOwners.set(port.id.value, id)
        return { id: shapeId(port.id), width: port.size.width, height: port.size.height }
      }),
      children: value.children.map((child) => node(child, id, parallel)),
      edges,
      layoutOptions: {
        ...spacing,
        ...gaps,
        "org.eclipse.elk.padding": padding(side, leaf ? 16 : top),
        "elk.direction": direction,
        // A history default into one region adds a predecessor only to
        // that region. Rank from the sinks so sibling regions align.
        ...(parallel
          ? {
              "org.eclipse.elk.layered.layering.strategy": "LONGEST_PATH",
              "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "14",
            }
          : {}),
        // Center the entry and exit layers instead of shifting the whole
        // parallel frame to straighten the history return route.
        ...(enclosesParallel
          ? {
              "org.eclipse.elk.layered.nodePlacement.strategy": "SIMPLE",
            }
          : {}),
        ...(leaf && resizable
          ? { "org.eclipse.elk.spacing.portsSurrounding": "[top=16,left=16,bottom=16,right=16]" }
          : {}),
        ...(resizable
          ? {
              "org.eclipse.elk.nodeSize.constraints": "[PORTS,MINIMUM_SIZE]",
              "org.eclipse.elk.nodeSize.minimum": `(${value.size.width},${value.size.height})`,
            }
          : {}),
      },
    }
  }

  const children = request.roots.map((root) => node(root))
  const isWithin = (nodeId: string, ancestor: string) => {
    let current: string | undefined = nodeId
    while (current !== undefined) {
      if (current === ancestor) return true
      current = containers.get(current)?.parentId
    }
    return false
  }
  const edgesIn = (id: string | undefined) =>
    id === undefined ? rootEdges : (containers.get(id)?.edges ?? rootEdges)
  const portOwner = (id: Layout.SemanticId) => {
    const owner = portOwners.get(id.value)
    if (owner === undefined) throw new Error(`Unknown layout port ${id.value}`)
    return owner
  }

  /** The direct child of a container that holds a node. */
  const childWithin = (nodeId: string, containerId: string | undefined) => {
    let child: string | undefined = nodeId
    while (child !== undefined && containers.get(child)?.parentId !== containerId)
      child = containers.get(child)?.parentId
    return child
  }
  // A chart reads outward from its initial state. Break its cycles that way,
  // but only in the frame whose initial state it is: a nested initial state
  // has no say in the order of the frames around it.
  const initialChildren = new Set<string>()
  for (const { ownerNodeId, branches } of request.transitions) {
    const initial = containers.get(ownerNodeId.value)
    if (initial?.role !== "Initial") continue
    for (const { targetPortId } of branches) {
      const child = childWithin(portOwner(targetPortId), initial.parentId)
      if (child !== undefined) initialChildren.add(child)
    }
  }

  const transitionIds = new Set<string>()
  for (const transition of request.transitions) {
    const owner = transition.ownerNodeId.value
    const { id, branches, routing } = transition
    if (transitionIds.has(id.value)) throw new Error(`Duplicate layout transition ${id.value}`)
    transitionIds.add(id.value)
    if (!containers.has(owner)) throw new Error(`Unknown transition owner ${owner}`)

    const addEdge = (
      containerId: string | undefined,
      kind: "branch" | "reentry" | "continuation",
      branch: Layout.TransitionBranch,
      source: Layout.SemanticId,
      target: Layout.SemanticId,
      labelled: boolean,
    ) => {
      const edgeId = `${id.value}::${kind}::${branch.id.value}`
      if (edgeIdentities.has(edgeId)) throw new Error(`Duplicate layout edge ${edgeId}`)
      edgeIdentities.set(edgeId, {
        transitionId: id,
        branchId: branch.id,
        terminalEdge: kind !== "reentry",
      })
      edgesIn(containerId).push({
        id: edgeId,
        sources: [source.value],
        targets: [target.value],
        ...(labelled ? { labels: [{ ...label(transition.label), layoutOptions: centerLabel }] } : {}),
        ...(kind === "branch"
          ? {
              layoutOptions: {
                "org.eclipse.elk.layered.priority.straightness": "100",
                ...(initialChildren.has(childWithin(owner, containerId) ?? "")
                  ? { "org.eclipse.elk.layered.priority.direction": "100" }
                  : {}),
              },
            }
          : {}),
      })
    }

    const [first] = branches
    if (routing._tag === "Reentering") {
      const reentry = routing.reentryPortId
      if (
        first === undefined ||
        first.sourcePortId.value === reentry.value ||
        portOwners.get(first.sourcePortId.value) !== owner ||
        portOwners.get(reentry.value) !== owner ||
        !branches.every((branch) => {
          const target = portOwners.get(branch.targetPortId.value)
          return (
            branch.sourcePortId.value === first.sourcePortId.value &&
            target !== undefined &&
            target !== owner &&
            isWithin(target, owner)
          )
        })
      ) {
        throw new Error(
          `Re-entering transition ${id.value} requires one owner exit, one owner re-entry, and proper-descendant targets`,
        )
      }
      // The parent owns the single outside loop. The owner's interior owns
      // all continuations, with only their last sections carrying arrows.
      addEdge(containers.get(owner)?.parentId, "reentry", first, first.sourcePortId, reentry, true)
      for (const branch of branches)
        addEdge(owner, "continuation", branch, reentry, branch.targetPortId, false)
      continue
    }
    if (first === undefined) continue

    // Place all branches in one common ancestor and let ELK form junctions
    // at their shared port. Distinct declarations retain distinct ports.
    const targets = branches.map((branch) => portOwner(branch.targetPortId))
    let container: string | undefined = owner
    for (const target of targets) {
      while (container !== undefined && !isWithin(target, container))
        container = containers.get(container)?.parentId
    }
    for (const branch of branches) {
      portOwner(branch.sourcePortId)
      addEdge(container, "branch", branch, branch.sourcePortId, branch.targetPortId, branch === first)
    }
  }

  return {
    graph: {
      id: rootId,
      width: request.viewport.width,
      height: request.viewport.height,
      children,
      edges: rootEdges,
      layoutOptions: {
        ...spacing,
        ...gaps,
        ...centerLabel,
        "elk.algorithm": "layered",
        "elk.direction": direction,
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN",
        "org.eclipse.elk.json.edgeCoords": "ROOT",
        "elk.layered.edgeLabels.centerLabelPlacementStrategy": "MEDIAN_LAYER",
        "elk.layered.edgeLabels.sideSelection": "SMART_DOWN",
        "elk.layered.mergeEdges": "true",
        "elk.padding": padding(request.viewport.padding),
        "elk.randomSeed": "1",
      },
    },
    index: { edgeIdentities, shapes },
  }
}

const point = ({ x, y }: ElkPoint) => new Layout.Point({ x, y })

/** Convert relative shapes to the root frame. ELK already gives us root-frame edge geometry. */
export const fromElkGraph = (
  request: Layout.LayoutRequest,
  candidate: Layout.LayoutCandidate,
  graph: ElkNode,
  index: TranslationIndex,
): CandidateLayout => {
  if (graph.id !== rootId) throw new Error("Invalid ELK layout root")
  const nodes: Array<Layout.PositionedNode> = []
  const ports = new Map<string, Layout.Point>()
  const portSides = new Map<
    string,
    { readonly bounds: Layout.Bounds; readonly ids: ReadonlyArray<string> }
  >()
  const labels: Array<Layout.PositionedLabel> = []
  const edges = new Map<string, ElkExtendedEdge>()
  const remaining = new Set(index.shapes)
  const shapeId = (value: string) => {
    if (!remaining.delete(value)) throw new Error(`Unexpected ELK shape ${value}`)
    return new Layout.SemanticId({ value })
  }

  const collectLabel = (label: ElkLabel, x: number, y: number) => {
    labels.push(
      new Layout.PositionedLabel({
        id: shapeId(label.id),
        bounds: new Layout.Bounds({
          x: x + (label.x ?? 0),
          y: y + (label.y ?? 0),
          width: label.width,
          height: label.height,
        }),
      }),
    )
  }
  const visit = (container: ElkNode, offsetX: number, offsetY: number) => {
    for (const edge of container.edges) {
      if (edges.has(edge.id) || !index.edgeIdentities.has(edge.id))
        throw new Error(`Unexpected ELK edge ${edge.id}`)
      edges.set(edge.id, edge)
    }
    for (const child of container.children) {
      const x = offsetX + (child.x ?? 0)
      const y = offsetY + (child.y ?? 0)
      const bounds = new Layout.Bounds({ x, y, width: child.width, height: child.height })
      nodes.push(new Layout.PositionedNode({ id: shapeId(child.id), bounds }))
      const owned = child.ports ?? []
      const side = { bounds, ids: owned.map((port) => port.id) }
      for (const port of owned) {
        portSides.set(shapeId(port.id).value, side)
        ports.set(
          port.id,
          new Layout.Point({
            x: x + (port.x ?? 0) + port.width / 2,
            y: y + (port.y ?? 0) + port.height / 2,
          }),
        )
      }
      for (const label of child.labels ?? []) collectLabel(label, x, y)
      visit(child, x, y)
    }
  }
  visit(graph, 0, 0)

  const routes = new Map<
    string,
    {
      readonly sections: Array<Layout.RoutedSection>
      readonly junctions: Map<string, Layout.Point>
    }
  >()
  // A port shared by several branches or by a reentry loop has to stay put.
  const uses = new Map<string, number>()
  for (const { sources, targets } of edges.values())
    for (const id of [...sources, ...targets]) uses.set(id, (uses.get(id) ?? 0) + 1)
  const movable = (id: string | undefined): PortEnd | undefined => {
    const side = id === undefined ? undefined : portSides.get(id)
    return id !== undefined && side && uses.get(id) === 1 ? { portId: id, bounds: side.bounds } : undefined
  }
  const simple = [...index.edgeIdentities.keys()].flatMap((edgeId) => {
    const edge = edges.get(edgeId)
    const [section, ...more] = edge?.sections ?? []
    if (!edge || !section || more.length) return []
    const [label] = edge.labels ?? []
    return [
      {
        edgeId,
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(point),
        source: movable(edge.sources[0]),
        target: movable(edge.targets[0]),
        label:
          label &&
          new Layout.Bounds({
            x: label.x ?? 0,
            y: label.y ?? 0,
            width: label.width,
            height: label.height,
          }),
      },
    ]
  })
  const settled = straighten(simple, ports, (id) => portSides.get(id)?.ids ?? [])
  const straightened = new Map(simple.map(({ edgeId }, i) => [edgeId, settled[i]]))
  // Iterate the translation index in authored order, even if ELK has moved
  // edges between containers. The shared outside loop always comes first.
  for (const [edgeId, identity] of index.edgeIdentities) {
    const edge = edges.get(edgeId)
    if (edge?.sections === undefined || edge.sections.length === 0)
      throw new Error(`Missing ELK route ${edgeId}`)
    const route = routes.get(identity.transitionId.value) ?? {
      sections: [],
      junctions: new Map<string, Layout.Point>(),
    }
    for (const [i, section] of edge.sections.entries()) {
      const points =
        straightened.get(edgeId) ??
        [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(point)
      const order = route.sections.length
      route.sections.push(
        new Layout.RoutedSection({
          id: new Layout.SemanticId({ value: `${edgeId}::section::${order}` }),
          branchId: identity.branchId,
          order,
          terminal: identity.terminalEdge && i === edge.sections.length - 1,
          start: points[0] ?? point(section.startPoint),
          bends: points.slice(1, -1),
          end: points.at(-1) ?? point(section.endPoint),
        }),
      )
    }
    for (const junction of edge.junctionPoints ?? []) {
      const key = `${junction.x.toFixed(6)}:${junction.y.toFixed(6)}`
      if (!route.junctions.has(key)) route.junctions.set(key, point(junction))
    }
    for (const label of edge.labels ?? []) collectLabel(label, 0, 0)
    routes.set(identity.transitionId.value, route)
  }
  if (remaining.size > 0) throw new Error(`Missing ELK shapes ${[...remaining].join(", ")}`)

  return {
    generation: request.generation,
    anatomySignature: request.anatomySignature,
    candidate,
    contentSize: new Layout.Size({ width: graph.width, height: graph.height }),
    nodes,
    ports: [...ports].map(
      ([value, position]) =>
        new Layout.PositionedPort({ id: new Layout.SemanticId({ value }), point: position }),
    ),
    labels,
    transitions: request.transitions.map(({ id }) => {
      const route = routes.get(id.value)
      return new Layout.RoutedTransition({
        transitionId: id,
        sections: route?.sections ?? [],
        junctions: [...(route?.junctions.values() ?? [])]
          .sort((left, right) => left.x - right.x || left.y - right.y)
          .map(
            (position, i) =>
              new Layout.RoutedJunction({
                id: new Layout.SemanticId({ value: `${id.value}::junction::${i}` }),
                transitionId: id,
                point: position,
              }),
          ),
      })
    }),
  }
}

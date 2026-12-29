import * as DiagramModel from "@radiantops/motive-ui/DiagramModel"
import * as Layout from "@radiantops/motive-ui/Layout"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import * as TransitionLabel from "@radiantops/motive-ui/TransitionLabel"
import * as Result from "effect/Result"
import type { Viewport } from "./Camera.js"
import { glyphPitch, ownership } from "./Ownership.js"
import { routeId } from "./RouteId.js"

export interface DiagramEdge {
  readonly id: Layout.SemanticId
  readonly owner: Layout.SemanticId
  readonly label: string
  readonly kind: "initial" | "stay" | "history" | "reentry" | "direct"
  readonly targets: readonly Layout.SemanticId[]
  readonly fact?: ReadModel.TransitionFact
}

export interface DiagramAnatomy {
  readonly index: DiagramModel.SemanticIndex
  readonly edges: readonly DiagramEdge[]
  readonly signature: string
}

const id = (value: string) => new Layout.SemanticId({ value })
const size = (width: number, height: number) => new Layout.Size({ width, height })
export const initialId = (path: string) => id(`initial:${path}`)
export const labelId = (owner: Layout.SemanticId) => id(`label:${owner.value}`)
export const reentryId = (edge: DiagramEdge) => id(`return:${edge.id.value}`)

function describeTransition(
  edge: DiagramModel.IndexedTransition,
  format: TransitionLabel.Formatter,
): DiagramEdge {
  const { transition, owner, targets } = edge
  const source = DiagramModel.semanticId(owner)
  const history = transition.identity.family === "HistoryDefault"
  const self = targets.length === 1 && targets[0]?.targetPath === owner.identity.path
  const stays = targets.length === 0 || (self && !transition.reentry && transition.kind === "Internal")
  const labels = transition.selectors?.flatMap((s) => (s.trigger === undefined ? [] : [format(s.trigger)]))
  const label = labels?.length
    ? labels.join(" / ")
    : transition.trigger === undefined
      ? history
        ? "default"
        : "always"
      : format(transition.trigger)
  return {
    id: edge.id,
    owner: source,
    label,
    fact: transition,
    kind: stays ? "stay" : history ? "history" : transition.reentry ? "reentry" : "direct",
    targets: stays
      ? []
      : targets.map((target) => {
          if (target._tag === "UnresolvedTransitionTarget")
            throw new RangeError(`Unknown target ${target.targetPath} on ${target.transitionTraceId}`)
          // ELK's reentry port must continue to a proper descendant. A compound
          // self-reset goes back through the very same initial dot as ordinary entry.
          if (self && transition.reentry && owner.anatomy.initialPaths.length)
            return initialId(owner.identity.path)
          return target.targetId
        }),
  }
}

/** Compute once per revision, independently of the selected step and camera. */
export function diagramAnatomy(model: ReadModel.StatechartReadModel): DiagramAnatomy {
  const result = DiagramModel.buildSemanticIndex(model)
  if (Result.isFailure(result)) throw result.failure
  const index = result.success
  const format = TransitionLabel.make(model)
  const edges: DiagramEdge[] = []
  const states = index.statesInDocumentOrder.map((state) => {
    if (state.anatomy.initialPaths.length) {
      edges.push({
        id: id(`start:${state.identity.path}`),
        owner: initialId(state.identity.path),
        label: "",
        kind: "initial",
        targets: state.anatomy.initialPaths.map((path) => {
          const target = index.statesByPath.get(path)
          if (!target) throw new RangeError(`Unknown initial state ${path}`)
          return DiagramModel.semanticId(target)
        }),
      })
    }
    return [
      state.identity.path,
      state.identity.id,
      state.parentPath,
      state.kind,
      state.containmentRole,
      state.anatomy.history,
      ownership(state),
    ]
  })
  for (const transition of index.transitionsInDocumentOrder)
    edges.push(describeTransition(transition, format))
  const routes = edges.map((edge) => [
    edge.id.value,
    edge.kind,
    edge.label,
    edge.targets.map((t) => t.value),
    // A scene retains its transition facts. Identical paths can represent
    // different branch boundaries, source lifetimes or targetless outcomes.
    edge.fact &&
      (edge.fact.alternatives ?? [edge.fact]).map((arm) => [
        arm.kind,
        arm.reentry,
        ReadModel.movementOf(arm),
        arm.targets.length,
      ]),
  ])
  return { index, edges, signature: JSON.stringify([model.chartName, states, routes]) }
}

/** Descendant initials override intermediate defaults. Fill the other
 * parallel regions as usual. A history bookmark is never occupied. */
export function initialSignals(index: DiagramModel.SemanticIndex): DiagramModel.SelectedDiagramSignals {
  const active: Layout.SemanticId[] = []
  function enter(state: ReadModel.StateFact, supplied: readonly string[]) {
    active.push(DiagramModel.semanticId(state))
    const targets = supplied.length ? supplied : state.anatomy.initialPaths
    for (const child of state.children) {
      if (child.kind === "History") continue
      const path = child.identity.path
      const below = targets.filter((target) => target.startsWith(path + "."))
      if (state.kind === "Parallel" || below.length || targets.includes(path)) enter(child, below)
    }
  }
  const root = index.statesByPath.get("")
  if (root) enter(root, [])
  return { active, entered: [], exited: [], executed: [], unresolved: [] }
}

/** Conservative advances at 14px system UI / 11px mono. Deterministic in a
 * Worker or server process before a browser has loaded its system fonts. */
export function textWidth(text: string, mono = false): number {
  let width = 0
  for (const glyph of text) {
    if (mono && glyph === "×") width += 7
    else if (/[^\x20-\x7E]/u.test(glyph)) width += mono ? 13 : 16
    else if (mono) width += 7
    else if (/[MW@%]/.test(glyph)) width += 14
    else if (/[A-Z0-9mw]/.test(glyph)) width += 10.8
    else if (/[ilI.,' ]/.test(glyph)) width += 5
    else if (/[fjrt]/.test(glyph)) width += 6.6
    else width += 8.6
  }
  return Math.ceil(width)
}

// Phone-sized canvases need the low-zoom type floor. A split desktop pane
// only needs room for the mid-LOD scale (up to 1.54×), even when square.
function metricsFor(viewport: Viewport) {
  const portrait = viewport.height > 1.3 * viewport.width
  const phone = viewport.width <= 480
  const narrow = viewport.width < 720
  const scale = narrow ? 1.6 : 1
  return {
    portrait,
    narrow,
    phone,
    route: phone ? 2.3 : scale,
    routeHeight: portrait ? 36 : phone ? 30 : 24,
    routePadding: portrait ? 70 : 24,
    historyPadding: phone && portrait ? 60 : 0,
    leaf: phone ? (portrait ? 2.1 : 2.35) : scale,
    header: phone ? 1.9 : scale,
  }
}

type Metrics = ReturnType<typeof metricsFor>

function edgeLabel(edge: DiagramEdge, metrics: Metrics, ownerId = edge.id) {
  const advance = textWidth(edge.label, true)
  // Leave room for a visit count at full size. A stay also draws its return
  // mark, but a reentry trades its own for the count.
  const reserve = edge.kind === "stay" ? (metrics.narrow ? 40 : 56) : 28
  const padding =
    (metrics.phone ? metrics.routePadding : reserve) +
    (edge.kind === "history" ? metrics.historyPadding : 0)
  return new Layout.MeasuredLabel({
    id: labelId(edge.id),
    ownerId,
    size:
      edge.kind === "initial"
        ? size(1, 1)
        : size(Math.ceil(advance * metrics.route) + padding, metrics.routeHeight),
  })
}

function nodeWidth(state: ReadModel.StateFact, title: number, metrics: Metrics) {
  const { narrow, portrait } = metrics
  // Reserve the title at full size down to the lowest mid-LOD stop, where
  // the status and its clearance are widest. Peers then share one size.
  const leaf = Math.ceil(title * metrics.leaf * (narrow ? 1 : 1.08))
  switch (state.kind) {
    case "History":
      // Include both rings and the gap to the name, even for a one-letter bookmark.
      return (narrow && portrait ? 74 : 52) + Math.ceil(title * (metrics.phone ? 1.6 : narrow ? 1.2 : 1))
    case "Done":
    case "Error":
      return Math.max(148, leaf + (portrait && !narrow ? 104 : 88))
    case "Parallel":
      return title + 148
    case "Atomic":
      return Math.max(132, leaf + (portrait && !narrow ? 92 : 64))
    default:
      return Math.max(132, title + 64)
  }
}

export interface LayoutConstraints extends Viewport {
  readonly padding?: number
}

export function measureAnatomy(
  anatomy: DiagramAnatomy,
  viewport: LayoutConstraints,
  generation = 0,
): Layout.LayoutRequest {
  const metrics = metricsFor(viewport)
  const { portrait, narrow } = metrics
  const ports = new Map<string, Layout.LayoutPort[]>()
  const docked = new Map<string, DiagramEdge[]>()
  function port(ownerId: Layout.SemanticId, portId: Layout.SemanticId) {
    const list = ports.get(ownerId.value) ?? []
    list.push(new Layout.LayoutPort({ id: portId, ownerId, size: size(1, 1) }))
    ports.set(ownerId.value, list)
    return portId
  }

  const transitions = anatomy.edges.map((edge, documentOrder) => {
    const ownerNodeId = edge.owner
    if (edge.kind === "stay") {
      const list = docked.get(ownerNodeId.value) ?? []
      list.push(edge)
      docked.set(ownerNodeId.value, list)
    }
    const shared = id(`out:${edge.id.value}`)
    if (edge.targets.length) port(ownerNodeId, shared)
    const branches = edge.targets.map(
      (target, i) =>
        new Layout.TransitionBranch({
          id: routeId(edge, i),
          documentOrder: i,
          sourcePortId: shared,
          targetPortId: port(target, id(`in:${i}:${edge.id.value}`)),
        }),
    )
    // A leaf reentering itself has two distinct ports on the same box. The
    // provider already gives a direct self-edge an outside loop in that case.
    const returnsInside =
      edge.kind === "reentry" && edge.targets.every((t) => t.value !== ownerNodeId.value)
    return new Layout.LayoutTransition({
      id: edge.id,
      ownerNodeId,
      documentOrder,
      branches,
      label: edgeLabel(edge, metrics),
      routing: returnsInside
        ? { _tag: "Reentering", reentryPortId: port(ownerNodeId, reentryId(edge)) }
        : { _tag: "Direct" },
    })
  })

  function node(
    state: ReadModel.StateFact,
    documentOrder: number,
    parentId?: Layout.SemanticId,
  ): Layout.LayoutNode {
    const stateId = DiagramModel.semanticId(state)
    const nested = state.children.length > 0
    const children: Layout.LayoutNode[] = []
    const labels: Layout.MeasuredLabel[] = []
    const stays = docked.get(stateId.value) ?? []
    const title = textWidth(state.identity.id)
    const headerText = Math.ceil(title * metrics.header)
    let width = nodeWidth(state, title, metrics)
    if (nested && narrow) width = Math.max(width, headerText + 90)
    const strip = Math.ceil(ownership(state).length * glyphPitch * (narrow ? 1.5 : 1))
    width += strip
    const titleBand = (narrow && portrait) || (metrics.phone && stays.length > 0) ? 34 : 26
    if (state.kind !== "History") {
      // ELK starts the title four units into the 32-unit top inset. Its
      // 26-unit font fits in the remaining 28, above the first body label.
      labels.push(
        new Layout.MeasuredLabel({
          id: labelId(stateId),
          ownerId: stateId,
          size: size(
            (nested && narrow ? headerText + 12 : title + 8) + strip,
            nested ? (narrow ? 28 : 22) : titleBand,
          ),
        }),
      )
    }
    if (state.anatomy.initialPaths.length) {
      const initial = initialId(state.identity.path)
      children.push(
        new Layout.LayoutNode({
          id: initial,
          parentId: stateId,
          role: "Initial",
          documentOrder: 0,
          size: size(10, 10),
          labels: [],
          ports: ports.get(initial.value) ?? [],
          children: [],
        }),
      )
    }
    for (const child of state.children) children.push(node(child, children.length, stateId))
    for (const stay of stays) {
      if (nested) {
        // A compound header has a fixed top inset. Give its dock a measured
        // body slot so it cannot cover a child or its incoming ports.
        const anchor = id(`dock:${stay.id.value}`)
        const label = edgeLabel(stay, metrics, anchor)
        children.push(
          new Layout.LayoutNode({
            id: anchor,
            parentId: stateId,
            role: "TransitionAnchor",
            documentOrder: children.length,
            size: size(label.size.width + 8, label.size.height + 8),
            labels: [label],
            ports: [],
            children: [],
          }),
        )
      } else {
        const label = edgeLabel(stay, metrics, stateId)
        // The visit count occupies the far end of the dock's final row.
        width = Math.max(width, label.size.width + (portrait ? 60 : narrow && !metrics.phone ? 32 : 40))
        labels.push(label)
      }
    }
    const body = portrait ? 82 : 54
    const height =
      state.kind === "History"
        ? narrow && portrait
          ? 64
          : 38
        : stays.length && !nested
          ? Math.max(body, titleBand + 12 + (metrics.routeHeight + 8) * stays.length)
          : body
    return new Layout.LayoutNode({
      id: stateId,
      ...(parentId && { parentId }),
      documentOrder,
      role: state.containmentRole,
      size: size(width, height),
      labels,
      ports: ports.get(stateId.value) ?? [],
      children,
    })
  }
  const root = anatomy.index.statesByPath.get("")
  if (!root) throw new RangeError("A diagram requires a root state")
  return new Layout.LayoutRequest({
    generation: new Layout.LayoutGeneration({ value: generation }),
    anatomySignature: anatomy.signature,
    viewport: new Layout.ViewportConstraint({ ...viewport, padding: viewport.padding ?? 12 }),
    roots: [node(root, 0)],
    transitions,
  })
}

export function buildLayoutRequest(
  model: ReadModel.StatechartReadModel,
  viewport: LayoutConstraints,
  generation = 0,
) {
  return measureAnatomy(diagramAnatomy(model), viewport, generation)
}

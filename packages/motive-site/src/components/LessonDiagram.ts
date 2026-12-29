import type { Statechart } from "@radiantops/motive"
import { DiagramModel, ReadModel } from "@radiantops/motive-ui"
import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import {
  anatomyFor,
  diagramView,
  initialSignals,
  type DiagramAnatomy,
} from "@radiantops/motive-workbench/Diagram"
import { Predicate } from "effect"
import type { View } from "effect/ui"
import type { LessonBeatSnapshot } from "../contracts.js"
import type { SiteView } from "./Html.js"

const models = new WeakMap<Statechart.AnyStatechart, ReadModel.StatechartReadModel>()
export function chartReadModel(chart: Statechart.AnyStatechart) {
  let model = models.get(chart)
  if (!model) {
    model = ReadModel.projectStatechart(chart)
    models.set(chart, model)
  }
  return model
}

export type ChartLayoutKind = "parallel" | "nested" | "wide" | "compact"

export function chartLayoutKind(chart: Statechart.AnyStatechart): ChartLayoutKind {
  const model = chartReadModel(chart)
  const states = anatomyFor(model).index.statesInDocumentOrder
  return states.some((state) => state.kind === "Parallel")
    ? "parallel"
    : model.root.children.some((child) => child.children.length)
      ? "nested"
      : model.root.children.length > 3
        ? "wide"
        : "compact"
}

export function rootLabel(chart: Statechart.AnyStatechart | undefined) {
  return chart ? chartReadModel(chart).root.identity.id : "Root"
}

// Only brush unambiguous references. A repeated leaf name in two parallel
// regions cannot be resolved from a bare TypeScript identifier.
export function sourceTargets(chart: Statechart.AnyStatechart) {
  const { index, edges } = anatomyFor(chartReadModel(chart))
  const targets = new Map<string, string | null>()
  function add(name: string, id: string) {
    targets.set(name, targets.has(name) ? null : id)
  }
  for (const state of index.statesInDocumentOrder)
    add(state.identity.id, DiagramModel.semanticId(state).value)
  for (const edge of edges) if (edge.fact) add(edge.label, edge.id.value)
  return targets
}

export function guardLabel(guard: ReadModel.GuardFact): string {
  const args = [
    guard.state,
    ...guard.tags,
    ...guard.pattern.map((item) => item.outcome),
    ...guard.guards.map(guardLabel),
  ].filter(Boolean)
  return args.length ? guard.kind + "(" + args.join(", ") + ")" : guard.kind
}

const verbs = { Activity: "invoke", Timer: "arm", Child: "spawn", Provider: "provide" }

export function lessonSignals(
  { index, edges }: DiagramAnatomy,
  snapshot?: Pick<LessonBeatSnapshot, "activePaths" | "trace">,
): DiagramModel.SelectedDiagramSignals {
  if (!snapshot) return initialSignals(index)
  const last = snapshot.trace.at(-1)
  const start = snapshot.trace.length === 1 && last?.trigger === "Start" && last.seq === 1
  // Live clients may supply only committed configurations. A lone checkpoint
  // has no predecessor and says nothing about entry.
  const after = last?.activePaths ?? []
  const before = snapshot.trace.at(-2)?.activePaths ?? (start ? [] : after)
  const entered = last?.enteredPaths ?? after.filter((path) => !before.includes(path))
  const exited = last?.exitedPaths ?? before.filter((path) => !after.includes(path))
  const ids = (paths: readonly string[]) =>
    index.statesInDocumentOrder
      .filter((state) => paths.includes(state.identity.path))
      .map(DiagramModel.semanticId)

  const executed: DiagramModel.ExecutedTransition[] = []
  const targets: string[] = []
  for (const { id, fact } of edges)
    for (const { traceId, branch } of last?.transitions ?? []) {
      if (!fact || traceId !== fact.identity.traceId) continue
      const ran = branch === undefined ? fact : fact.alternatives?.[branch]
      executed.push({ id, ...(branch !== undefined && { branch }) })
      targets.push(...(ran?.targets.map(({ path }) => path) ?? []))
    }
  for (const edge of edges) {
    if (edge.kind !== "initial") continue
    const owner = edge.id.value.slice("start:".length)
    // A compound self-target can restart its children while retaining the owner.
    if (!entered.includes(owner) && !targets.includes(owner)) continue
    const initial = index.statesByPath.get(owner)!.anatomy.initialPaths
    if (!initial.some((path) => entered.includes(path))) continue
    // Explicit destinations bypass the initial dot. Deep history also supplies
    // the nested choices, even when they happen to match the defaults.
    const bypassed = targets.some((path) => {
      if (initial.some((child) => path === child || path.startsWith(child + "."))) return true
      const target = index.statesByPath.get(path)
      if (target?.kind !== "History" || target.parentPath === undefined) return false
      const parent = target.parentPath
      const nested = !parent || owner.startsWith(parent + ".")
      return parent === owner || (target.anatomy.history === "Deep" && nested)
    })
    if (bypassed) continue
    executed.push({ id: edge.id })
    // An outer initial can name a deep descendant and skip intervening defaults.
    targets.push(...initial)
  }
  return {
    active: ids(snapshot.activePaths),
    entered: ids(entered),
    exited: ids(exited),
    executed,
    unresolved: [],
  }
}

interface LessonDiagramProps<Msg> {
  readonly chart: Statechart.AnyStatechart
  readonly snapshot?: Pick<LessonBeatSnapshot, "activePaths" | "trace"> | undefined
  readonly polarity: ResolvedPolarity
  readonly live: boolean
  readonly layoutKind?: ChartLayoutKind | undefined
  readonly guardLabels?: Readonly<Record<string, string>> | undefined
  readonly hovered?: string | null
  readonly onBrush?: (id: string | null) => Msg
  readonly key: string
}

export function LessonDiagram<Msg>(h: SiteView<Msg>, props: LessonDiagramProps<Msg>): View.Content<Msg> {
  const { chart, snapshot, polarity, live, hovered, onBrush, key } = props
  const model = chartReadModel(chart)
  const anatomy = anatomyFor(model)
  const { index, edges } = anatomy
  const signals = lessonSignals(anatomy, snapshot)
  const bridge = h.id("lesson-chart", key)
  function emit(id: string | null) {
    document
      .getElementById(bridge)
      ?.dispatchEvent(new CustomEvent("lesson-brush", { bubbles: true, detail: id }))
  }
  function annotation(id: string, text: string, owner: string) {
    return h.span
      .attrs({ "data-fact": id, title: owner, "data-brushed": hovered === id ? "" : undefined })
      .on("pointerenter", () => onBrush?.(id))
      .on("pointerleave", () => onBrush?.(null))
      .children(text)
  }
  // Keep the compiler's trace identity and match-arm order, including two
  // rules with the same trigger and destination but different predicates.
  const facts = index.statesInDocumentOrder.flatMap((state) => {
    const { history, mounts } = state.anatomy
    const id = DiagramModel.semanticId(state).value
    const owner = state.identity.path || state.identity.id
    return [
      ...(history
        ? [annotation(id, history === "Deep" ? "DeepHistory (H*)" : "ShallowHistory (H)", owner)]
        : []),
      ...(mounts ?? []).map((mount) => annotation(id, verbs[mount.kind] + " " + mount.name, owner)),
    ]
  })
  for (const { fact, label, id } of edges) {
    if (!fact) continue
    for (const arm of fact.alternatives ?? [fact]) {
      if (!arm.guard) continue
      const guard = props.guardLabels?.[fact.identity.traceId] ?? guardLabel(arm.guard)
      const target = arm.targets.map((t) => t.path).join(", ")
      facts.push(
        annotation(
          id.value,
          label + " [" + guard + "]" + (arm.reentry ? " ↻" : ""),
          (fact.identity.sourcePath || rootLabel(chart)) + " → " + (target || "stay"),
        ),
      )
    }
  }
  const layout = props.layoutKind ?? chartLayoutKind(chart)
  return h.div
    .key(key)
    .class("ms-lesson-graph")
    .attr("data-layout", layout)
    .children(
      h
        .el("motive-lesson-diagram")
        .attrs({ id: bridge, class: "ms-lesson-drawing" })
        .on("lesson-brush", (event) =>
          onBrush?.(
            Predicate.hasProperty(event, "detail") && typeof event.detail === "string"
              ? event.detail
              : null,
          ),
        )
        .children(
          diagramView(
            h,
            {
              model,
              layout: null,
              continuity: "authored",
              polarity,
              signals,
              presentation: live ? "live" : "document",
              brush: hovered?.startsWith("state:")
                ? { hoveredStateId: hovered }
                : hovered
                  ? { hoveredTransitionId: hovered }
                  : {},
              ...(onBrush && {
                onBrushChange: (next) => emit(next.hoveredStateId ?? next.hoveredTransitionId ?? null),
                onFocus: emit,
              }),
            },
            key,
          ),
        ),
      facts.length > 0 && h.div.class("ms-lesson-facts").children(facts),
    )
}

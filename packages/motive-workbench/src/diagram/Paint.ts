import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import type { DiagramProps } from "../Contracts.js"
import type { ColorToken } from "../theme/Palette.js"
import { ownership } from "./Ownership.js"
import type { DiagramEdge } from "./Measure.js"

export type PaintProps = Pick<
  DiagramProps,
  "signals" | "temporalIndex" | "paintMode" | "focusedId" | "brush" | "ariaLabel"
>
const heat: readonly ColorToken[] = ["heat-0", "heat-1", "heat-2", "heat-3", "heat-4"]

const levelOf = (count: number) => (count === 0 ? 0 : Math.min(4, 1 + Math.floor(Math.log2(count))))
function observations(facts: ReadModel.TemporalReadModel["states"] | undefined, key: string) {
  if (!facts) return undefined
  const fact = Object.hasOwn(facts, key) ? facts[key] : undefined
  const count = fact?.count ?? 0
  const level = levelOf(count)
  return {
    fill: heat[level] ?? "heat-0",
    weight: level * 0.3,
    /** For one branch of a match, which can have run less often than its rule. */
    branchWeight: (branch: number) => levelOf(fact?.branches?.[branch] ?? 0) * 0.3,
    count: `×${count}`,
    description: fact ? `${count} retained visits, last at step ${fact.latestSeq}` : "No retained visits",
  }
}

/** Every target of a match in drawing order, with the branch that leads there. */
function targetBranches({ fact, targets }: DiagramEdge): readonly (number | undefined)[] {
  return (
    fact?.alternatives?.flatMap((outcome, branch) => outcome.targets.map(() => branch)) ??
    targets.map(() => undefined)
  )
}

const pathsOf = (targets: readonly ReadModel.TransitionTarget[]) =>
  targets.map(({ path }) => path || "root")

export type SelectionPaint = ReturnType<typeof selectionPaint>

/** One interpretation shared by the accessible names and the drawing.
 * A brush links one hop, never the rest of the connected graph. */
export function selectionPaint(edges: readonly DiagramEdge[], props: PaintProps) {
  const { signals, brush } = props
  const active = new Set(signals?.active.map((id) => id.value))
  const entered = new Set(signals?.entered.map((id) => id.value))
  const exited = new Set(signals?.exited.map((id) => id.value))
  const executed = new Map<string, (number | undefined)[]>()
  for (const { id, branch } of signals?.executed ?? [])
    executed.set(id.value, [...(executed.get(id.value) ?? []), branch])
  const focus = props.focusedId === undefined ? signals?.focused?.value : props.focusedId
  const temporal = props.paintMode === "observed" ? props.temporalIndex : undefined
  const linked = new Set<string>()
  const hot = (id: string) =>
    brush?.hoveredStateId === id || brush?.hoveredTransitionId === id || focus === id
  if (brush || focus) {
    for (const edge of edges) {
      if (!edge.fact) continue
      const endpoints = [edge.owner.value, ...edge.fact.targets.map(({ path }) => "state:" + path)]
      if (hot(edge.id.value)) for (const id of endpoints) linked.add(id)
      if (endpoints.some(hot)) linked.add(edge.id.value)
    }
  }
  const emphasis = (id: string) => (hot(id) ? "primary" : linked.has(id) ? "linked" : undefined)

  return {
    state(id: string, state: ReadModel.StateFact) {
      const isActive = active.has(id)
      const plus = entered.has(id)
      const minus = exited.has(id)
      const evidence =
        state.kind === "History" ? undefined : observations(temporal?.states, state.identity.path)
      const work = ownership(state)
      const title = [
        state.identity.id,
        state.containmentRole === "Region" && "Region",
        state.anatomy.history ? state.anatomy.history + " history" : state.kind,
        isActive && "Active",
        plus && "Entered",
        minus && "Exited",
        ...work.map((item) => item.title),
        evidence?.description,
      ]
        .filter(Boolean)
        .join(", ")
      return { work, isActive, plus, minus, evidence, title, emphasis: emphasis(id) }
    },
    route(edge: DiagramEdge) {
      const id = edge.id.value
      const branches = executed.get(id)
      const ran = branches !== undefined
      const { fact } = edge
      const outcomes = fact ? (fact.alternatives ?? [fact]) : []
      const leads = targetBranches(edge)
      const taken = new Set<number>()
      const shown = new Set<string>()
      const movements = new Set<ReadModel.Movement>()
      const results = (branches ?? []).map((branch) => {
        const outcome = fact?.alternatives ? fact.alternatives[branch ?? -1] : fact
        const movement = outcome && ReadModel.movementOf(outcome)
        if (movement) movements.add(movement)
        if (!movement || movement === "Move") leads.forEach((lead, i) => lead === branch && taken.add(i))
        const name = branch === undefined ? "Executed" : `Executed branch #${branch}`
        if (!outcome) return name
        const paths = pathsOf(outcome.targets)
        for (const path of paths) shown.add(path)
        if (movement === "Escalate") return name + ", escalated"
        if (movement === "Stay") return name + ", stayed"
        const source = fact?.identity.sourcePath || "root"
        if (outcome.reentry) {
          const to = paths.length === 1 && paths[0] === source ? "" : ", to " + paths.join(" and ")
          return `${name}, reentered ${source}${to}`
        }
        return `${name}, to ${paths.join(" and ")}`
      })
      const stayed = movements.has("Stay")
      const ownerActive = active.has(edge.owner.value)
      const candidate =
        props.paintMode !== "observed" &&
        !signals?.ended &&
        // A rule that stayed can still leave next time.
        (!ran || stayed) &&
        !movements.has("Escalate") &&
        ownerActive &&
        edge.kind !== "initial" &&
        edge.kind !== "stay"
      const evidence = fact ? observations(temporal?.transitions, fact.identity.traceId) : undefined
      // What a rule did comes before where else it could have led.
      const targets = [...new Set(fact && pathsOf(fact.targets))]
        .filter((path) => !shown.has(path))
        .join(", ")
      const still = outcomes.map(ReadModel.movementOf)
      const kind =
        edge.kind === "stay"
          ? [...new Set(still.map((movement) => (movement === "Escalate" ? "Escalate" : "Stay")))].join(
              " or ",
            )
          : edge.kind === "reentry" && "Reenter"
      // All branches share a source port. A mixed match cannot promise
      // that taking this rule always preserves the parent.
      const internal =
        edge.kind === "direct" &&
        fact?.kind === "Internal" &&
        outcomes.every((arm) => !arm.escalates && !arm.reentry) &&
        fact.targets.every(
          ({ path }) =>
            path !== fact.identity.sourcePath &&
            (!fact.identity.sourcePath || path.startsWith(fact.identity.sourcePath + ".")),
        )
      const title = [
        edge.kind === "history" ? "History default" : edge.label || "Initial",
        ...(ran ? results : [kind]),
        targets && (ran ? "other targets: " : "to ") + targets,
        internal && "Parent stays active",
        candidate && (internal ? "Before guards" : "Potential exit before guards"),
        evidence?.description,
      ]
        .filter(Boolean)
        .join(", ")
      return {
        ran,
        internal,
        /** Whether the arrow to this target is one that ran. */
        reached: (target: number) => taken.has(target),
        /** It ran and left the machine where it was, so no arrow did. */
        stayed,
        /** What the mark beside its trigger shows: what ran, or all it can do. */
        escalates: ran
          ? movements.has("Escalate")
          : still.length > 0 && still.every((movement) => movement === "Escalate"),
        ownerActive,
        candidate,
        evidence,
        observedWeight(target: number) {
          const branch = leads[target]
          return (branch === undefined ? evidence?.weight : evidence?.branchWeight(branch)) ?? 0
        },
        title,
        emphasis: emphasis(id),
      }
    },
  }
}

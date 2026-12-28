/** Authored-surface display labels for canonical transition triggers. */
import type { StatechartReadModel } from "./ReadModel.js"
import { stateFactsInSemanticOrder } from "./ReadModelTraversal.js"

/** A total chart-scoped transition-trigger display lookup. */
export type Formatter = (trigger: string) => string

interface FormattedTrigger {
  readonly raw: string
  readonly candidates: ReadonlyArray<string>
  candidate: number
  fallback: boolean
}

const completionNamespaces = [
  { prefix: "done.state.", channel: "Done" },
  { prefix: "error.state.", channel: "Error" },
  { prefix: "done.invoke.", channel: "Done" },
  { prefix: "error.invoke.", channel: "Error" },
  { prefix: "defect.invoke.", channel: "Defect" },
  { prefix: "memberdone.invoke.", channel: "MemberDone" },
  { prefix: "membererror.invoke.", channel: "MemberError" },
  { prefix: "memberdefect.invoke.", channel: "MemberDefect" },
  { prefix: "done.child.", channel: "Done" },
  { prefix: "error.child.", channel: "Error" },
  { prefix: "defect.child.", channel: "Defect" },
  { prefix: "done.children.", channel: "Done" },
  { prefix: "error.children.", channel: "Error" },
  { prefix: "defect.children.", channel: "Defect" },
  { prefix: "memberdone.children.", channel: "MemberDone" },
  { prefix: "membererror.children.", channel: "MemberError" },
  { prefix: "memberdefect.children.", channel: "MemberDefect" },
  { prefix: "done.timer.", channel: "Done" },
  { prefix: "memberdone.timer.", channel: "MemberDone" },
  { prefix: "defect.state.", channel: "Defect" },
]

const completionCandidates = (trigger: string): ReadonlyArray<string> | undefined => {
  for (const namespace of completionNamespaces) {
    if (!trigger.startsWith(namespace.prefix)) continue
    const citizen = trigger.slice(namespace.prefix.length)
    if (citizen.length === 0) return undefined
    const segments = citizen.split(".")
    return segments.map((_, index) => `${segments.slice(-(index + 1)).join(".")}.${namespace.channel}`)
  }
  return undefined
}

const currentLabel = (entry: FormattedTrigger): string =>
  entry.fallback ? entry.raw : (entry.candidates[entry.candidate] ?? entry.raw)

/** Build the deterministic trigger display lookup for one chart read model. */
export const make = (model: StatechartReadModel): Formatter => {
  const transitions = stateFactsInSemanticOrder(model).flatMap((state) => state.anatomy.transitions)

  const verbatimLabels = new Set<string>()
  const formattedByRaw = new Map<string, FormattedTrigger>()
  for (const transition of transitions.flatMap(
    (edge) =>
      edge.selectors ?? [
        {
          ...(edge.trigger !== undefined && { trigger: edge.trigger }),
          key: "",
          family: edge.identity.family,
        },
      ],
  )) {
    if (transition.trigger === undefined) continue
    const candidates = transition.key.startsWith("e:")
      ? undefined
      : completionCandidates(transition.trigger)
    if (candidates === undefined) {
      verbatimLabels.add(transition.trigger)
      continue
    }
    if (!formattedByRaw.has(transition.trigger)) {
      formattedByRaw.set(transition.trigger, {
        raw: transition.trigger,
        candidates,
        candidate: 0,
        fallback: false,
      })
    }
  }

  for (const raw of verbatimLabels) formattedByRaw.delete(raw)
  const formatted = [...formattedByRaw.values()].sort((left, right) =>
    left.raw < right.raw ? -1 : left.raw > right.raw ? 1 : 0,
  )
  while (true) {
    const occupancy = new Map<string, number>()
    for (const label of verbatimLabels) occupancy.set(label, 1)
    for (const entry of formatted) {
      const label = currentLabel(entry)
      occupancy.set(label, (occupancy.get(label) ?? 0) + 1)
    }
    let changed = false
    for (const entry of formatted) {
      if ((occupancy.get(currentLabel(entry)) ?? 0) < 2) continue
      if (entry.candidate + 1 < entry.candidates.length) {
        entry.candidate += 1
        changed = true
      } else if (!entry.fallback) {
        entry.fallback = true
        changed = true
      }
    }
    if (!changed) break
  }

  const labels = new Map(formatted.map((entry) => [entry.raw, currentLabel(entry)]))
  return (trigger) => labels.get(trigger) ?? trigger
}

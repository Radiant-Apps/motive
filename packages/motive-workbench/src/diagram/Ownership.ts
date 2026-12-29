import type { ActionFact, StateFact } from "@radiantops/motive-ui/ReadModel"

// One 16-unit keyline per kind, shared by the legend and the drawing.
export const symbols = {
  entry: { label: "Entry actions", path: "M10 2h4v12h-4M2 8h8M7 5l3 3-3 3" },
  exit: { label: "Exit actions", path: "M6 2H2v12h4M6 8h8m-3-3 3 3-3 3" },
  invoke: { label: "Invoke activity", path: "M9.5 1 3 9h4.5l-1 6L13 7H8.5Z" },
  arm: { label: "Arm timer", path: "M14 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM8 4.5V8l2.5 1.5" },
  provide: { label: "Provide resource", path: "M8 1.5 14 5v6l-6 3.5L2 11V5ZM2 5l6 3.5L14 5M8 8.5v6" },
  emit: { label: "Emit event", path: "M2 6v4h3l7 3V3L5 6ZM5 6v4m-1 0 1 4h2M14.5 7v2" },
  spawn: { label: "Spawn child chart", path: "M2 2h5v5H2ZM9 9h5v5H9ZM4.5 7v4.5H9" },
}
export interface Ownership {
  readonly kind: keyof typeof symbols
  readonly title: string
}
export const glyphPitch = 21

function actionLabel(action: ActionFact) {
  const item = action.event ?? action.state ?? action.target ?? action.ref
  const verb = action.kind.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
  return item === undefined ? verb : verb + " " + (item || "root")
}

const cache = new WeakMap<StateFact, readonly Ownership[]>()

/** Only declarations at this state count. Descendants own their own work. */
export function ownership(state: StateFact): readonly Ownership[] {
  const known = cache.get(state)
  if (known) return known
  const { entry, exit, transitions, mounts, timerMounts, activitySites, childSites } = state.anatomy
  const result: Ownership[] = []
  function add(kind: keyof typeof symbols, verb: string, items: readonly string[]) {
    if (items.length) result.push({ kind, title: verb + " " + items.join(", ") })
  }
  const sites = (kind: "Activity" | "Timer" | "Provider" | "Child") =>
    mounts
      ?.filter((mount) => mount.kind === kind)
      .map(({ name, src }) => (name === src ? name : name + " (" + src + ")"))
  const emits = new Set<string>()
  function collect(actions: readonly ActionFact[]) {
    for (const action of actions) if (action.kind === "Emit") emits.add(action.event ?? "event")
  }
  collect(entry)
  for (const edge of transitions)
    for (const outcome of edge.alternatives ?? [edge]) collect(outcome.actions)
  collect(exit)
  add("entry", "On entry,", entry.map(actionLabel))
  add("exit", "On exit,", exit.map(actionLabel))
  add("invoke", "Invokes", sites("Activity") ?? activitySites.map((site) => site.src))
  add("arm", "Arms", sites("Timer") ?? timerMounts.map((site) => site.timer))
  add("provide", "Provides", sites("Provider") ?? [])
  add("emit", "Emits", [...emits])
  add("spawn", "Spawns", sites("Child") ?? childSites.map((site) => site.src))
  cache.set(state, result)
  return result
}

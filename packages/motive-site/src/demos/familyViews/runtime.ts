import { Query, Selection, Simulator, Violation } from "@radiantops/motive"
import { Cause, Effect, Option, Result } from "effect"
import {
  Pause,
  Paused,
  Replace,
  Resume,
  SetDocuments,
  Watchers,
  Watching,
  Workspace,
  WorkspaceChart,
  watcherView,
  workspaceView,
} from "../../lessons/wave2c/charts/views02.js"

export const keys = ["guide", "spec"] as const
type Run = Simulator.Simulator<typeof WorkspaceChart>
export type Members = Selection.ResultOf<typeof watcherView>

const safeWatching = WorkspaceChart.at(Watching).select(Query.optionEach(Watchers))
const settledCount = WorkspaceChart.at(Workspace).select(
  Query.option(Watchers).pipe(
    Query.map(
      Option.map((members) => Object.values(members).filter((member) => Option.isSome(member.exit)).length),
    ),
  ),
)

export function start() {
  return Effect.runSync(Simulator.make(WorkspaceChart))
}

function strictRead(snapshot: Run["snapshot"]) {
  try {
    return Selection.option(watcherView, snapshot)
  } catch (error) {
    if (error instanceof Violation && error._tag === "StrictEachReadRequiresMountedSite") return error
    throw error
  }
}

export function project({ snapshot, trace }: Run) {
  const paused = Option.isSome(snapshot.at(Paused))
  const strict = strictRead(snapshot)
  const optional = Selection.option(workspaceView, snapshot)
  const watching = Selection.option(safeWatching, snapshot)
  const settled = Selection.option(settledCount, snapshot)
  const members = Option.getOrUndefined(Option.flatten(optional))
  const current = Option.getOrUndefined(Option.flatten(settled))
  // A per-member trace change differs from the family-wide Watchers.Settled signal.
  const counted = trace
    .flatMap(({ step }) => step?.family ?? [])
    .filter((change) => change._tag === "Settled").length
  const previous = trace.at(-2)?.step?.snapshot
  const before =
    previous && Option.getOrUndefined(Option.flatten(Selection.option(workspaceView, previous)))
  return { snapshot, paused, strict, optional, watching, members, before, settled, current, counted }
}

export function step(run: Run, command: string): Run {
  switch (command) {
    case "reset":
    case "populated":
      return start()
    case "empty":
      return Result.getOrThrow(start().send(SetDocuments.make({ keys: [] })))
    case "paused":
      return step(start(), "pause")
    case "interrupted":
      return step(start(), "interrupt")
  }
  if (run.snapshot._tag !== "Running") return run
  if (command === "interrupt") return Result.getOrThrow(run.interrupt())
  const active = Option.getOrUndefined(run.snapshot.at(Watching))
  if (!active) return command === "resume" ? Result.getOrThrow(run.send(Resume.make({}))) : run
  const set = (keys: readonly string[]) => Result.getOrThrow(run.send(SetDocuments.make({ keys })))
  if (command === "pause") return Result.getOrThrow(run.send(Pause.make({})))
  for (const key of keys) {
    if (!active.keys.includes(key)) {
      if (command === "add-" + key) return set([...active.keys, key])
      continue
    }
    if (command === (key === "guide" ? "remove" : "remove-spec"))
      return set(active.keys.filter((k) => k !== key))
    if (command === (key === "guide" ? "replace" : "replace-spec"))
      return Result.getOrThrow(run.send(Replace.make({ key })))
    if (command === "finish-" + key) return Result.getOrThrow(run.resolve(Watchers, key + ".md", { key }))
    if (command === "fail-" + key)
      return Result.getOrThrow(run.reject(Watchers, Cause.fail("offline"), { key }))
  }
  return run
}

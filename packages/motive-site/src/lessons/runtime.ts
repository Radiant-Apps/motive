import { Simulator, type Snapshot, type Statechart } from "@radiantops/motive"
import { Effect, Option, Predicate, Result } from "effect"
import type {
  LessonBeatAction,
  LessonBeatReadout,
  LessonBeatRuntime,
  LessonBeatSnapshot,
  LessonBeatTraceEntry,
} from "../contracts.js"

export function action(
  id: string,
  label = id,
  kind: LessonBeatAction["kind"] = "send",
  enabled = true,
): LessonBeatAction {
  return { id, label, kind, enabled }
}

export function readout(
  label: string,
  value: string | number,
  tone: LessonBeatReadout["tone"] = "neutral",
): LessonBeatReadout {
  return { label, value: String(value), tone }
}

export function valueOf(snapshot: LessonBeatSnapshot, label: string) {
  return snapshot.readouts.find((item) => item.label === label)?.value
}

export function observed(
  snapshot: LessonBeatSnapshot,
  trigger: string,
  outcome: LessonBeatTraceEntry["outcome"],
) {
  return snapshot.trace.some((item) => item.trigger === trigger && item.outcome === outcome)
}

// A migration can rename the root without changing the empty root path.
// Associate only the prepared frame with its destination declaration. This
// keeps the source frame intact and executable charts out of serialized evidence.
const destinations = new WeakMap<LessonBeatTraceEntry, Statechart.AnyStatechart>()
export function restoredFrame(chart: Statechart.AnyStatechart, entry: LessonBeatTraceEntry) {
  destinations.set(entry, chart)
  return entry
}
export function destinationOf(entry: LessonBeatTraceEntry | undefined) {
  return entry && destinations.get(entry)
}

// The UI owns one cursor per mounted experiment. The immutable simulator
// branches, including refused attempts, never escape into shared catalog data.
export function experiment<S>(
  start: () => S,
  project: (state: S) => LessonBeatSnapshot,
  run: (state: S, actionId: string) => S,
  dispose?: (state: S) => void,
): () => LessonBeatRuntime {
  return () => {
    let state = start()
    let current = project(state)
    function replace(next: S) {
      const view = project(next)
      state = next
      current = view
      return current
    }
    return {
      snapshot: () => current,
      ...(dispose && { dispose: () => dispose(state) }),
      reset: () => {
        dispose?.(state)
        return replace(start())
      },
      dispatch: (id) =>
        current.actions.some((a) => a.id === id && a.enabled) ? replace(run(state, id)) : current,
    }
  }
}

export interface Execution {
  readonly snapshot: Snapshot.Frame
  readonly trace: ReadonlyArray<Simulator.TraceEntry>
}

export function evidence(
  run: Execution,
  actions: ReadonlyArray<LessonBeatAction>,
  readouts: ReadonlyArray<LessonBeatReadout>,
  names: Readonly<Record<string, string>> = {},
): LessonBeatSnapshot {
  const { snapshot } = run
  const trace: LessonBeatTraceEntry[] = []
  for (const entry of run.trace) {
    const decision = entry.step
    const frame = decision?.snapshot
    const event = entry.event
    const trigger =
      Predicate.hasProperty(event, "_tag") && typeof event._tag === "string"
        ? event._tag
        : (names[entry.op] ?? (entry.op === "make" ? "Start" : entry.op))
    // A send has a public disposition. Timer and work operations keep the
    // Simulator's own outcome, including stale and unarmed occurrences.
    const outcome =
      entry.op === "send" && (decision?.outcome === "Handled" || decision?.outcome === "Refused")
        ? decision.outcome
        : entry.outcome
    const previous = trace.at(-1)
    const seq = frame?.seq ?? previous?.seq ?? snapshot.seq
    const activePaths = frame?.configuration ?? previous?.activePaths ?? snapshot.configuration
    const summary = decision?.committed
      ? `${frame?._tag} · ${decision.microsteps} microstep${decision.microsteps === 1 ? "" : "s"}`
      : (entry.reason ?? "No new commit")
    // Keep both sides of a reentry, including states visited only between
    // microsteps. Node indices belong to this frame's program.
    const steps = decision && !decision.committed ? [] : decision?.trace
    const nodes = (frame ?? snapshot).program.nodes
    const path = (index: number) => nodes[index]!.path
    trace.push({
      seq,
      trigger,
      outcome,
      activePaths,
      summary,
      ...(steps && {
        enteredPaths: steps.flatMap(({ entries }) => entries.map(path)),
        exitedPaths: steps.flatMap(({ exits }) => exits.map(path)),
        transitions: steps.flatMap(({ winners }) =>
          winners.map(({ source, position, branch }) => ({
            traceId: path(source) + "#" + position,
            ...(branch !== undefined && { branch }),
          })),
        ),
      }),
    })
  }
  return { seq: snapshot.seq, activePaths: snapshot.configuration, actions, readouts, trace }
}

// Call and Signal have only fieldless, unqualified commands. Read their
// accepted vocabulary from this exact program. Disabled edges stay sendable.
export function switches(
  chart: Statechart.AnyStatechart,
  name: string | null = chart.name,
  first?: string,
) {
  return experiment(
    () => Effect.runSync(Simulator.make(chart, { name: name ?? chart.name })),
    (run) => {
      const { snapshot } = run
      const commands = [...snapshot.program.manifest.accepts].sort(
        (a, b) => Number(b === first) - Number(a === first),
      )
      const actions = commands.map((tag) => action(tag))
      const facts = snapshot.program.nodes.map(({ tag, ref }) => {
        const state = snapshot.at(ref)
        return readout(`snapshot.at(${tag})`, state._tag, Option.isSome(state) ? "active" : "neutral")
      })
      return evidence(run, actions, [
        ...facts,
        ...(name === null ? [] : [readout("Instance", snapshot.instanceId)]),
        readout("Status", snapshot._tag),
        readout("Accepted events", commands.join(", ") || "None"),
      ])
    },
    (run, id) => Result.getOrThrow(run.send({ _tag: id })),
  )
}

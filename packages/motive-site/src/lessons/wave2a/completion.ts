import type { Simulator, Snapshot, Statechart } from "@radiantops/motive"
import { Effect, Result } from "effect"
import type { LessonBeatAction, LessonBeatReadout } from "../../contracts.js"
import { action, evidence, experiment, readout, restoredFrame, type Execution } from "../runtime.js"

interface Branch {
  readonly run: Execution
  readonly reads: readonly LessonBeatReadout[]
  readonly send: () => Branch
}

export function branch<C extends Statechart.AnyStatechart, E>(
  start: Effect.Effect<Simulator.Simulator<C>, E>,
  command: Parameters<Simulator.Simulator<C>["send"]>[0],
  reads: (snapshot: Snapshot.Frame) => readonly LessonBeatReadout[],
) {
  function frame(run: Simulator.Simulator<C>): Branch {
    return { run, reads: reads(run.snapshot), send: () => frame(Result.getOrThrow(run.send(command))) }
  }
  return () => frame(Effect.runSync(start))
}

// A single command drives every branch. A preset only selects the visible trace.
export function completion(
  command: string,
  primary: () => Branch,
  alternate?: { readonly start: () => Branch; readonly presets: readonly LessonBeatAction[] },
) {
  const presets = alternate?.presets ?? []
  return experiment(
    () => ({ first: primary(), second: alternate?.start(), compare: false }),
    ({ first, second, compare }) => {
      const { run, reads } = compare && second ? second : first
      const { snapshot } = run
      const view = evidence(
        run,
        [action(command, command, "send", snapshot.seq === 1), ...presets],
        [readout("Status", snapshot._tag, "active"), ...reads],
      )
      if (alternate) for (const row of view.trace) restoredFrame(snapshot.program.chart, row)
      return view
    },
    (state, id) =>
      id === command
        ? { ...state, first: state.first.send(), second: state.second?.send() }
        : { ...state, compare: id === presets[1]?.id },
  )
}

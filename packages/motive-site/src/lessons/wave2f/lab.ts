import type { Statechart, Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import type { LessonBeatAction, LessonBeatReadout } from "../../contracts.js"
import { action, evidence, experiment, readout } from "../runtime.js"

type Run<C extends Statechart.AnyStatechart> = Simulator.Simulator<C>
export function simulation<C extends Statechart.AnyStatechart, E>(
  start: Effect.Effect<Run<C>, E>,
  controls: (run: Run<C>) => readonly LessonBeatAction[],
  dispatch: (run: Run<C>, id: string) => ReturnType<Run<C>["send"]>,
  rows: (run: Run<C>) => readonly LessonBeatReadout[] = () => [],
) {
  return experiment(
    () => ({ run: Effect.runSync(start), failure: "" }),
    ({ run, failure }) =>
      evidence(run, controls(run), [
        readout("Status", run.snapshot._tag),
        ...rows(run),
        ...(failure ? [readout("Rejected fold", failure)] : []),
      ]),
    ({ run }, id) => {
      const result = dispatch(run, id)
      return Result.isFailure(result)
        ? { run, failure: result.failure._tag }
        : { run: result.success, failure: "" }
    },
  )
}

export function commands(...tags: string[]) {
  return () => tags.map((tag) => action(tag))
}

// A live client returns committed frames. Keep the actual receipt in the
// trace instead of starting a new simulator history at the final frame.
export function delivery(
  before: import("@radiantops/motive").Frame,
  frame: import("@radiantops/motive").Frame,
  trigger: string,
  actions: readonly LessonBeatAction[],
  readouts: readonly LessonBeatReadout[],
): import("../../contracts.js").LessonBeatSnapshot {
  return {
    seq: frame.seq,
    activePaths: frame.configuration,
    actions,
    readouts,
    trace: [
      {
        seq: before.seq,
        activePaths: before.configuration,
        trigger: "Start",
        outcome: "Step",
        summary: before.instanceId,
      },
      {
        seq: frame.seq,
        activePaths: frame.configuration,
        trigger,
        outcome: "Handled",
        summary: frame._tag + " #" + frame.seq,
      },
    ],
  }
}

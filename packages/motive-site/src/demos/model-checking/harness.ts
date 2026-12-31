import { ModelCheck } from "@radiantops/motive"
import { Effect, Exit } from "effect"
import { CoordinatorChart } from "./worker.js"
import { inside } from "./workerModel.js"

const explore = (outcomes: readonly Exit.Exit<string, string>[]) =>
  Effect.runSync(ModelCheck.explore(CoordinatorChart, { children: { Worker: outcomes }, deadlocks: true }))

/** Told that its Worker only succeeds, the parent passes. No search has looked inside the Worker. */
const hopeful = explore([Exit.succeed("ok")])
/** Told that its Worker can fail too, the parent has somewhere to get stuck. */
const honest = explore([Exit.succeed("ok"), Exit.fail("Busy")])
const witness = honest.violations[0]!.trace

export const verdicts = { hopeful: hopeful.status, honest: honest.status, inside }

/** The parent at boot, or at the end of the witness, replayed step by step. */
export function replay(injected: boolean) {
  const { snapshot } = Effect.runSync(ModelCheck.replay(CoordinatorChart, injected ? witness : []))
  return {
    status: snapshot._tag,
    leaf: snapshot.configuration.includes("NeedsAttention")
      ? ("NeedsAttention" as const)
      : ("Running" as const),
    steps: injected ? witness.map(ModelCheck.formatStep) : [],
  }
}

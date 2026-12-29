import { Statechart, type StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { registerTasks, startPlan, WorkItem, WorkReport } from "./plannerExecutor.js"

export { WorkItem, WorkReport }
export const TaskGroupLayer: Layer.Layer<
  never,
  StatechartEngine.RegisterError,
  StatechartEngine.StatechartEngine
> = Layer.effectDiscard(registerTasks)

export const runPlan = (
  id: Statechart.RootInstanceId,
  input: typeof WorkItem.Type,
): Effect.Effect<
  typeof WorkReport.Type,
  StatechartEngine.DeclareError | StatechartEngine.StartError | StatechartEngine.ChangesError,
  StatechartEngine.StatechartEngine
> =>
  Effect.gen(function* () {
    const terminal = yield* startPlan(id, input)
    if (terminal._tag !== "Done") return yield* Effect.die(terminal)
    return terminal.value
  })

export const PlannerEntry = Statechart.contract({
  name: "Planner",
  input: WorkItem,
  output: WorkReport,
  error: Schema.Never,
})

import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const WorkItem = Schema.Struct({ task: Schema.NonEmptyString, subtasksRemaining: Schema.Int })
export const WorkReport = Schema.Struct({
  task: Schema.NonEmptyString,
  steps: Schema.Array(Schema.String),
  cappedAtDepth: Schema.optionalKey(Schema.Int),
})
export const DepthExceeded = Schema.TaggedStruct("RecursiveDepthExceeded", {
  chart: Schema.String,
  maximumDepth: Schema.Int,
  depth: Schema.Int,
})

const maximumDepth = 3
const member = { input: WorkItem, output: WorkReport, error: Schema.Never }
const group = Statechart.contract(
  { recursive: { maximumDepth }, members: { Planner: member, Executor: member } },
  ({ Planner: planner, Executor: executor }) => {
    const planRules = Rules.of<typeof Planner>()
    const plan = Query.fn(function* (child?: typeof WorkReport.Type) {
      const { task } = yield* Planner
      const depth = yield* planner.depth
      const step = `plan@${depth}:${task}`
      return child
        ? { ...child, task, steps: [step, ...child.steps] }
        : { task, steps: [step], cappedAtDepth: depth }
    })
    const work = Query.gen(function* () {
      const { task, subtasksRemaining } = yield* Planner
      return { task, subtasksRemaining }
    })
    class Planner extends State.Compound<Planner>()("Planner", WorkItem) {
      static states = States.make(() => [Planning, Delegating, PlanDone])
    }
    class Planning extends State.Atomic<Planning>()("Planning") {
      static rules = planRules(this, ({ always }) => [
        always(Delegating).when(Query.map(planner.depth, (depth) => depth < maximumDepth)),
        always(PlanDone, plan()),
      ])
    }
    class Delegating extends State.Atomic<Delegating>()("Delegating") {
      static rules = planRules(this, ({ spawn, on }) => [
        spawn(executor, work),
        on(executor.Done, PlanDone, ({ event }) => plan(event.value)),
      ])
    }
    class PlanDone extends State.Done<PlanDone>()("PlanDone", WorkReport) {}

    const executeRules = Rules.of<typeof Executor>()
    const execute = Query.fn(function* (child?: Omit<typeof WorkReport.Type, "task">) {
      const { task } = yield* Executor
      const depth = yield* executor.depth
      const step = `exec@${depth}:${task}`
      return { ...child, task, steps: [step, ...(child?.steps ?? [])] }
    })
    const subtask = Query.gen(function* () {
      const { task, subtasksRemaining } = yield* Executor
      return { task: `${task}/sub-${subtasksRemaining}`, subtasksRemaining: subtasksRemaining - 1 }
    })
    class Executor extends State.Compound<Executor>()("Executor", WorkItem) {
      static states = States.make(() => [Inspecting, Subplanning, ExecDone])
    }
    class Inspecting extends State.Atomic<Inspecting>()("Inspecting") {
      static rules = executeRules(this, ({ always }) => [
        always(Subplanning).when(
          Query.gen(function* () {
            return (yield* Executor).subtasksRemaining > 0
          }),
        ),
        always(ExecDone, execute()),
      ])
    }
    class Subplanning extends State.Atomic<Subplanning>()("Subplanning") {
      static rules = executeRules(this, ({ spawn, on }) => [
        spawn(planner, subtask),
        on(planner.Done, ExecDone, ({ event }) => execute(event.value)),
        on(planner.Defect, ExecDone, ({ event }) => {
          const hit = Schema.decodeUnknownSync(DepthExceeded)(event.defect)
          return execute({
            steps: [`stopped:${hit.chart}@${hit.depth}/${hit.maximumDepth}`],
            cappedAtDepth: hit.depth,
          })
        }).when(({ event }) => Schema.is(DepthExceeded)(event.defect)),
      ])
    }
    class ExecDone extends State.Done<ExecDone>()("ExecDone", WorkReport) {}

    return {
      Planner: planner.make(Planner, { init: ({ input }) => [new Planner(input)] }),
      Executor: executor.make(Executor, { init: ({ input }) => [new Executor(input)] }),
    }
  },
)

export const registerTasks = Effect.all([group.Planner.register(), group.Executor.register()])
export const startPlan = (id: Statechart.RootInstanceId, input: typeof WorkItem.Type) =>
  Effect.gen(function* () {
    const client = (yield* group.Planner.client)(id)
    yield* client.start(input)
    return yield* client.awaitTerminal
  })

import { Query, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const WorkItem = Schema.Struct({
  task: Schema.NonEmptyString,
  subtasksRemaining: Schema.Int,
})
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

function prependStep(step: string, task: string, child: typeof WorkReport.Type) {
  return { ...child, task, steps: [step, ...child.steps] }
}

const member = { input: WorkItem, output: WorkReport, error: Schema.Never }
export type Strategy = "guard" | "catch" | "escalate"
function makeTaskGroup(maximumDepth: number, strategy: Strategy) {
  return Statechart.contract(
    {
      recursive: { maximumDepth },
      members: { Planner: member, Executor: member },
    },
    ({ Planner: planner, Executor: executor }) => {
      const planRules = Rules.of<typeof Planner>()
      class Planner extends State.Compound<Planner>()("Planner", WorkItem) {
        static states = States.make(() => [Planning, Delegating, PlanDone])
      }
      class Planning extends State.Atomic<Planning>()("Planning") {
        static rules = planRules(this, ({ always }) => [
          always(Delegating).when(Query.map(planner.depth, (depth) => depth < maximumDepth)),
          always(
            PlanDone,
            Query.gen(function* () {
              const { task } = yield* Planner
              const depth = yield* planner.depth
              return { task, steps: [`plan@${depth}:${task}`], cappedAtDepth: depth }
            }),
          ),
        ])
      }
      class Delegating extends State.Atomic<Delegating>()("Delegating") {
        static rules = planRules(this, ({ spawn, on }) => [
          spawn(
            executor,
            Query.gen(function* () {
              const { task, subtasksRemaining } = yield* Planner
              return { task, subtasksRemaining }
            }),
          ),
          on(executor.Done, PlanDone, ({ event }) =>
            Query.gen(function* () {
              const { task } = yield* Planner
              const depth = yield* planner.depth
              return prependStep(`plan@${depth}:${task}`, task, event.value)
            }),
          ),
        ])
      }
      class PlanDone extends State.Done<PlanDone>()("PlanDone", WorkReport) {}

      const executeRules = Rules.of<typeof Executor>()
      class Executor extends State.Compound<Executor>()("Executor", {
        ...WorkItem.fields,
        refusal: Schema.optionalKey(DepthExceeded),
      }) {
        static states = States.make(() => [Inspecting, Subplanning, ExecDone])
      }
      class Inspecting extends State.Atomic<Inspecting>()("Inspecting") {
        static rules = executeRules(this, ({ always }) => [
          always(Subplanning).when(
            Query.gen(function* () {
              const work = yield* Executor
              const depth = yield* executor.depth
              return work.subtasksRemaining > 0 && (strategy !== "guard" || depth < maximumDepth)
            }),
          ),
          always(
            ExecDone,
            Query.gen(function* () {
              const { task, subtasksRemaining } = yield* Executor
              const depth = yield* executor.depth
              return {
                task,
                steps: [`exec@${depth}:${task}`],
                ...(subtasksRemaining > 0 && { cappedAtDepth: depth }),
              }
            }),
          ),
        ])
      }
      class Subplanning extends State.Atomic<Subplanning>()("Subplanning") {
        static rules = executeRules(this, ({ spawn, on }) => [
          spawn(
            planner,
            Query.gen(function* () {
              const { task, subtasksRemaining } = yield* Executor
              return {
                task: `${task}/sub-${subtasksRemaining}`,
                subtasksRemaining: subtasksRemaining - 1,
              }
            }),
          ),
          on(planner.Done, ExecDone, ({ event }) =>
            Query.gen(function* () {
              const { task } = yield* Executor
              const depth = yield* executor.depth
              return prependStep(`exec@${depth}:${task}`, task, event.value)
            }),
          ),
          ...(strategy === "catch"
            ? [
                on(planner.Defect, ExecDone, ({ event }) =>
                  Query.gen(function* () {
                    const { task } = yield* Executor
                    const depth = yield* executor.depth
                    const hit = Schema.decodeUnknownSync(DepthExceeded)(event.defect)
                    return {
                      task,
                      steps: [
                        `exec@${depth}:${task}`,
                        `stopped:${hit.chart}@${hit.depth}/${hit.maximumDepth}`,
                      ],
                      cappedAtDepth: hit.depth,
                    }
                  }),
                )
                  .when(({ event }) => Schema.is(DepthExceeded)(event.defect))
                  .update(Executor, ({ event }) => ({
                    refusal: Schema.decodeUnknownSync(DepthExceeded)(event.defect),
                  })),
              ]
            : []),
        ])
      }
      class ExecDone extends State.Done<ExecDone>()("ExecDone", WorkReport) {}

      return {
        Planner: planner.make(Planner, { init: ({ input }) => [new Planner(input)] }),
        Executor: executor.make(Executor, { init: ({ input }) => [new Executor(input)] }),
      }
    },
  )
}

const group = makeTaskGroup(3, "catch")
export const registerTasks = Effect.all([group.Planner.register(), group.Executor.register()])
export const startPlan = (id: Statechart.RootInstanceId, input: typeof WorkItem.Type) =>
  Effect.gen(function* () {
    const client = (yield* group.Planner.client)(id)
    yield* client.start(input)
    return yield* client.awaitTerminal
  })

export const runExample = Effect.gen(function* () {
  yield* registerTasks
  return yield* startPlan(Statechart.id("release-1"), { task: "ship-release", subtasksRemaining: 1 })
}).pipe(Effect.provide(StatechartEngine.layerMemory))

// Only the lab needs to choose a strategy at runtime.
export type TaskMachine = Statechart.AnyStatechart & {
  readonly input: typeof WorkItem
  readonly depth: Query.Of<number>
  register(): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
}

export function taskMachines(strategy: Strategy): Record<"Planner" | "Executor", TaskMachine> {
  return strategy === "catch" ? group : makeTaskGroup(3, strategy)
}

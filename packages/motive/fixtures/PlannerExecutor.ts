import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Usage = Resource.make("Usage", { key: Schema.String, resource: Schema.Finite })
export const Lease = Resource.make("Lease", { key: Schema.String, resource: Schema.String })
export const Pool = Lease.slot("Pool")
export const Meter = Activity.make("Meter", {
  input: Schema.Struct({ lease: Lease.Input }),
  success: Schema.Struct({ billed: Usage.Output }),
})
export const Delegate = Schema.TaggedStruct("Delegate", {})
export const boundary = {
  output: Schema.Never,
  error: Schema.Never,
  accepts: [Delegate],
  resources: [Usage.Output],
  slots: [{ slot: Pool, resources: [Lease.Input] }],
} as const

// Both handles exist before either implementation closes.
export const Planner = Statechart.contract({ name: "Planner", ...boundary })
export const Executor = Statechart.contract({ name: "Executor", ...boundary })
const plan = Rules.of<typeof Plan>()
export class Plan extends State.Compound<Plan>()("Planner") {
  static states = States.make(() => [Decide, HandOff])
}
export class Decide extends State.Atomic<Decide>()("Decide") {
  static rules = plan(this, ({ on }) => [on(Delegate, HandOff)])
}
export class HandOff extends State.Atomic<HandOff>()("HandOff") {
  static rules = plan(this, ({ spawn }) => [spawn(Executor).bind(Executor.Pool, Pool)])
}
export const PlannerChart = Planner.make(Plan)

const execute = Rules.of<typeof Execute>()
export class Execute extends State.Compound<Execute>()("Executor") {
  static states = States.make(() => [Perform, Subplan])
}
export class Perform extends State.Atomic<Perform>()("Perform") {
  static rules = execute(this, ({ invoke, on }) => [
    invoke(Meter, () => ({ lease: Lease.acquire("execution") })).using(Pool),
    on(Meter.Done),
    on(Meter.Error),
    on(Delegate, Subplan),
  ])
}
export class Subplan extends State.Atomic<Subplan>()("Subplan") {
  static rules = execute(this, ({ spawn }) => [spawn(Planner).bind(Planner.Pool, Pool)])
}
export const ExecutorChart = Executor.make(Execute)

// Name the implementations at module scope so declaration emit never
// serializes an anonymous Schema.Class (including its generic extend method).
let recursive: { readonly Planner: typeof Planner; readonly Executor: typeof Executor }
const loopPlan = Rules.of<typeof LoopPlan>()
export class LoopPlan extends State.Atomic<LoopPlan>()("Planner") {
  static rules = loopPlan(this, ({ spawn, on }) => [
    on(Delegate),
    spawn(recursive.Executor).bind(recursive.Executor.Pool, Pool),
  ])
}
const loopExecute = Rules.of<typeof LoopExecute>()
export class LoopExecute extends State.Atomic<LoopExecute>()("Executor") {
  static rules = loopExecute(this, ({ spawn, on }) => [
    on(Delegate),
    spawn(recursive.Planner).bind(recursive.Planner.Pool, Pool),
  ])
}
export const group = Statechart.contract(
  {
    recursive: { maximumDepth: 5 },
    members: { Planner: boundary, Executor: boundary },
  },
  (handles) => {
    recursive = handles
    return { Planner: handles.Planner.make(LoopPlan), Executor: handles.Executor.make(LoopExecute) }
  },
)
export const recursiveNames = [group.Planner.name, group.Executor.name] as const

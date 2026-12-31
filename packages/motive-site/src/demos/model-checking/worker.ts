import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Retry = Schema.TaggedStruct("Retry", {})
export const Abort = Schema.TaggedStruct("Abort", {})
export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const PoolSlot = Pool.slot("Pool")
export const RunJob = Activity.make("RunJob", {
  input: Schema.Struct({ permit: Pool.Input }),
  success: Schema.String,
})

/** What ships. RunJob claims its permit from a slot, which only a parent can bind. */
const rules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Working, Blocked, Finished, Failed])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RunJob, claimPermit).using(PoolSlot),
    on(RunJob.Done, Finished, ({ event }) => event.value),
    on(RunJob.Error, Blocked, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class Blocked extends State.Atomic<Blocked>()("Blocked", { reason: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Retry, Working),
    on(Abort, Failed, ({ state }) => state.reason),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.String) {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const claimPermit = () => ({ permit: Pool.acquire("job-1") })
export const WorkerChart = Statechart.make(Worker, { accepts: [Retry, Abort] })
export const LocalPool = Pool.as("LocalPool")

const coordinatorRules = Rules.of<typeof Coordinator>()
class Coordinator extends State.Compound<Coordinator>()("Coordinator") {
  static states = States.make(() => [Running, Complete, NeedsAttention])
  static rules = coordinatorRules(this, ({ provide }) => [provide(LocalPool)])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = coordinatorRules(this, ({ spawn, on }) => [
    spawn(WorkerChart).bind(WorkerChart.Pool, LocalPool),
    on(WorkerChart.Done, Complete, ({ event }) => event.value),
    on(WorkerChart.Error, NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Schema.String) {}
class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}
export const CoordinatorChart = Statechart.make(Coordinator)

import { ModelCheck, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Exit, Schema } from "effect"
import { Abort, claimPermit, LocalPool, Pool, Retry, RunJob } from "./worker.js"

/** The shipped Worker, closed over a pool of its own, so that a search can start in it. */
const rules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Working, Blocked, Finished, Failed])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(LocalPool),
    invoke(RunJob, claimPermit),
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
const WorkerModel = Statechart.make(Worker, { accepts: [Retry, Abort] })

const busy = Resource.Unavailable(Pool).make({
  resource: "Pool",
  key: "job-1",
  permits: 1,
  path: ["permit"],
  reason: "Busy",
})

/** What a search inside the Worker says, through success and an unavailable Resource. */
export const inside = Effect.runSync(
  ModelCheck.explore(WorkerModel, {
    events: [Retry.make({}), Abort.make({})],
    activities: { RunJob: [Exit.succeed("ok"), Exit.fail(busy)] },
    deadlocks: true,
    forbidUnreachable: true,
  }),
).status

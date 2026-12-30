import { Activity, Resource, Rules, State, Statechart, type StatechartEngine } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const Completion = ModelPool.slot("Completion")
const sandbox = Rules.of<typeof Sandbox>()
export class Sandbox extends State.Atomic<Sandbox>()("Sandbox", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = sandbox(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Sandbox, ({ event }) => ({ result: event.value })),
    on(CompletePrompt.Error).update(Sandbox, ({ event }) => ({ result: event.error.reason })),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })
export const sandboxChart = Statechart.make(Sandbox)
const ModelPools = ModelPool.as("ModelPools")
const local = Rules.of<typeof Application>()
class Application extends State.Atomic<Application>()("Application") {
  static rules = local(this, ({ provide, spawn }) => [
    provide(ModelPools),
    spawn(jobChart).bind(jobChart.Completion, ModelPools),
  ])
}
const job = Rules.of<typeof Job>()
export class Job extends State.Atomic<Job>()("Job", { result: Schema.optionalKey(Schema.String) }) {
  static rules = job(this, ({ invoke, on, spawn }) => [
    spawn(sandboxChart).bind(sandboxChart.Completion, Completion),
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Job, ({ event }) => ({ result: event.value })),
    on(CompletePrompt.Error).update(Job, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const jobChart = Statechart.make(Job)
export const chart = Statechart.make(Application)

const pool = Rules.of<typeof Pool>()
class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = pool(this, ({ provide }) => [provide(ModelPools)])
}
export const PoolChart = Statechart.make(Pool)
const Pools = PoolChart.resource(ModelPools)
export function permitted(consumerRoot: { chartName: string }, claimant: { chartName: string }) {
  return consumerRoot.chartName === "Job" && claimant.chartName !== "Sandbox"
}
const access = [
  Pools.authorize({ input: ({ consumerRoot, claimant }) => permitted(consumerRoot, claimant) }),
]
const slots = { Completion: Pools.instance(Statechart.id("pool")) }
export const provider = ModelPool.toLayer({
  acquire: () => Effect.succeed("ready"),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
export const bindings = {
  activities: { CompletePrompt: CompletePrompt.of(({ input }) => Effect.succeed(input.model)) },
}

type Registration = Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
export const registerPool: Registration = PoolChart.register(undefined, { access }).pipe(
  Effect.provide(provider),
)
export const registerJob: Registration = jobChart.register(bindings, { slots })

export default chart

// Compile the article’s consecutive excerpts with their surrounding declarations.
export function completeProviderExcerpts(files: Map<string, string>) {
  const service = files.get("provider-service.ts")!
  const worker = files.get("prompt-worker.ts")!
  const relay = files.get("provider-relay.ts")!
  const shared = service
    .slice(0, service.indexOf("const rules ="))
    .replace(/const (Primary|Fallback) = .*\n/gu, "")
  const request = service.slice(
    service.indexOf("const request ="),
    service.indexOf("export const ServiceChart"),
  )
  files.set("prompt-worker.ts", [shared, worker, request].join("\n"))
  files.set("provider-relay.ts", [shared, worker, request, relay].join("\n"))
  files.set(
    "pool-access.ts",
    shared +
      request +
      `
import { Effect, Layer } from "effect"
const ModelPools = ModelPool.as("ModelPools")
const pool = Rules.of<typeof Pool>()
class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = pool(this, ({ provide }) => [provide(ModelPools)])
}
const PoolChart = Statechart.make(Pool)
const Completion = ModelPool.slot("Completion")
const job = Rules.of<typeof Job>()
class Job extends State.Atomic<Job>()("Job") {
  static rules = job(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const JobChart = Statechart.make(Job)
const jobHandlers = { activities: { CompletePrompt: CompletePrompt.of(({input}) => Effect.succeed(input.model)) } }
const poolHooks = { acquire: () => Effect.succeed("ready"), release: () => Effect.void, releaseGrant: () => Effect.void }
` +
      files.get("pool-access.ts")!,
  )
}

import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Suspend = Schema.TaggedStruct("Suspend", {})
export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const WorkerCompletion = ModelPool.slot("WorkerCompletion")
const leaf = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = leaf(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(WorkerCompletion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })
export const worker = Statechart.make(PromptWorker)
const ModelPools = ModelPool.as("ModelPools")
const Backup = ModelPool.as("Backup")
const rules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(ModelPools),
    provide(Backup),
    spawn(relay).bind(relay.Completion, ModelPools),
  ])
}
const Completion = ModelPool.slot("Completion")
const forward = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = forward(this, ({ spawn }) => [spawn(worker).bind(worker.WorkerCompletion, Completion)])
}
export const relay = Statechart.make(Relay)
export const chart = Statechart.make(Host)

// Compare implicit resolution before choosing an explicit slot.
export function implicit(count: 0 | 1 | 2): Pick<typeof chart, "resourceRequirements"> {
  const tree = Rules.of<typeof Service>()
  class Service extends State.Compound<Service>()("Service") {
    static states = States.make(() => [Working, Standby])
    static rules = tree(this, ({ provide, on }) =>
      count === 0
        ? [on(Suspend, Standby)]
        : count === 1
          ? [on(Suspend, Standby), provide(ModelPools)]
          : [on(Suspend, Standby), provide(ModelPools), provide(Backup)],
    )
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = tree(this, ({ invoke, on }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done),
      on(CompletePrompt.Error),
    ])
  }
  class Standby extends State.Atomic<Standby>()("Standby") {
    static rules = tree(this, ({ provide }) => [provide(ModelPool)])
  }
  return Statechart.make(Service, { accepts: [Suspend] })
}

export default chart

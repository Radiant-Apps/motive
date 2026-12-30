import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })

// The Playground supplies a parent. Starting chart on its own leaves the requirement open.
const host = Rules.of<typeof Preview>()
class Preview extends State.Atomic<Preview>()("Preview") {
  static rules = host(this, ({ provide, spawn }) => [provide(ModelPool), spawn(chart)])
}
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const rules = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })

export const chart = Statechart.make(PromptWorker)
export const requirements = chart.resourceRequirements
export const preview = Statechart.make(Preview)
export default preview

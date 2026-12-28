import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}

export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, Published])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done, Published, ({ event }) => event.value),
  ])
}
export class Published extends State.Atomic<Published>()("Published", RenderResult.fields) {}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart

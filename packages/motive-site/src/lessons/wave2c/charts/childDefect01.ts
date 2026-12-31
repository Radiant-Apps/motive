import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ invoke }) => [invoke(RenderEdition)])
}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const publish = Rules.of<typeof Publication>()
export class Publication extends State.Atomic<Publication>()("Publication") {
  static rules = publish(this, ({ spawn, on }) => [spawn(Renderer), on(Renderer.Defect)])
}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart

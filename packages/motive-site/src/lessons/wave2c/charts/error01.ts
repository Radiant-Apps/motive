import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", { file: Schema.String })

export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult, error: MissingAsset })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),

    on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Renderer), on(Renderer.Done), on(Renderer.Error)])
}

export const PublicationChart = Statechart.make(Publication)

export default PublicationChart

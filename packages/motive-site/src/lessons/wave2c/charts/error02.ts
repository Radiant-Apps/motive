import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", { file: Schema.String })
export const Forward = Schema.TaggedStruct("Forward", {})
export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult, error: MissingAsset })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", {
  forward: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
    on(Forward).update(Rendering, () => ({ forward: true })),
    on(RenderEdition.Error)
      .when(({ state }) => state.forward)
      .escalate(),
    on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Forward] })
export type RenderFailure = Statechart.BoundaryFailure<typeof RenderJob>
const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, NeedsRevision])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done),
    on(Renderer.Error, NeedsRevision, ({ event }) => ({ error: event.error, cause: event.cause })),
  ])
}
export class NeedsRevision extends State.Atomic<NeedsRevision>()("NeedsRevision", {
  error: MissingAsset,
  cause: Schema.Cause(MissingAsset, Schema.Defect()),
}) {}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart

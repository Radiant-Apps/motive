import { StatechartEngine, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Layer, Effect, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", { documentId: Schema.String, percent: Schema.Int })
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})
export const Disconnect = Schema.TaggedStruct("Disconnect", {})
export const Restart = Schema.TaggedStruct("Restart", {})
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Disconnected])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ on }) => [
    on(Disconnect, Disconnected, () => "offline"),
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
  ])
}
export class Disconnected extends State.Error<Disconnected>()("Disconnected", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Disconnect] })

const Renderer = RenderJobChart.as("Renderer")
export const RetryRender = Retry.make("RetryRender")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Atomic<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer).retry(RetryRender),
    on(Renderer.Error),
    on(Renderer.emits.RenderProgress).update(ExportJob, ({ event }) => ({ progress: event.percent })),
    on(Restart, ExportJob).reenter(),
  ])
}
export const ExportJobChart = Statechart.make(ExportJob, { accepts: [Restart] })

export const retryRender = () => ({ times: 1 })

export const observeProgress = (report: (percent: number) => void) =>
  RenderJobChart.toLayer({
    emits: { RenderProgress: ({ event }) => Effect.sync(() => report(event.percent)) },
  }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export default ExportJobChart

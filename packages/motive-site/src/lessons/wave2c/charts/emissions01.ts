import { StatechartEngine, Rules, State, Statechart } from "@radiantops/motive"
import { Layer, Effect, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", { documentId: Schema.String, percent: Schema.Int })
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})

const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ on }) => [
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
  ])
}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Atomic<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ spawn }) => [spawn(Renderer)])
}
export const ExportJobChart = Statechart.make(ExportJob)

export const observeProgress = (report: (percent: number) => void) =>
  RenderJobChart.toLayer({
    emits: { RenderProgress: ({ event }) => Effect.sync(() => report(event.percent)) },
  }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export default ExportJobChart

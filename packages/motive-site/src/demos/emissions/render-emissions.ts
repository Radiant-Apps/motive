import { Rules, State, Statechart, States, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", {
  documentId: Schema.String,
  percent: Schema.Int,
})
export const Heartbeat = Schema.TaggedStruct("Heartbeat", {
  documentId: Schema.String,
})
export const Finish = Schema.TaggedStruct("Finish", {
  file: Schema.String,
})
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})
export const RenderHeartbeat = Schema.TaggedStruct("RenderHeartbeat", {
  documentId: Schema.String,
})

const renderRules = Rules.of<typeof RenderJob>()

export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered])
}

export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = renderRules(this, ({ on }) => [
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
    on(Heartbeat).emit(RenderHeartbeat, ({ event }) => ({
      documentId: event.documentId,
    })),
    on(Finish, Rendered, ({ event }) => ({ file: event.file })),
  ])
}

export class Rendered extends State.Done<Rendered>()("Rendered", Schema.Struct({ file: Schema.String })) {}

export const RenderJobChart = Statechart.make(RenderJob, {
  accepts: [Render, Heartbeat, Finish],
})

export const Renderer = RenderJobChart.as("Renderer")

const exportRules = Rules.of<typeof ExportJob>()

export class ExportJob extends State.Compound<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Exporting, Published])
}

export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = exportRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.emits.RenderProgress).update(ExportJob, ({ event }) => ({
      progress: event.percent,
    })),
    on(Renderer.Done, Published, ({ event }) => ({ file: event.value.file })),
  ])
}

export class Published extends State.Done<Published>()(
  "Published",
  Schema.Struct({ file: Schema.String }),
) {}

export const ExportJobChart = Statechart.make(ExportJob)

export const ExportLive = Layer.mergeAll(
  RenderJobChart.toLayer({
    emits: {
      RenderProgress: ({ event, idempotencyKey }) =>
        Effect.logInfo(`telemetry ${event.documentId}: ${event.percent}% (${idempotencyKey})`),
      RenderHeartbeat: ({ event }) => Effect.logDebug(`heartbeat ${event.documentId}`),
    },
  }),
  ExportJobChart.toLayer(),
).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

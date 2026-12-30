import { Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", {
  documentId: Schema.String,
  percent: Schema.Int,
})
export const Finish = Schema.TaggedStruct("Finish", {
  file: Schema.String,
})
export const Disconnect = Schema.TaggedStruct("Disconnect", {})
export const Restart = Schema.TaggedStruct("Restart", {})
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})

const renderRules = Rules.of<typeof RenderJob>()

export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, Disconnected])
}

export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = renderRules(this, ({ on }) => [
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
    on(Finish, Rendered, ({ event }) => ({ file: event.file })),
    on(Disconnect, Disconnected, () => "offline"),
  ])
}

export class Rendered extends State.Done<Rendered>()("Rendered", Schema.Struct({ file: Schema.String })) {}

export class Disconnected extends State.Error<Disconnected>()("Disconnected", Schema.String) {}

export const RenderJobChart = Statechart.make(RenderJob, {
  accepts: [Render, Finish, Disconnect],
})

export const Renderer = RenderJobChart.as("Renderer")
export const RetryRender = Retry.make("RetryRender")

const exportRules = Rules.of<typeof ExportJob>()

export class ExportJob extends State.Compound<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Exporting, Published, Failed])
}

export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = exportRules(this, ({ spawn, on }) => [
    spawn(Renderer).retry(RetryRender),
    on(Renderer.emits.RenderProgress).update(ExportJob, ({ event }) => ({
      progress: event.percent,
    })),
    on(Renderer.Done, Published, ({ event }) => ({ file: event.value.file })),
    on(Renderer.Error, Failed, ({ event }) => ({ reason: event.error })),
    on(Restart, Exporting).reenter(),
  ])
}

export class Published extends State.Done<Published>()(
  "Published",
  Schema.Struct({ file: Schema.String }),
) {}

export class Failed extends State.Error<Failed>()("Failed", Schema.Struct({ reason: Schema.String })) {}

export const ExportJobChart = Statechart.make(ExportJob, {
  accepts: [Restart],
})

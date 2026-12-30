import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ExportDocument = Schema.TaggedStruct("ExportDocument", {
  documentId: Schema.NonEmptyString,
})
export const Replace = Schema.TaggedStruct("Replace", {})

export const Render = Schema.TaggedStruct("Render", {
  documentId: Schema.NonEmptyString,
})
export const Finish = Schema.TaggedStruct("Finish", {})

const renderRules = Rules.of<typeof RenderJob>()

export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Waiting, Rendering, Rendered])
}

export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = renderRules(this, ({ on }) => [
    on(Render, Rendering, ({ event }) => ({ documentId: event.documentId })),
  ])
}

export class Rendering extends State.Atomic<Rendering>()("Rendering", {
  documentId: Schema.NonEmptyString,
}) {
  static rules = renderRules(this, ({ on }) => [
    on(Finish, Rendered, ({ state }) => state.documentId),
  ])
}

export class Rendered extends State.Done<Rendered>()(
  "Rendered",
  Schema.NonEmptyString,
) {}

export const RenderJobChart = Statechart.make(RenderJob, {
  accepts: [Render, Finish],
})

const Renderer = RenderJobChart.as("Renderer")
const exportRules = Rules.of<typeof ExportJob>()

export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting, Ready])
}

export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = exportRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(ExportDocument).send(Renderer.events.Render, ({ event }) => ({
      documentId: event.documentId,
    })),
    on(Replace, Exporting).reenter(),
    on(Renderer.Done, Ready, ({ event }) => ({ artifactId: event.value })),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready", {
  artifactId: Schema.NonEmptyString,
}) {}

export const ExportJobChart = Statechart.make(ExportJob, {
  accepts: [ExportDocument, Replace],
})

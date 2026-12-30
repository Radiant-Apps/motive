import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ExportDocument = Schema.TaggedStruct("ExportDocument", { documentId: Schema.NonEmptyString })
export const Render = Schema.TaggedStruct("Render", { documentId: Schema.NonEmptyString })
export const Finish = Schema.TaggedStruct("Finish", {})
export const Replace = Schema.TaggedStruct("Replace", {})
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Waiting, Rendering, Rendered])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = render(this, ({ on }) => [
    on(Render, Rendering, ({ event }) => ({ documentId: event.documentId })),
  ])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", { documentId: Schema.String }) {
  static rules = render(this, ({ on }) => [on(Finish, Rendered, ({ state }) => state.documentId)])
}
export class Rendered extends State.Done<Rendered>()("Rendered", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Finish] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting, Ready])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(ExportDocument).send(Renderer.events.Render, ({ event }) => ({ documentId: event.documentId })),
    on(Replace, Exporting).reenter(),
    on(Renderer.Done, Ready),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}
export const ExportJobChart = Statechart.make(ExportJob, { accepts: [ExportDocument, Replace] })

export default ExportJobChart

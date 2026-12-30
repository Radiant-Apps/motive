import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { ExportDocument, RenderJobChart } from "./export-mail.js"

export const Dispatch = Schema.TaggedStruct("Dispatch", { format: Schema.String })
export const Drop = Schema.TaggedStruct("Drop", {})

const Renderer = RenderJobChart.as("Renderer")
const local = Rules.of<typeof ExportJob>()
class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting])
}
class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = local(this, ({ spawn, on }) => [spawn(Renderer), on(ExportDocument), on(Renderer.Done)])
}
export const ParentOnly = Statechart.make(ExportJob, { accepts: [ExportDocument] })

const Workers = RenderJobChart.each("Workers")
const rules = Rules.of<typeof BatchExport>()
class BatchExport extends State.Compound<BatchExport>()("BatchExport") {
  static states = States.make(() => [Batching])
}
export class Batching extends State.Atomic<Batching>()("Batching", {
  queue: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["pdf", "epub"]))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Workers, ({ state }) => state.queue),
    on(Dispatch).send(Workers.events.Render, ({ event, to }) =>
      to(event.format, { documentId: "guide-42" }),
    ),
    on(Drop)
      .send(Workers.events.Render, ({ to }) => to("epub", { documentId: "guide-42" }))
      .update(Batching, ({ target }) => ({ queue: target.queue.filter((key) => key !== "epub") })),
    on(Workers.MemberDone),
  ])
}
export const BatchExportChart = Statechart.make(BatchExport, { accepts: [Dispatch, Drop] })

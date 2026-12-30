import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { RenderJobChart } from "./export-mail.js"

export const BeginExport = Schema.TaggedStruct("BeginExport", {
  documentId: Schema.NonEmptyString,
})
export const ForceFinish = Schema.TaggedStruct("ForceFinish", {})

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof DocumentExport>()

export class DocumentExport extends State.Compound<DocumentExport>()("DocumentExport") {
  static states = States.make(() => [Idle, Exporting, Ready])
}

export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginExport, Exporting, ({ event }) => ({ documentId: event.documentId })),
  ])
}

export class Exporting extends State.Atomic<Exporting>()("Exporting", {
  documentId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ spawn, entry, on }) => [
    spawn(Renderer),
    entry().send(Renderer.events.Render, ({ state }) => ({
      documentId: state.documentId,
    })),
    // Finish is default-constructible, so a singular child send can omit the producer.
    on(ForceFinish).send(Renderer.events.Finish),
    on(Renderer.Done, Ready, ({ event }) => ({ artifactId: event.value })),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready", {
  artifactId: Schema.NonEmptyString,
}) {}

export const DocumentExportChart = Statechart.make(DocumentExport, {
  accepts: [BeginExport, ForceFinish],
})

import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginExport = Schema.TaggedStruct("BeginExport", {
  documentId: Schema.NonEmptyString,
  revision: Schema.Int,
})
export const Edit = Schema.TaggedStruct("Edit", { revision: Schema.Int })
export const CancelExport = Schema.TaggedStruct("CancelExport", {})
export const ExportInput = Schema.Struct({
  documentId: Schema.NonEmptyString,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const UploadDocument = Activity.make("UploadDocument", {
  input: ExportInput,
  success: Schema.String,
})
const work = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Uploading, Uploaded])
}
export class Uploading extends State.Atomic<Uploading>()("Uploading", ExportInput.fields) {
  static rules = work(this, ({ invoke, on }) => [
    invoke(UploadDocument, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(UploadDocument.Done, Uploaded, ({ event }) => event.value),
  ])
}
export class Uploaded extends State.Done<Uploaded>()("Uploaded", Schema.String) {}
export const ExportJobChart = Statechart.make(ExportJob, {
  input: ExportInput,
  init: ({ input }) => [new Uploading(input)],
})

const ExportWorker = ExportJobChart.as("ExportWorker")
const rules = Rules.of<typeof Document>()
export class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Exporting])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(BeginExport, Exporting, ({ event }) => ({ documentId: event.documentId, revision: event.revision })),
  ])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting", {
  documentId: Schema.String,
  revision: Schema.Int,
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(ExportWorker, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(Edit).update(Exporting, ({ event }) => ({ revision: event.revision })),
    on(CancelExport, Draft),
    on(ExportWorker.Done, Draft),
  ])
}
export const DocumentChart = Statechart.make(Document, { accepts: [BeginExport, Edit, CancelExport] })

export default DocumentChart

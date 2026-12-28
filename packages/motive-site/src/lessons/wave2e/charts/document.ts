import { Rules, State, Statechart, States } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

type PublishBrand = { readonly brand: unique symbol }
export class Publish extends Schema.TaggedClass<Publish, PublishBrand>()("Publish", {
  request: Schema.String,
  edition: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}
export const IndexRequested = Schema.TaggedStruct("IndexRequested", {
  edition: Schema.Int,
})
const rules = Rules.of<typeof Document>()

export class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Published])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Publish, Published).emit(IndexRequested, ({ event }) => ({ edition: event.edition })),
  ])
}
export class Published extends State.Atomic<Published>()("Published") {}

export const DocumentChart = Statechart.make(Document, { accepts: Publish })

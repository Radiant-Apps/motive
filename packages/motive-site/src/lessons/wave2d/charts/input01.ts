import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SourceDocument = Resource.make("SourceDocument", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
})
const Input = Schema.Struct({ document: SourceDocument.Input })
export const IndexDocument = Activity.make("IndexDocument", { input: Input, success: Schema.Int })
export const Producer = Resource.ProducerSchemaOf(Input)
export const Durable = Resource.DurableSchemaOf(Input)
export const Handler = Resource.HandlerSchemaOf(Input)
export type Claim = Activity.ActivityProducerInputOf<typeof IndexDocument>
export type Saved = Activity.ActivityDurableInputOf<typeof IndexDocument>
export type Acquired = Activity.ActivityInputOf<typeof IndexDocument>
export const claim: Claim = { document: SourceDocument.acquire("doc-42") }
const rules = Rules.of<typeof Indexer>()
class Indexer extends State.Atomic<Indexer>()("Indexer") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(SourceDocument),
    invoke(IndexDocument, () => claim),
    on(IndexDocument.Done),
    on(IndexDocument.Error),
  ])
}
export const chart = Statechart.make(Indexer)
export const sample = { title: "Launch notes", body: "Keep the draft outside the saved chart frame." }
export const hooks = SourceDocument.of({
  acquire: () => Effect.succeed(sample),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})

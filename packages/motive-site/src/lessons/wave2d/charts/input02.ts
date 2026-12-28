import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SourceDocument = Resource.make("SourceDocument", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
})
const Input = Schema.Struct({ documents: Schema.Array(Schema.Struct({ source: SourceDocument.Input })) })
export const IndexDocuments = Activity.make("IndexDocuments", { input: Input, success: Schema.Int })
export function produce(permits: number) {
  return {
    documents: [
      { source: SourceDocument.acquire("doc-42") },
      { source: SourceDocument.acquire("doc-42", { permits }) },
    ],
  }
}
const rules = Rules.of<typeof Indexer>()
class Indexer extends State.Atomic<Indexer>()("Indexer", { permits: Schema.Int }) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(SourceDocument),
    invoke(IndexDocuments, ({ state }) => produce(state.permits)),
    on(IndexDocuments.Done),
    on(IndexDocuments.Error),
  ])
}
export const chart = Statechart.make(Indexer, {
  input: Schema.Int,
  init: ({ input }) => [new Indexer({ permits: input })],
})
export const sample = { title: "Launch notes", body: "Keep the draft outside the saved chart frame." }
export const hooks = SourceDocument.of({
  acquire: () => Effect.succeed(sample),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})

export const simulation = Simulator.make(chart, { input: 1 })

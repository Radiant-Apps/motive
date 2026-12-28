import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
const DraftFiles = DraftFile.as("DraftFiles")
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
const rules = Rules.of<typeof Counting>()
export class Counting extends State.Atomic<Counting>()("Counting", {
  words: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done).update(Counting, ({ event }) => ({ words: event.value })),
    on(CountWords.Error),
  ])
}
export const chart = Statechart.make(Counting)
export const sentinel = "TOP-SECRET-SENTINEL-42"
export const hooks = DraftFile.of({
  acquire: ({ key }) => Effect.succeed({ text: "Withhold " + key + " from publication " + sentinel }),
  release: (_request) => Effect.void,
  releaseGrant: (_request) => Effect.void,
})
export const provider = DraftFile.toLayer(hooks)
export function count(draft: { readonly text: string }) {
  return draft.text.trim().split(/\s+/u).length
}
export const projection = chart.at(Counting).select()

import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
const DraftFiles = DraftFile.as("DraftFiles")
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
export const sentinel = "TOP-SECRET-SENTINEL-42"
const rules = Rules.of<typeof Counting>()
export class Counting extends State.Atomic<Counting>()("Counting", {
  unsafeText: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done),
    on(CountWords.Error),
  ])
}
export const chart = Statechart.make(Counting, {
  input: Schema.Boolean,
  init: ({ input }) => [new Counting(input ? { unsafeText: sentinel } : {})],
})

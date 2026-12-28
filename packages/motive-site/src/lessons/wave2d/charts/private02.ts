import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
const leaf = Rules.of<typeof OpenCounter>()
class OpenCounter extends State.Atomic<OpenCounter>()("OpenCounter") {
  static rules = leaf(this, ({ invoke, on }) => [
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done),
    on(CountWords.Error),
  ])
}
export const open = Statechart.make(OpenCounter)
const DraftFiles = DraftFile.as("DraftFiles")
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
export const requirements = [open.resourceRequirements, chart.resourceRequirements]

export default chart

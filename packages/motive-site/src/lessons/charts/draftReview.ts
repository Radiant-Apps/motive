import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const DraftUnavailable = Schema.TaggedStruct("DraftUnavailable", {
  key: Schema.NonEmptyString,
})

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({
    text: Schema.String,
    handleId: Schema.NonEmptyString,
  }),
  acquisitionError: DraftUnavailable,
})

export const DraftFiles = DraftFile.as("DraftFiles")

export const CheckDraft = Activity.make("CheckDraft", {
  input: Schema.Struct({ draft: DraftFile.Input }),
  success: Schema.Struct({ characters: Schema.Int }),
})

const rules = Rules.of<typeof DraftReview>()

export class DraftReview extends State.Compound<DraftReview>()("DraftReview") {
  static states = States.make(() => [Checking, Checked, Closed, Unavailable])
  static rules = rules(this, ({ provide }) => [provide(DraftFiles)])
}

export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CheckDraft, () => ({ draft: DraftFile.acquire("draft-42") })),
    on(CheckDraft.Done, Checked, ({ event }) => event.value),
    on(CheckDraft.Error, Unavailable),
    on(Cancel, Closed),
  ])
}

export class Checked extends State.Done<Checked>()(
  "Checked",
  Schema.Struct({
    characters: Schema.Int,
  }),
) {}
export class Closed extends State.Atomic<Closed>()("Closed") {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable") {}

export const DraftReviewChart = Statechart.make(DraftReview, {
  accepts: [Cancel],
})
export const requirements = DraftReviewChart.resourceRequirements

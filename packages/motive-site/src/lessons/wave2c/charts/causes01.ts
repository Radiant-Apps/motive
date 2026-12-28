import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}

export const ReviewChart = Statechart.make(Review)
export function inspect(cause: Cause.Cause<unknown>) {
  return { first: Cause.findErrorOption(cause), fails: Cause.hasFails(cause), dies: Cause.hasDies(cause) }
}

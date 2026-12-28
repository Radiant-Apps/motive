import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview, Halted, Cancelled])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
    on(ReviewOrder.Defect, Halted, ({ event }) => ({ incident: event.incident, defect: event.defect })),
    on(Cancel, Cancelled),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}
export class Halted extends State.Atomic<Halted>()("Halted", {
  // A defect is often an Error, which Schema.Unknown cannot save.
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
  defect: Schema.Defect(),
}) {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
export const ReviewChart = Statechart.make(Review, { accepts: [Cancel] })
export function inspect(cause: Cause.Cause<unknown>) {
  return { first: Cause.findErrorOption(cause), fails: Cause.hasFails(cause), dies: Cause.hasDies(cause) }
}

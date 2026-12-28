import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { reason: Schema.String })
export const FailureObserved = Schema.TaggedStruct("FailureObserved", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
})

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
  error: ReviewUnavailable,
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ reason: event.error.reason })).emit(
      FailureObserved,
      ({ event }) => ({ error: event.error, cause: event.cause }),
    ),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", { reason: Schema.String }) {}

export const ReviewChart = Statechart.make(Review)

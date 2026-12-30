import { Activity, Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export class ReviewUnavailable extends Schema.TaggedError<
  ReviewUnavailable,
  { readonly brand: unique symbol }
>()("ReviewUnavailable", {
  code: Schema.Literals(["TIMEOUT", "UPSTREAM_503"]),
  message: Schema.String,
}) {}

export const CancelReview = Schema.TaggedStruct("CancelReview", {})

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  success: Schema.Struct({ approved: Schema.Boolean }),
  error: ReviewUnavailable,
})

export const ReviewBackoff = Retry.make("ReviewBackoff", { version: "1" })

const rules = Rules.of<typeof OrderReview>()

export class OrderReview extends State.Compound<OrderReview>()("OrderReview", {
  orderId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Checking, Approved, NeedsManualReview, Halted, Cancelled])
}

export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ReviewOrder,
      Query.gen(function* () {
        return { orderId: (yield* OrderReview).orderId }
      }),
    ).retry(ReviewBackoff),
    on(ReviewOrder.Done, Approved, ({ event }) => ({ approved: event.value.approved })),
    on(ReviewOrder.Error, NeedsManualReview, ({ event }) => ({
      error: event.error,
      cause: event.cause,
    })),
    on(ReviewOrder.Defect, Halted, ({ event }) => ({
      incident: event.incident,
      defect: event.defect,
    })),
    on(CancelReview, Cancelled),
  ])
}

export class Approved extends State.Done<Approved>()(
  "Approved",
  Schema.Struct({ approved: Schema.Boolean }),
) {}

export class NeedsManualReview extends State.Atomic<NeedsManualReview>()("NeedsManualReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}

export class Halted extends State.Atomic<Halted>()("Halted", {
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
  defect: Schema.Defect(),
}) {}

export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const OrderReviewChart = Statechart.make(OrderReview, {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  accepts: [CancelReview],
  init: ({ input }) => [new OrderReview(input)],
})

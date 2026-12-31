import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ApprovalObserved = Schema.TaggedStruct("ApprovalObserved", { approvalCode: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted, ({ event }) => ({ approvalCode: event.value.approvalCode })).emit(
      ApprovalObserved,
      ({ event }) => event.value,
    ),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted", { approvalCode: Schema.String }) {}

export const ReviewChart = Statechart.make(Review)

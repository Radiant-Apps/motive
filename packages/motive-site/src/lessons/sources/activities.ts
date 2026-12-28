// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  review01: `import { State, Statechart, States } from "@radiantops/motive"

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted])
}
export class Checking extends State.Atomic<Checking>()("Checking") {}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}

export const ReviewChart = Statechart.make(Review)`,
  review02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted, Cancelled])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted),
    on(Cancel, Cancelled),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const ReviewChart = Statechart.make(Review, { accepts: [Cancel] })`,
}

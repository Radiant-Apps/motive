import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", { orderId: Schema.String })
export const RecordSubmission = Schema.TaggedStruct("RecordSubmission", { orderId: Schema.String })

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Editing, Submitted])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Submitted)
      .raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))
      .raise(RecordSubmission, ({ event }) => ({ orderId: "audit:" + event.orderId })),
  ])
}
export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = rules(this, ({ on }) => [
    on(RecordSubmission).update(Checkout, ({ target, event }) => ({
      recordedIds: [...target.recordedIds, event.orderId],
    })),
  ])
}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Submit })

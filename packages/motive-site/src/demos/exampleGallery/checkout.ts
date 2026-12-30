import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Submit = Schema.TaggedStruct("Submit", { amount: Schema.Int })
const Revise = Schema.TaggedStruct("Revise", { amount: Schema.Int })
const Confirm = Schema.TaggedStruct("Confirm", {})

const rules = Rules.of<typeof Checkout>()

class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Draft, Reviewing, Confirmed, Declined])
}

class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Reviewing, ({ event }) => ({ amount: event.amount })).when(({ event }) => event.amount > 0),
  ])
}

class Reviewing extends State.Atomic<Reviewing>()("Reviewing", { amount: Schema.Int }) {
  static rules = rules(this, ({ on }) => [
    on(Revise, Reviewing, ({ event }) => ({ amount: event.amount }))
      .when(({ event }) => event.amount > 0)
      .reenter(),
    on(Confirm, Confirmed, ({ state }) => ({ amount: state.amount })).when(
      ({ state }) => state.amount <= 500,
    ),
    on(Confirm, Declined),
  ])
}

class Confirmed extends State.Done<Confirmed>()("Confirmed", Schema.Struct({ amount: Schema.Int })) {}
class Declined extends State.Done<Declined>()("Declined") {}

export const CheckoutChart = Statechart.make(Checkout, {
  accepts: [Submit, Revise, Confirm],
})

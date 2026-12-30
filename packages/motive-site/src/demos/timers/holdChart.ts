import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {
  orderId: Schema.NonEmptyString,
})
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const Release = Schema.TaggedStruct("Release", {})

export const HoldExpiry = Timer.relative("HoldExpiry")

const rules = Rules.of<typeof Hold>()

export class Hold extends State.Compound<Hold>()("Hold") {
  static states = States.make(() => [Available, Held, Confirmed, Expired])
}

export class Available extends State.Atomic<Available>()("Available") {
  static rules = rules(this, ({ on }) => [on(Reserve, Held, ({ event }) => ({ orderId: event.orderId }))])
}

export class Held extends State.Atomic<Held>()("Held", {
  orderId: Schema.String,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(HoldExpiry),
    on(Confirm, Confirmed, ({ state }) => ({ orderId: state.orderId })),
    on(Release, Available),
    on(HoldExpiry.Done, Expired, ({ state }) => ({
      lastOrderId: state.orderId,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", {
  orderId: Schema.String,
}) {}

export class Expired extends State.Atomic<Expired>()("Expired", {
  lastOrderId: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [on(Reserve, Held, ({ event }) => ({ orderId: event.orderId }))])
}

export const HoldChart = Statechart.make(Hold, {
  accepts: [Reserve, Confirm, Release],
})

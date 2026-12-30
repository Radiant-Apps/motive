import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {
  orderId: Schema.NonEmptyString,
})
export const Confirm = Schema.TaggedStruct("Confirm", {})

export const HoldExpiry = Timer.relative("HoldExpiry")
export const WindowCutoff = Timer.absolute("WindowCutoff")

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
    arm(WindowCutoff),
    on(Confirm, Confirmed, ({ state }) => ({ orderId: state.orderId })),
    on(HoldExpiry.Done, Expired, ({ state }) => ({
      orderId: state.orderId,
      reason: "hold-timeout" as const,
    })),
    on(WindowCutoff.Done, Expired, ({ state }) => ({
      orderId: state.orderId,
      reason: "window-cutoff" as const,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", {
  orderId: Schema.String,
}) {}

export class Expired extends State.Atomic<Expired>()("Expired", {
  orderId: Schema.String,
  reason: Schema.Literals(["hold-timeout", "window-cutoff"]),
}) {}

export const HoldWithCutoffChart = Statechart.make(Hold, {
  accepts: [Reserve, Confirm],
})

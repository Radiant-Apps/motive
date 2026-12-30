import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const input = Schema.Struct({ blockId: Schema.NonEmptyString })
const ClearSignal = Schema.TaggedStruct("ClearSignal", { trainId: Schema.NonEmptyString })
const StopSignal = Schema.TaggedStruct("StopSignal", {})
const HoldSignal = Schema.TaggedStruct("HoldSignal", {})
const ClearanceExpiry = Timer.relative("ClearanceExpiry")
const rules = Rules.of<typeof Signal>()

// The two regular aspects and their rules are shared. Each root mounts
// just one additional leaf, with its own constructor and outcome type.
class Signal extends State.Compound<Signal>()("Signal", input) {
  static states = States.make(() => [Stop, Proceed, ManualHold])
  static rules = rules(this, ({ on }) => [on(HoldSignal, ManualHold, () => ({ note: "Inspection" }))])
}

export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [
    on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })),
  ])
}

export class Proceed extends State.Atomic<Proceed>()("Proceed", {
  trainId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on, arm }) => [
    arm(ClearanceExpiry),
    on(ClearanceExpiry.Done, Stop),
    on(StopSignal, Stop),
    on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })).reenter(),
  ])
}

class ManualHold extends State.Atomic<ManualHold>()("ManualHold", {
  note: Schema.NonEmptyString,
}) {}

export const aspects = [ClearSignal, StopSignal] as const
export const SignalChart = Statechart.make(Signal, {
  input,
  accepts: [...aspects, HoldSignal],
  init: ({ input }) => [new Signal(input)],
})

// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  signal01: `import { State, Statechart } from "@radiantops/motive"

// The root is also the only leaf.
export class Signal extends State.Atomic<Signal>()("Signal") {}

export const SignalChart = Statechart.make(Signal)`,
  signal02: `import { State, Statechart, States } from "@radiantops/motive"

export class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [Stop, Proceed])
}
export class Stop extends State.Atomic<Stop>()("Stop") {}
export class Proceed extends State.Atomic<Proceed>()("Proceed") {}

export const SignalChart = Statechart.make(Signal)`,
  signal03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ClearSignal = Schema.TaggedStruct("ClearSignal", {})
const rules = Rules.of<typeof Signal>()

export class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [Stop, Proceed])
}
export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [on(ClearSignal, Proceed)])
}
export class Proceed extends State.Atomic<Proceed>()("Proceed") {}

export const SignalChart = Statechart.make(Signal, { accepts: ClearSignal })`,
  signal04: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ClearSignal = Schema.TaggedStruct("ClearSignal", {})
export const StopSignal = Schema.TaggedStruct("StopSignal", {})
const rules = Rules.of<typeof Signal>()

export class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [Stop, Proceed])
}
export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [on(ClearSignal, Proceed)])
}
export class Proceed extends State.Atomic<Proceed>()("Proceed") {
  static rules = rules(this, ({ on }) => [on(StopSignal, Stop)])
}

export const SignalChart = Statechart.make(Signal, { accepts: [ClearSignal, StopSignal] })`,
}

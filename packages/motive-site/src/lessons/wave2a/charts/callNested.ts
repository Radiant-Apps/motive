import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })

import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {} })
const { Connect, HangUp } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })

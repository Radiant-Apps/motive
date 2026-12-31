import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Dial = Schema.TaggedStruct("Dial", {})
const Answer = Schema.TaggedStruct("Answer", {})
const Mute = Schema.TaggedStruct("Mute", {})
const Unmute = Schema.TaggedStruct("Unmute", {})
const HangUp = Schema.TaggedStruct("HangUp", {})
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Ringing, Connected, Ended])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Dial, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = rules(this, ({ on }) => [on(Answer, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ on }) => [on(HangUp, Ended)])
}
class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted)])
}
class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live)])
}
class Ended extends State.Done<Ended>()("Ended") {}

export const CallChart = Statechart.make(Call, {
  accepts: [Dial, Answer, Mute, Unmute, HangUp],
})

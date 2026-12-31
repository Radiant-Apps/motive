import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Probe = Schema.TaggedStruct("Probe", { local: Schema.Boolean, fallback: Schema.Boolean })
export const Refuse = Schema.TaggedStruct("Refuse", {})
const rules = Rules.of<typeof Receiver>()
export class Receiver extends State.Compound<Receiver>()("Receiver") {
  static states = States.make(() => [Listening, Routed])
  static rules = rules(this, ({ on }) => [on(Probe, Routed).when(({ event }) => event.fallback)])
}
export class Listening extends State.Atomic<Listening>()("Listening") {
  static rules = rules(this, ({ on }) => [on(Probe).when(({ event }) => event.local)])
}
export class Routed extends State.Atomic<Routed>()("Routed") {
  static rules = rules(this, ({ on }) => [on(Refuse, Listening)])
}
export const ReceiverChart = Statechart.make(Receiver, { accepts: [Probe, Refuse] })

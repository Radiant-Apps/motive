import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { CallEvent, Live, Muted, Reconnecting } from "../../lessons/wave2a/charts/call-inside.js"

// Both placements use the same leaf rules, including RestoreNetwork on Reconnecting.
const { Connect, HangUp } = CallEvent.cases
const Keepalive = Timer.relative("Keepalive")
const rules = Rules.of<typeof Call>()
export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected, Reconnecting])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected", {
  bitrate: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(48))),
}) {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ arm, on }) => [
    arm(Keepalive),
    on(Keepalive.Done).restart(Keepalive),
    on(HangUp, Idle),
  ])
}
export const CallChart = Statechart.make(Call, { accepts: CallEvent })

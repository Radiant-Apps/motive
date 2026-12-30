import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({
  Connect: {},
  HangUp: {},
  Mute: {},
  Unmute: {},
  DropNetwork: {},
  RestoreNetwork: {},
})
const { Connect, HangUp, Mute, Unmute, DropNetwork, RestoreNetwork } = CallEvent.cases
export const Keepalive = Timer.relative("Keepalive")
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}

export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}

export class Connected extends State.Compound<Connected>()("Connected", {
  bitrate: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(48))),
}) {
  static states = States.make(() => [Live, Muted, Reconnecting])
  static rules = rules(this, ({ arm, on }) => [
    arm(Keepalive),
    on(Keepalive.Done).restart(Keepalive),
    on(HangUp, Idle),
  ])
}

export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted), on(DropNetwork, Reconnecting)])
}

export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live), on(DropNetwork, Reconnecting)])
}

export class Reconnecting extends State.Atomic<Reconnecting>()("Reconnecting") {
  static rules = rules(this, ({ on }) => [on(RestoreNetwork, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })

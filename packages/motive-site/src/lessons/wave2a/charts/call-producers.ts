import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Connect = Schema.TaggedStruct("Connect", { bitrate: Schema.Int, reason: Schema.String })
const rules = Rules.of<typeof Call>()

class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Connect, Muted, [
      [Connected, ({ event }) => ({ bitrate: event.bitrate })],
      [Muted, ({ event }) => ({ reason: event.reason })],
    ]).when(({ event }) => event.reason.length > 0),
    on(Connect, Connected, ({ event }) => ({ bitrate: event.bitrate })),
  ])
}
class Connected extends State.Compound<Connected>()("Connected", { bitrate: Schema.Int }) {
  static states = States.make(() => [Live, Muted])
}
class Live extends State.Atomic<Live>()("Live") {}
class Muted extends State.Atomic<Muted>()("Muted", { reason: Schema.String }) {}

export const CallChart = Statechart.make(Call, { accepts: [Connect] })

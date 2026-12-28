import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const Expire = Schema.TaggedStruct("Expire", {})

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(Expire, Expired)])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, Expire] })

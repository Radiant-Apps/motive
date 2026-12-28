import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const Complete = Schema.TaggedStruct("Complete", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired, Completed])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline),
    on(IdleDeadline.Done, Expired),
    on(Complete, Completed),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}
export class Completed extends State.Atomic<Completed>()("Completed") {}

export const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, Complete] })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1600 } })

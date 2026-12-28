import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})
export const CancelDeadline = Schema.TaggedStruct("CancelDeadline", {})

export const Deadline = Timer.relative("Deadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Deadline),
    on(Deadline.Done, Expired),
    on(RestartDeadline).restart(Deadline),
    on(CancelDeadline).cancel(Deadline),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, {
  accepts: [BeginWaiting, RestartDeadline, CancelDeadline],
})

export const start = Simulator.make(SessionChart, { timers: { Deadline: 1600 } })

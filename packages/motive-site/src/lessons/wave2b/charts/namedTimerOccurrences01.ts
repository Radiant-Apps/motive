import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const Deadline = Timer.relative("Deadline", { input: Schema.Struct({ milliseconds: Milliseconds }) })

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Deadline, () => ({ milliseconds: 1400 })),
    on(Deadline.Done, Expired),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, {
  timers: {
    Deadline: ({ input }) => input.milliseconds,
  },
})

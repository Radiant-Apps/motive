import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", { milliseconds: Milliseconds })
export const ChangeDelay = Schema.TaggedStruct("ChangeDelay", { milliseconds: Milliseconds })
export const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})

export const IdleDeadline = Timer.relative("IdleDeadline", {
  input: Schema.Struct({ milliseconds: Milliseconds }),
})

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
  ])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting", { milliseconds: Milliseconds }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline, ({ state }) => ({ milliseconds: state.milliseconds })),
    on(IdleDeadline.Done, Expired),
    on(ChangeDelay).update(Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
    on(RestartDeadline).restart(IdleDeadline),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, {
  accepts: [BeginWaiting, ChangeDelay, RestartDeadline],
})

export const start = Simulator.make(SessionChart, {
  timers: {
    IdleDeadline: ({ input }) => input.milliseconds,
  },
})

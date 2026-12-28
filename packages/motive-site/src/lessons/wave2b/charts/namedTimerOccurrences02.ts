import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {
  reminderMs: Milliseconds,
  expirationMs: Milliseconds,
})

export const Deadline = Timer.relative("Deadline", { input: Schema.Struct({ milliseconds: Milliseconds }) })
export const Reminder = Deadline.as("Reminder")
export const Expiration = Deadline.as("Expiration")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({
      reminderMs: event.reminderMs,
      expirationMs: event.expirationMs,
      reminded: false,
    })),
  ])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting", {
  reminderMs: Milliseconds,
  expirationMs: Milliseconds,
  reminded: Schema.Boolean,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder, ({ state }) => ({ milliseconds: state.reminderMs })),
    arm(Expiration, ({ state }) => ({ milliseconds: state.expirationMs })),
    on(Reminder.Done).update(Waiting, () => ({ reminded: true })),
    on(Expiration.Done, Expired),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, {
  timers: {
    Deadline: ({ input }) => input.milliseconds,
  },
})

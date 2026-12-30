// Generated from demos/placements by repeated-placements.test.ts --update.
export const switchboardSource = `import {
  Component,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Ping = Schema.TaggedStruct("Ping", {})
export const Global = Namespace.make("Global", [Ping])
export const Reminder = Timer.relative("Reminder")
const ReviewLane = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Ping])
  const rules = Rules.of<typeof ReviewLane>()
  class ReviewLane extends State.Compound<ReviewLane>()("ReviewLane", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Waiting, Escalated])
    static rules = rules(this, ({ on }) => [
      on(local.Ping, Waiting).update(ReviewLane, ({ state }) => ({ count: state.count + 1 })),
      on(Global.Ping).update(ReviewLane, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Reminder), on(Reminder.Done, Escalated)])
  }
  class Escalated extends State.Atomic<Escalated>()("Escalated") {}
  return ReviewLane
})
class Dashboard extends State.Parallel<Dashboard>()("Dashboard") {
  static states = States.make(() => [Left, Right])
}
export class Left extends ReviewLane.as<Left>()("Left") {}
export class Right extends ReviewLane.as<Right>()("Right") {}
export const chart = Statechart.make(Dashboard, {
  accepts: [Left.events.Ping, Right.events.Ping, Global.Ping],
})
export const simulation = Simulator.make(chart, { timers: { Reminder: 5000 } })
export const Live = chart.toLayer({ timers: { Reminder: () => "5 seconds" } })`
export const resetSource = `import {
  Component,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const Reset = Schema.TaggedStruct("Reset", {})
export const ResetFromRoot = Schema.TaggedStruct("ResetFromRoot", {})
export const Reopen = Schema.TaggedStruct("Reopen", {})
export const Approve = Schema.TaggedStruct("Approve", {})
const Reminder = Timer.relative("Reminder")

const Review = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Reset, ResetFromRoot, Reopen, Approve])
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
    static rules = rules(this, ({ on }) => [on(local.ResetFromRoot, Review)])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [
      arm(Reminder),
      on(Reminder.Done),
      on(local.Reset, Waiting).reenter(),
      on(local.Reopen, Review),
      on(local.Approve, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved") {}
  return Review
})

const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Reviewing])
  static rules = rules(this, ({ on }) => [on(State.done(Reviewing))])
}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Left, Right])
}
export class Left extends Review.as<Left>()("Left") {}
export class Right extends Review.as<Right>()("Right") {}
export const desk = Statechart.make(Desk, {
  accepts: [Left.events.Reset, Left.events.Reopen, Left.events.ResetFromRoot, Right.events.Approve],
})

export const approved = Effect.gen(function* () {
  const sim = yield* Simulator.make(desk, { timers: { Reminder: 5000 } })
  return Result.getOrThrow(sim.send(Namespace.prepare(Right.events.Approve, Approve.make({}))))
})`

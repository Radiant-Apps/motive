import {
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
export const Live = chart.toLayer({ timers: { Reminder: () => "5 seconds" } })

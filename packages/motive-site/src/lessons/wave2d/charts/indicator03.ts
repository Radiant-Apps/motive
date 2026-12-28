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
export const Pulse = Timer.relative("Pulse")
const Indicator = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Ping])
  const rules = Rules.of<typeof Indicator>()
  class Indicator extends State.Compound<Indicator>()("Indicator", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Waiting, Lit])
    static rules = rules(this, ({ on }) => [
      on(local.Ping, Waiting).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
      on(Global.Ping).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Pulse), on(Pulse.Done, Lit)])
  }
  class Lit extends State.Atomic<Lit>()("Lit") {}
  return Indicator
})
class Dashboard extends State.Parallel<Dashboard>()("Dashboard") {
  static states = States.make(() => [Left, Right])
}
export class Left extends Indicator.as<Left>()("Left") {}
export class Right extends Indicator.as<Right>()("Right") {}
export const chart = Statechart.make(Dashboard, {
  accepts: [Left.events.Ping, Right.events.Ping, Global.Ping],
})
export const simulation = Simulator.make(chart, { timers: { Pulse: 5000 } })
export const fireLeft = (sim: Simulator.Simulator<typeof chart>) => sim.fireTimer(Left.Waiting.timers.Pulse)
export const fireRight = (sim: Simulator.Simulator<typeof chart>) =>
  sim.fireTimer(Right.Waiting.timers.Pulse)

import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Drain, Finish } from "../../lessons/wave2f/charts/drain.js"

const rules = Rules.of<typeof Pipeline>()
class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Ready, FirstHop, SecondHop, Settled])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, FirstHop).raise(Finish)])
}
class FirstHop extends State.Atomic<FirstHop>()("FirstHop") {}
class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ on }) => [on(Finish, Settled)])
}
class Settled extends State.Atomic<Settled>()("Settled") {}
export const skipped = Statechart.make(Pipeline, { accepts: [Drain] })

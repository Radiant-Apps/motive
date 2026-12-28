import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Pulse } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root") {
  static states = States.make(() => [Clock, Watch])
}
class Clock extends State.Atomic<Clock>()("Clock") {
  static rules = rules(this, ({ arm }) => [arm(Pulse)])
}
class Watch extends State.Atomic<Watch>()("Watch") {
  static rules = rules(this, ({ on }) => [on(Pulse.Done)])
}
Statechart.make(Root)

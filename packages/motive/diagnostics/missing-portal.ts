import { State, Statechart, States } from "@radiantops/motive"
class Shell extends State.Compound<Shell>()("Shell") {
  static states = States.make(() => [Body], { initial: () => Body })
}
class Body extends State.Atomic<Body>()("Body") {}
Statechart.make(Shell)

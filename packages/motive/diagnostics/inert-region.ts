import { State, States, Statechart } from "@radiantops/motive"
class Root extends State.Parallel<Root>()("Root") {
  static states = States.make(() => [Live, Settled])
}
class Live extends State.Atomic<Live>()("Live") {}
class Settled extends State.Done<Settled>()("Settled") {}
Statechart.make(Root)

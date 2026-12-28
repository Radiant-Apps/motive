import { Rules, State, Statechart, States } from "@radiantops/motive"
const rules = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root") {
  static states = States.make(() => [Review])
}
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Approved])
}
class Approved extends State.Done<Approved>()("Approved") {}
Statechart.make(Root)

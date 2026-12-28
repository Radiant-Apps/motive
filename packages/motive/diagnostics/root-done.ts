import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
const Reset = Schema.TaggedStruct("Reset", {})
const rules = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root") {
  static states = States.make(() => [Approved])
  static rules = rules(this, ({ on }) => [on(State.done(this))])
}
class Approved extends State.Done<Approved>()("Approved") {}
Statechart.make(Root)

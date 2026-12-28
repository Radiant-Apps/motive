import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Pulse } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Root>()
class Root extends State.Atomic<Root>()("Root") {
  static rules = rules(this, ({ arm, on }) => [arm(Pulse), on(Pulse.Done).when(() => true)])
}
Statechart.make(Root)

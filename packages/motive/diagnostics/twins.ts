import { State, Statechart, States } from "@radiantops/motive"
class Root extends State.Parallel<Root>()("Root") {
  static states = States.make(() => [Legal, Editorial])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Law])
}
class Law extends State.Atomic<Law>()("Waiting") {}
class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [Copy])
}
class Copy extends State.Atomic<Copy>()("Waiting") {}
Statechart.make(Root)

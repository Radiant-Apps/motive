import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Events = Schema.TaggedUnion({ Forward: {}, Pause: {}, Shallow: {}, Deep: {} })
const { Forward, Pause, Shallow, Deep } = Events.cases
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Pair, Hidden])
}
export class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [A, B, ShallowPair, DeepPair])
  static rules = rules(this, ({ on }) => [on(Pause, Hidden)])
}
export class A extends State.Compound<A>()("A") {
  static states = States.make(() => [A0, A1])
}
export class A0 extends State.Atomic<A0>()("A0") {
  static rules = rules(this, ({ on }) => [on(Forward, A1)])
}
export class A1 extends State.Atomic<A1>()("A1") {}
export class B extends State.Compound<B>()("B") {
  static states = States.make(() => [B0, B1])
}
export class B0 extends State.Atomic<B0>()("B0") {
  static rules = rules(this, ({ on }) => [on(Forward, B1)])
}
export class B1 extends State.Atomic<B1>()("B1") {}
export class ShallowPair extends State.ShallowHistory()("ShallowPair") {
  static default = HistoryDefault.make(this, () => A0)
}
export class DeepPair extends State.DeepHistory()("DeepPair") {
  static default = HistoryDefault.make(this, () => B0)
}
export class Hidden extends State.Atomic<Hidden>()("Hidden") {
  static rules = rules(this, ({ on }) => [on(Shallow, ShallowPair), on(Deep, DeepPair)])
}
export const DeskChart = Statechart.make(Desk, { accepts: Events })

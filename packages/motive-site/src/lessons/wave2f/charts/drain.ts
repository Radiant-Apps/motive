import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Drain = Schema.TaggedStruct("Drain", {})
export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Pipeline>()
export class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Ready, FirstHop, SecondHop, Settled])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, FirstHop).raise(Finish)])
}
export class FirstHop extends State.Atomic<FirstHop>()("FirstHop") {
  static rules = rules(this, ({ always }) => [always(SecondHop)])
}
export class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ on }) => [on(Finish, Settled)])
}
export class Settled extends State.Atomic<Settled>()("Settled") {}
export const PipelineChart = Statechart.make(Pipeline, { accepts: [Drain] })

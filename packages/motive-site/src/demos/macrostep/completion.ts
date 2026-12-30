import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Drain } from "../../lessons/wave2f/charts/drain.js"

export const Audit = Schema.TaggedStruct("Audit", {})

// A later region raises Audit on entry. Its eventless edge leaves the completed
// region mounted, so both the completion and the raise are still deliverable.
const rules = Rules.of<typeof Pipeline>()
class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Ready, Checking, SecondHop, Settled])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, Checking)])
}
class Checking extends State.Parallel<Checking>()("Checking") {
  static states = States.make(() => [FirstHop, Review])
  static rules = rules(this, ({ on }) => [on(State.done(FirstHop), SecondHop)])
}
class FirstHop extends State.Compound<FirstHop>()("FirstHop") {
  static states = States.make(() => [Validated])
}
class Validated extends State.Done<Validated>()("Validated") {}
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Pending, Checked])
  static rules = rules(this, ({ entry }) => [entry().raise(Audit)])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ always }) => [always(Checked)])
}
class Checked extends State.Atomic<Checked>()("Checked") {}
class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ on }) => [on(Audit, Settled)])
}
class Settled extends State.Atomic<Settled>()("Settled") {}
export const completion = Statechart.make(Pipeline, { accepts: [Drain] })

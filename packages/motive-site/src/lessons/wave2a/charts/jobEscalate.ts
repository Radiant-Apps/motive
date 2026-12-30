import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt])
  // Every accepted command needs a listener. An ended job never runs this one.
  static rules = rules(this, ({ on }) => [on(Retry)])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [on(State.error(this)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })

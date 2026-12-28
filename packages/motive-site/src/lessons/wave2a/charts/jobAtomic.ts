import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed)])
}
export class Failed extends State.Atomic<Failed>()("Failed") {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })

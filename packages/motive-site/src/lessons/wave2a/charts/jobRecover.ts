import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [on(Retry, Attempt)])
}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })

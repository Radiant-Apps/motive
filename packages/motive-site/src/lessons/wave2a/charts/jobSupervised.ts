import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Verify = Activity.make("Verify", { success: Schema.Never })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention, Halted])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Verify),
    on(FailJob, Failed, ({ event }) => event.reason),
    on(Verify.Defect, Halted),
  ])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })

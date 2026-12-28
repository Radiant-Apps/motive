import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Finish = Schema.TaggedStruct("Finish", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Crash = Schema.TaggedStruct("Crash", {})
export const Watch = Activity.make("Watch", { success: Schema.Void })
const rules = Rules.of<typeof Job>()
export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Active, Published, Rejected])
}
export class Active extends State.Compound<Active>()("Active") {
  static states = States.make(() => [Working, Broken])
  static rules = rules(this, ({ on }) => [on(State.error(Active)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watch),
    on(Watch.Done),
    on(Finish, Published),
    on(Fail, Rejected, () => "invalid"),
    on(Crash, Broken, () => "lost connection"),
  ])
}
export class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
export class Published extends State.Done<Published>()("Published") {}
export class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export const JobChart = Statechart.make(Job, { accepts: [Finish, Fail, Crash] })

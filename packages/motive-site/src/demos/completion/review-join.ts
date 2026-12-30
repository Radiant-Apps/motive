import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Reject = Schema.TaggedStruct("Reject", {})

const rules = Rules.of<typeof Review>()
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checks, Report])
}
class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Legal, Editorial])
  static rules = rules(this, ({ on }) => [
    on(State.done(Checks), Report, ({ event }) => ({ results: event.value })),
  ])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Reading, Approved])
}
class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
class Approved extends State.Done<Approved>()("Approved") {}
class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [Editing, Rejected])
}
class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [on(Reject, Rejected, () => "typo")])
}
class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export class Report extends State.Atomic<Report>()("Report", {
  results: Schema.Struct({
    Legal: Schema.Exit(Schema.Void, Schema.Never, Schema.Defect()),
    Editorial: Schema.Exit(Schema.Never, Schema.String, Schema.Defect()),
  }),
}) {}
export const ReviewChart = Statechart.make(Review, { accepts: [Approve, Reject] })

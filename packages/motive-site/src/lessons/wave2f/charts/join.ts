import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Approve = Schema.TaggedStruct("Approve", {})
export const Reject = Schema.TaggedStruct("Reject", {})
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checks, Report])
}
export class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Legal, Editorial])
  static rules = rules(this, ({ on }) => [
    on(State.done(Checks), Report, ({ event }) => ({
      legal: event.value.Legal._tag,
      editorial: event.value.Editorial._tag,
    })),
  ])
}
export class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Reading, Approved])
}
export class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
export class Approved extends State.Done<Approved>()("Approved") {}
export class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [Editing, Rejected])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [on(Reject, Rejected, () => "typo")])
}
export class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export class Report extends State.Atomic<Report>()("Report", {
  legal: Schema.String,
  editorial: Schema.String,
}) {}
export const ReviewChart = Statechart.make(Review, { accepts: [Approve, Reject] })

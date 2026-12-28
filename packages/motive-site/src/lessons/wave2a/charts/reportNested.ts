import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Publishing, Archived])
}
export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Archived, ({ event }) => ({ summary: event.value })),
  ])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}
export class Archived extends State.Atomic<Archived>()("Archived", { summary: Schema.String }) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })

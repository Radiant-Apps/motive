import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Drafting, Completed])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed)])
}
export class Completed extends State.Atomic<Completed>()("Completed") {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })

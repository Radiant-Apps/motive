import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Unassigned, Assigned])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {}

export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })

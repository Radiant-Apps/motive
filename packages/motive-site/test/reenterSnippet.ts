// Give the three Assigned excerpts their shared rule table and topology.
export function reassignmentSource(code: string) {
  const assigned = code.includes("class Assigned")
    ? code
    : `class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done),
    ${code},
  ])
}`
  return `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Reminder = Timer.relative("Reminder")
const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Working])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
${assigned}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })`
}

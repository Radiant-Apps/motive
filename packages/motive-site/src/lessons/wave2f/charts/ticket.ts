import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned, Paused])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Open)])
}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign, Pause, Resume] })

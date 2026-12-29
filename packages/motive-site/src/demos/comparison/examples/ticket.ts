import {
  HistoryDefault,
  Query,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", {
  summary: Schema.NonEmptyString,
})
const SlaReminder = Timer.relative("SlaReminder")
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Paused, Resolved])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(SlaReminder),
    on(SlaReminder.Done),
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ event }) => event.summary),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
export class Paused extends State.Atomic<Paused>()("Paused", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
class Resolved extends State.Done<Resolved>()("Resolved", Schema.NonEmptyString) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign, Pause, Resume, Resolve],
  init: ({ input }) => [new Ticket(input)],
})
export const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const pausedOwner = TicketChart.at(Paused).select(Query.option(Assigned))

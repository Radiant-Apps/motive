import { Guard, HistoryDefault, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })

export const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", { ticketId: Schema.NonEmptyString }) {
  static states = States.make(() => [Working, Paused, Resolved])
}
export class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [on(Pause, Paused, ({ event }) => ({ reason: event.reason }))])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
  ])
}
export class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
export class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
export class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({ assignee: Schema.NonEmptyString, summary: Schema.NonEmptyString }),
) {}
export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign, Pause, Resume, Resolve],
  init: ({ input }) => [new Ticket(input)],
})
export const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)

export const owner = Query.gen(function* () {
  return (yield* Assigned).assignee
})
export const ticketId = Query.gen(function* () {
  return (yield* Ticket).ticketId
})
export const isSam = owner.pipe(Query.map((who) => who === "Sam"))
export const myAssignment = Guard.and(Guard.active(Assigned), isSam)
export const guardedBanner = TicketChart.when(myAssignment).select(Query.all({ id: ticketId, who: owner }))
export const paired = TicketChart.at(Assigned).select(Query.zip(ticketId, owner))
export const message = TicketChart.at(Assigned).select(
  ticketId.pipe(Query.flatMap((id) => owner.pipe(Query.map((who) => id + " assigned to " + who)))),
)
export const summary = TicketChart.at(Assigned).select(
  Query.zipWith(ticketId, owner, (id, who) => id + " assigned to " + who),
)
export const activeWork = TicketChart.when(
  Guard.or(Guard.active(Assigned), Guard.active(Unassigned)),
).select(Query.substate(Working))
export const guardedRule = rules(Working, ({ on }) => [
  on(Assign)
    .when(myAssignment)
    .update(
      Ticket,
      Query.map(owner, (who) => ({ ticketId: who })),
    ),
])

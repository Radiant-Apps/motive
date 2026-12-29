import { HistoryDefault, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Schema } from "effect"
import { Route } from "effect/ui"

export const Routes = Route.union({
  Inbox: Route.make("/tickets"),
  Detail: Route.make("/tickets/:id", {
    params: { id: Schema.NonEmptyString },
  }),
  Notes: Route.make("/tickets/:id/notes", {
    params: { id: Schema.NonEmptyString },
    search: { filter: Schema.optionalKey(Schema.String) },
  }),
})
export type AppRoute = typeof Routes.Type

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})

const ticketRules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Paused])
}
export class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = ticketRules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
export class Paused extends State.Atomic<Paused>()("Paused", {
  reason: Schema.NonEmptyString,
}) {
  static rules = ticketRules(this, ({ on }) => [on(Resume, LastWorking)])
}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket(input)],
  accepts: [Assign, Pause, Resume],
})

const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)
const phase = TicketChart.select(Query.map(Query.substate(Ticket), (child) => child._tag))

export const TicketSurface = View.make(TicketChart)
  .withView("banner", banner, {
    schema: Schema.Struct({ id: Schema.NonEmptyString, who: Schema.NonEmptyString }),
    error: Schema.Never,
  })
  .withView("phase", phase, {
    schema: Schema.Literals(["Working", "Paused"]),
    error: Schema.Never,
  })
  .withSend([Assign, Pause, Resume])

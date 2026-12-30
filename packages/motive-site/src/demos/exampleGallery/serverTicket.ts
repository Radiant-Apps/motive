import { HistoryDefault, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
const Resume = Schema.TaggedStruct("Resume", {})
const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })

const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Compound<Ticket>()("Ticket", { ticketId: Schema.NonEmptyString }) {
  static states = States.make(() => [Working, Paused, Resolved])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [on(Pause, Paused, ({ event }) => ({ reason: event.reason }))])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({ assignee: Schema.NonEmptyString, summary: Schema.NonEmptyString }),
) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket(input)],
  accepts: [Assign, Pause, Resume, Resolve],
})

const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)
const status = TicketChart.select(Query.map(Query.substate(Ticket), (phase) => phase._tag))

export const TicketSurface = View.make(TicketChart)
  .withView("banner", banner, {
    schema: Schema.Struct({ id: Schema.NonEmptyString, who: Schema.NonEmptyString }),
    error: Schema.Never,
  })
  .withView("status", status, {
    schema: Schema.Literals(["Working", "Paused", "Resolved"]),
    error: Schema.Never,
  })
  .withSend([Assign, Pause, Resume, Resolve])

export const ticketId = "42"

export { banner, status }

import { HistoryDefault, Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })

const rules = Rules.of<typeof Ticket>()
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
    on(Resolve, Resolved, ({ state, event }) => ({
      assignee: state.assignee,
      summary: event.summary,
    })),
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

export const strict = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    const id = (yield* Ticket).ticketId
    const who = (yield* Assigned).assignee
    return { id, who }
  }),
)
export const optional = TicketChart.at(Working).select(
  Query.gen(function* () {
    const id = (yield* Ticket).ticketId
    const a = yield* Query.option(Assigned)
    const who = Option.map(a, (s) => s.assignee)
    return { id, who }
  }),
)
export const simulation = Simulator.make(TicketChart, { input: { ticketId: "42" } })

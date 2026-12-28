import * as Motive from "@radiantops/motive-alchemy/platform"
import { Activity, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Context, type Effect, Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const ArchiveAssignment = Activity.make("ArchiveAssignment", {
  input: Schema.String,
  success: Schema.Void,
  error: Schema.Literal("ArchiveUnavailable"),
})

export class Archive extends Context.Service<
  Archive,
  (key: string, body: string) => Effect.Effect<void, "ArchiveUnavailable">
>()("desk/Archive") {}

const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Unassigned, Assigned, ArchiveFailed])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ArchiveAssignment, ({ state }) => state.assignee),
    on(ArchiveAssignment.Done),
    on(ArchiveAssignment.Error, ArchiveFailed),
  ])
}
class ArchiveFailed extends State.Atomic<ArchiveFailed>()("ArchiveFailed") {}

export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })
const assignee = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const TicketSurface = View.make(TicketChart)
  .withView("assignee", assignee, { schema: Schema.String, error: Schema.Never })
  .withSend(Assign)

export class Desk extends Motive.App<Desk>()("Desk", [TicketSurface]) {}

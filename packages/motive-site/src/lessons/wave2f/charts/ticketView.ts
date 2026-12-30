import { Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Effect, PrimaryKey, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const LogNote = Schema.TaggedStruct("LogNote", { note: Schema.String })
const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.String })
const FlagEscalated = Schema.TaggedStruct("FlagEscalated", {})
class ApproveCredit
  extends Schema.TaggedClass<ApproveCredit, { readonly brand: unique symbol }>()("ApproveCredit", {
    creditId: Schema.NonEmptyString,
    amount: Schema.Int,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.creditId
  }
}

const AccessRevoked = Schema.TaggedStruct("AccessRevoked", {})

const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", { internalNote: Schema.String }) {
  static states = States.make(() => [Working, Paused, Resolved])
  static rules = rules(this, ({ on }) => [
    on(LogNote).update(Ticket, ({ event }) => ({ internalNote: event.note })),
    on(ApproveCredit)
      .when(({ event }) => event.amount > 200)
      .raise(FlagEscalated),
    on(ApproveCredit),
  ])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ on }) => [
    on(FlagEscalated, Paused, () => ({ reason: "Credit needs review" })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.String }) {}
class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({ assignee: Schema.String, summary: Schema.String }),
) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Void,
  init: () => [new Ticket({ internalNote: "VIP tier, credit cap $200" })],
  accepts: [Assign, LogNote, ApproveCredit, Resolve],
})

export const assignee = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)

export function ticketView(canRead: (position: View.Access["position"]) => boolean) {
  return View.make(TicketChart)
    .withView("assignee", assignee, {
      schema: Schema.String, // A type mismatch triggers ViewCodecMustMatchSelection.
      error: AccessRevoked,
      authorize: ({ position }) => (canRead(position) ? Effect.void : Effect.fail(AccessRevoked.make({}))),
    })
    .withSend([Assign, LogNote, ApproveCredit, Resolve]) // FlagEscalated would fail ViewSendMustBePublic.
}

import { HistoryDefault, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })
const LogAudit = Schema.TaggedStruct("LogAudit", {})

export const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
  auditCount: Schema.Int,
}) {
  static states = States.make(() => [Working, Paused, Resolved])
  static rules = rules(this, ({ on }) => [
    on(LogAudit).update(Ticket, ({ target }) => ({ auditCount: target.auditCount + 1 })),
  ])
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
  accepts: [Assign, Pause, Resume, Resolve, LogAudit],
  init: ({ input }) => [new Ticket({ ...input, auditCount: 0 })],
})
export const selectOwner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)

export const selectPhase = TicketChart.select(
  Query.gen(function* () {
    const sub = yield* Query.substate(Ticket)
    return { phase: sub._tag, audits: (yield* Ticket).auditCount }
  }),
)
export const selectStatus = TicketChart.select(Query.map(Query.substate(Ticket), (sub) => sub._tag))
const AccessDenied = Schema.TaggedStruct("AccessDenied", {})
export function makeSurface(allowed: () => boolean) {
  const authorize = () => (allowed() ? Effect.void : Effect.fail(AccessDenied.make({})))
  return View.make(TicketChart)
    .withView("owner", selectOwner, {
      schema: Schema.Struct({ id: Schema.NonEmptyString, who: Schema.NonEmptyString }),
      error: AccessDenied,
      authorize,
    })
    .withView("status", selectStatus, {
      schema: Schema.Literals(["Working", "Paused", "Resolved"]),
      error: AccessDenied,
      authorize,
    })
    .withSend([Assign, Pause, Resume, LogAudit])
}

const AppendTag = Schema.TaggedStruct("AppendTag", { tag: Schema.NonEmptyString })
const ClearNote = Schema.TaggedStruct("ClearNote", {})
const edit = Rules.of<typeof Scratchpad>()
class Scratchpad extends State.Atomic<Scratchpad>()("Scratchpad", {
  note: Schema.String,
  draftEdits: Schema.Int,
}) {
  static rules = edit(this, ({ on }) => [
    on(AppendTag).update(Scratchpad, ({ target, event }) => ({
      note: [target.note, event.tag].filter(Boolean).join(", "),
      draftEdits: target.draftEdits + 1,
    })),
    on(ClearNote).update(Scratchpad, ({ target }) => ({ note: "", draftEdits: target.draftEdits + 1 })),
  ])
}
export function makeNoteChart(onBirth?: () => void) {
  return Statechart.make(Scratchpad, {
    input: Schema.Void,
    accepts: [AppendTag, ClearNote],
    init: () => {
      onBirth?.()
      return [new Scratchpad({ note: "", draftEdits: 0 })]
    },
  })
}
export const TriageNoteChart = makeNoteChart()

export const input = { ticketId: "T-42" }
export const openTicket = Effect.gen(function* () {
  yield* TicketChart.register()
  const client = (yield* TicketChart.client)(Statechart.id("ticket-42"))
  yield* client.start(input)
  return client
})

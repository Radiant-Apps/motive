import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Claim = Schema.TaggedStruct("Claim", { assignee: Schema.String })
export const Escalate = Schema.TaggedStruct("Escalate", { assignee: Schema.String })
export const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
export const Reassign = Schema.TaggedStruct("Reassign", { assignee: Schema.String })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Reset = Schema.TaggedStruct("Reset", {})

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const rules = Rules.of<typeof Ticket>()

export class Ticket extends State.Compound<Ticket>()("Ticket", {
  workingEntries: zero,
  assignedEntries: zero,
  notes: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Working, Paused])
}

export class Working extends State.Compound<Working>()("Working", {
  round: zero,
}) {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ entry, on }) => [
    entry()
      .update(Working, ({ target }) => ({ round: target.round + 1 }))
      .update(Ticket, ({ target }) => ({ workingEntries: target.workingEntries + 1 })),
    on(Pause, Paused),
    on(Reset, Working),
  ])
}

export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Claim, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}

export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  startedInRound: zero,
}) {
  static rules = rules(this, ({ entry, on }) => [
    entry()
      .update(
        Assigned,
        Query.gen(function* () {
          return { startedInRound: (yield* Working).round }
        }),
      )
      .update(Ticket, ({ target }) => ({ assignedEntries: target.assignedEntries + 1 })),
    on(AddNote).update(Ticket, ({ event, target }) => ({
      notes: [...target.notes, event.text],
    })),
    on(Reassign, Assigned, ({ event }) => ({ assignee: event.assignee })).reenter(),
  ])
}

export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [
    on(Resume, Working),
    on(Escalate, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}

export const TicketChart = Statechart.make(Ticket, {
  accepts: [Claim, Escalate, AddNote, Reassign, Pause, Resume, Reset],
})

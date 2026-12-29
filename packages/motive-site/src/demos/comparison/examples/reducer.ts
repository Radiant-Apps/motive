import { Match, Schema } from "effect"

const Working = Schema.TaggedUnion({
  Unassigned: {},
  Assigned: { assignee: Schema.NonEmptyString },
})
const Paused = Schema.TaggedStruct("Paused", {
  reason: Schema.NonEmptyString,
  saved: Working,
})
type Ticket = typeof Working.Type | typeof Paused.Type

const Command = Schema.TaggedUnion({
  Assign: { assignee: Schema.NonEmptyString },
  Pause: { reason: Schema.NonEmptyString },
  Resume: {},
})

export function step(ticket: Ticket, command: typeof Command.Type): Ticket {
  return Match.value(command).pipe(
    Match.tag("Assign", ({ assignee }) =>
      ticket._tag === "Unassigned"
        ? Working.cases.Assigned.make({ assignee })
        : ticket,
    ),
    Match.tag("Pause", ({ reason }) =>
      ticket._tag === "Paused" ? ticket : Paused.make({ reason, saved: ticket }),
    ),
    Match.tag("Resume", () => (ticket._tag === "Paused" ? ticket.saved : ticket)),
    Match.exhaustive,
  )
}

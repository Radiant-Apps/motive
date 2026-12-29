import { Match, Schema } from "effect"

const Ticket = Schema.TaggedUnion({
  Unassigned: {},
  Assigned: { assignee: Schema.NonEmptyString },
})
const Command = Schema.TaggedUnion({ Assign: { assignee: Schema.NonEmptyString } })

export function step(ticket: typeof Ticket.Type, command: typeof Command.Type) {
  return Match.value(command).pipe(
    Match.tag("Assign", ({ assignee }) =>
      ticket._tag === "Unassigned"
        ? Ticket.cases.Assigned.make({ assignee })
        : ticket,
    ),
    Match.exhaustive,
  )
}

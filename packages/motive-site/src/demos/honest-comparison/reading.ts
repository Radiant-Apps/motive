import { Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { input, read as readTicket, Reading as TicketReading } from "../concepts/reading.js"
import { Assign, Assigned, TicketChart } from "../concepts/ticket.js"

/** The Ticket that Core Concepts runs, with the name its deep history would put back. */
export const Reading = Schema.Struct({
  ...TicketReading.fields,
  bookmark: Schema.NullOr(Schema.String),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof TicketChart>): Reading {
  const saved = Object.values(snapshot.history).flatMap((record) => Object.values(record))
  return {
    ...readTicket(snapshot),
    bookmark: saved.find((state) => state instanceof Assigned)?.assignee ?? null,
  }
}

export const sam = { assignee: "Sam" }
/** The page opens on the second Snapshot, once Sam has the Ticket. */
export const opening = Effect.runSync(
  Simulator.make(TicketChart, { input, timers: { Reminder: "1 day" } }).pipe(
    Effect.flatMap((start) => Effect.fromResult(start.send(Assign.make(sam)))),
    Effect.map(({ snapshot }) => read(snapshot)),
  ),
)

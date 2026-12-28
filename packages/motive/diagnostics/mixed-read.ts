import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const mixed = Query.gen(function* () { return [(yield* Ticket).ticketId, (yield* Paused).reason] })
TicketChart.at(Assigned).select(mixed)

import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const owner = Query.gen(function* () { return (yield* Assigned).assignee })
const reason = Query.gen(function* () { return (yield* Paused).reason })
const newTicket = Query.gen(function* () { return (yield* Unassigned)._tag })
const result = Query.gen(function* () { return (yield* Resolved).value })
const assignment = Query.gen(function* () { return yield* Assigned })
TicketChart.at(Unassigned).select(owner)
TicketChart.at(Assigned).select(reason)
TicketChart.at(Paused).select(newTicket)
TicketChart.at(Working).select(result)
TicketChart.select(assignment)

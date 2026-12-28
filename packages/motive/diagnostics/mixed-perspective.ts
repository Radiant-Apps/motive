import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
declare const source: typeof Unassigned | typeof Assigned
const who = Query.gen(function* () { return (yield* Assigned).assignee })
TicketChart.at(source).select(who)

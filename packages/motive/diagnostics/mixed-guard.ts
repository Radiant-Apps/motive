import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { Guard } from "@radiantops/motive"
declare const flag: boolean
const either = flag ? Guard.active(Assigned) : Guard.active(Paused)
const who = Query.gen(function* () { return (yield* Assigned).assignee })
TicketChart.when(either).select(who)

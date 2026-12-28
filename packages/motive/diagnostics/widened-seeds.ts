import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const seeds: Ticket[] = [new Ticket({ ticketId:"42" })]
Statechart.make(Ticket, { input: TicketChart.input, init: () => seeds, accepts: [Assign, Pause, Resume, Resolve] })

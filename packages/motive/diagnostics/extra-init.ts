import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
Statechart.make(Ticket, { input: TicketChart.input, init: ({ input }) => [new Ticket(input), new Assigned({ assignee: "Sam" })], accepts: [Assign, Pause, Resume, Resolve] })

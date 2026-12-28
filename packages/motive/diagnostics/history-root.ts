import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { LastWorking } from "@radiantops/motive-proof-cases/Ticket"
Statechart.make(LastWorking)

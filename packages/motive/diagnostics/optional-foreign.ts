import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
class Elsewhere extends State.Atomic<Elsewhere>()("Elsewhere") {}
TicketChart.at(Assigned).select(Query.option(Elsewhere))

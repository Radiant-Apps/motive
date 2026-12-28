import { Guard, Query, Rules } from "@radiantops/motive"
import { Ticket, Working, Assigned, Pause, TicketChart, owner } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const assignee = Query.map(owner, (assignee) => ({ assignee }))
rules(Working, ({ on }) => [on(Pause).send(TicketChart.events.Assign, assignee).when(Guard.active(Assigned))])

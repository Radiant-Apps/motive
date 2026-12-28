import { Query, Rules } from "@radiantops/motive"
import { Ticket, Unassigned, Pause, TicketChart, owner } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const assignee: Query.Of<{ assignee: string }, unknown> = Query.map(owner, (assignee) => ({ assignee }))
rules(Unassigned, ({ on }) => [on(Pause).send(TicketChart.events.Assign, assignee)])

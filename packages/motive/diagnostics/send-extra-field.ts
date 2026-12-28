import { Rules } from "@radiantops/motive"
import { Ticket, Unassigned, Pause, TicketChart } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const extra = () => ({ assignee: "Sam", asignee: "Sam" })
rules(Unassigned, ({ on }) => [on(Pause).send(TicketChart.events.Assign, extra)])

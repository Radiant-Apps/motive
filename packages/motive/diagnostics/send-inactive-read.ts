import { Query, Rules } from "@radiantops/motive"
import { Ticket, Unassigned, Assigned, Pause, Assign, TicketChart } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const assignee = Query.gen(function* () { return { assignee: (yield* Assigned).assignee } })
rules(Unassigned, ({ on }) => [on(Pause).send(TicketChart.events.Assign, assignee)])

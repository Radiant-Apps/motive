import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const extra = { assignee: "Sam", extra: 1 }
const producer = () => extra
rules(Unassigned, ({ on }) => [on(Assign, Assigned, producer)])

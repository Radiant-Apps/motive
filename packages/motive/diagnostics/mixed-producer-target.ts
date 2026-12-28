import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
declare const maybe: typeof Assigned | typeof Paused
const incomplete = () => ({ assignee: "Sam" })
rules(Unassigned, ({ on }) => [on(Assign, maybe, incomplete)])

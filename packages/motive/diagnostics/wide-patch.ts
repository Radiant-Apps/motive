import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { rules } from "@radiantops/motive-proof-cases/Ticket"
declare const producer: Rules.Producer<unknown>
rules(Assigned, ({ on }) => [on(Assign).update(Assigned, producer)])

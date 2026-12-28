import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { rules } from "@radiantops/motive-proof-cases/Ticket"
const bad = Query.gen(function* () { return { assignee: (yield* Assigned).assignee } })
rules(Unassigned, ({ on }) => [on(Assign, Assigned, [[Assigned, bad]])])

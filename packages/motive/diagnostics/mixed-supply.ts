import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { rules } from "@radiantops/motive-proof-cases/Ticket"
declare const flag: boolean
const bad = Query.gen(function* () { return { assignee: (yield* Paused).reason } })
const producer = flag ? bad : (() => ({ assignee: "Sam" }))
rules(Unassigned, ({ on }) => [on(Assign, Assigned, producer)])

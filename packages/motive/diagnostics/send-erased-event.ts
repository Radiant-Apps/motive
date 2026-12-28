import { Query, Rules } from "@radiantops/motive"
import { Ticket, Unassigned, Pause, Resume, TicketChart } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
type Erased = { readonly accepts: unknown }
const sam = Query.map(Query.event(Resume), () => ({ assignee: "Sam" }))
const payload: Query.Of<{ assignee: string }, never, never, unknown, Erased> = sam
rules(Unassigned, ({ on }) => [on(Pause).send(TicketChart.events.Assign, payload)])

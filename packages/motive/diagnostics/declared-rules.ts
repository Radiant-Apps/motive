import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
class Alien extends State.Atomic<Alien>()("Alien") {}
rules(Alien, ({ on }) => [on(Pause)])

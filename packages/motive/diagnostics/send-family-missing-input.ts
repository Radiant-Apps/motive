import { Rules } from "@radiantops/motive"
import { Ticket, Unassigned, Pause, TicketChart } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const Child = TicketChart.each("Children")
rules(Unassigned, ({ on }) => [on(Pause).send(Child.events.Assign, () => ({ key: "a", input: undefined }))])

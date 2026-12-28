import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { TicketChart, Ticket, Working, Assigned, Unassigned, Paused, Resolved, Pause, Resume, Assign, Resolve } from "@radiantops/motive-proof-cases/Ticket"
import { Guard } from "@radiantops/motive"
import { isSam, owner, myAssignment } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
rules(Working, ({ on }) => [
  on(Assign).when(myAssignment).update(Assigned, () => ({ assignee: "Sam" })),
])

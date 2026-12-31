import type { Explorable } from "../../contracts.js"
import { InstanceCutaway } from "./InstanceCutaway.js"
import { TicketPlate } from "./TicketPlate.js"

export const ticketPlate: Explorable = {
  _tag: "Explorable",
  title: "One Ticket, state by state",
  outcome:
    "A live `Ticket` runs in the browser. `Assign` seats `assignee` and arms `Reminder` inside `Assigned`. `Pause` lifts both away, seats `reason`, and lights the `H*` bookmark. `Resume` returns to `Assigned` with Sam and a fresh `Reminder`. `Resolve` ends the run. `banner` reads `Some` only in `Assigned`.",
  render: (h, key) => TicketPlate(h, { key, props: { title: ticketPlate.title } }),
}

export const instanceCutaway: Explorable = {
  _tag: "Explorable",
  title: "What a Snapshot, a View, and a Ledger hold",
  outcome:
    'The `Snapshot` at `#2` holds `Assigned`, `ticketId`, `assignee`, the `Reminder` deadline, and the sealed key `"stripe-prod"`. The `View` shows a caller only `id`, `who`, and the commands it may send. Across the glass, the `Ledger` tracks the grant. The provider opens the key there, and the live `token` never crosses back into the `Snapshot`.',
  render: (h, key) =>
    InstanceCutaway(h, { key, props: { label: instanceCutaway.outcome.replaceAll("`", "") } }),
}

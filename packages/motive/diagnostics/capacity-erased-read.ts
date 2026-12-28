import { Query, Resource, Rules } from "@radiantops/motive"
import { Schema } from "effect"
import { Ticket, Unassigned, owner, ticketId } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const seats: Query.Of<number, unknown> = Query.map(owner, (text) => text.length)
void ticketId
rules(Unassigned, ({ provide }) => [provide(Seat, { capacity: seats })])

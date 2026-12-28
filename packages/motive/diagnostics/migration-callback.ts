import { Migration } from "@radiantops/motive"
import { TicketChart } from "@radiantops/motive-proof-cases/Ticket"
import { Effect, Schema } from "effect"
Migration.make({
  migrationId: "revision", from: TicketChart, to: TicketChart, rejection: Schema.String,
  migrate: () => Effect.void,
})

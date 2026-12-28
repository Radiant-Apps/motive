import { Query } from "@radiantops/motive"
import { Schema } from "effect"
import { reader } from "@radiantops/motive-proof-cases/Boundaries"
import { TicketChart } from "@radiantops/motive-proof-cases/Ticket"
reader.withView("inline", TicketChart.select(Query.of<string>("visible")), { schema: Schema.Int, error: Schema.Never })

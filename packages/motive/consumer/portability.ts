// No authoring namespaces in scope. The emitter must find public names on its own.
import { Migration } from "@radiantops/motive"
import { byList as Item, TicketChart } from "@radiantops/motive-proof-cases"
import * as plans from "@radiantops/motive-proof-cases/PlannerExecutor"
import { primary, reserve } from "@radiantops/motive-proof-cases/Providers"
import { bindings } from "@radiantops/motive-proof-cases/Send"
import { Effect, Schema } from "effect"

export const Items = Item.each("Items")
export const tickets = TicketChart.toLayer()
export const sendLayer = bindings
export const primaryProvider = primary
export const reserveProvider = reserve
export const publicChart = plans.group.Planner
export const upgrade = Migration.make({
  migrationId: "recursive-planner",
  from: plans.PlannerChart,
  to: publicChart,
  rejection: Schema.String,
  migrate: () => Effect.fail("frozen"),
})

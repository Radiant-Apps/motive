import { BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { TicketChart, timers } from "./ticket.js"

declare const self: SharedWorkerGlobalScope

const tickets = TicketChart.toLayer({ timers: { Review: () => timers.Review } })
const resident = BrowserStatechartEngine.layer(tickets, { beforeReady: Effect.void }).pipe(
  Layer.provide(
    IndexedDbStorage.layer({
      database: "ticket-workbench",
      namespace: "tickets",
      durability: "strict",
      retention: 128,
    }),
  ),
)

void Effect.runPromise(
  BrowserStatechartEngine.runResident(resident, {
    worker: self,
    locks: self.navigator.locks,
  }),
)
  .catch((error: unknown) => console.error(error))
  .finally(() => self.close())

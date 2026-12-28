import {
  BrowserStatechartEngine,
  IndexedDbStorage,
  type LockManagerLike,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { historySize, WORKBENCH_SCENARIOS } from "./models.js"

declare const self: SharedWorkerHostLike & {
  readonly navigator: { readonly locks: LockManagerLike }
  close(): void
}

const { incident, ticket, desk, send } = WORKBENCH_SCENARIOS
const resident = BrowserStatechartEngine.layer(
  Layer.mergeAll(incident.registration, ticket.registration, desk.registration, send.registration),
  { beforeReady: Effect.void },
).pipe(
  Layer.provide(
    IndexedDbStorage.layer({
      database: "motive-site-workbench-2",
      namespace: "site_wb",
      durability: "strict",
      // Keep a resume cursor before the oldest step offered for a fork.
      retention: historySize + 1,
    }),
  ),
)

void Effect.runPromise(
  BrowserStatechartEngine.runResident(resident, {
    worker: self,
    locks: self.navigator.locks,
    lockName: "motive-site-workbench",
  }),
)
  .catch((error: unknown) => console.error(String(error)))
  .finally(() => self.close())

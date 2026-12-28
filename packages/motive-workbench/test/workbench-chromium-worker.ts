import {
  BrowserStatechartEngine,
  IndexedDbStorage,
  type LockManagerLike,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Effect, Layer } from "effect"
import { chart, reviewMillis } from "./workbench-chromium-model.js"

declare const self: SharedWorkerHostLike & {
  readonly navigator: { readonly locks: LockManagerLike }
  close(): void
}

const deliveries: string[] = []
Object.assign(self, { deliveries })
const registration = chart.toLayer({
  timers: { Review: () => reviewMillis },
  emits: {
    Assigned: ({ event }) =>
      Effect.sync(() => {
        deliveries.push(event.assignee)
      }),
  },
})
const resident = BrowserStatechartEngine.layer(registration, { beforeReady: Effect.void }).pipe(
  Layer.provide(
    IndexedDbStorage.layer({ database: "incidents", namespace: "explorer", durability: "strict" }),
  ),
)
void Effect.runPromise(
  BrowserStatechartEngine.runResident(resident, {
    worker: self,
    locks: self.navigator.locks,
    lockName: "incident-explorer",
  }),
)
  .catch((error: unknown) => console.error(String(error)))
  .finally(() => self.close())

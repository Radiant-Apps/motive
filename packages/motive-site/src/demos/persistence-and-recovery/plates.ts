import type { Explorable } from "../../contracts.js"
import { CrashBoundaryPlate } from "./CrashBoundaryPlate.js"
import { ThreeRuntimesPlate } from "./ThreeRuntimesPlate.js"

export const crashBoundaryPlate: Explorable = {
  _tag: "Explorable",
  title: "Atomic commit, runner crash, and epoch fencing",
  outcome:
    "Approve commits #2 Charging, the 14:10 deadline, and the pay-42-a1 outbox duty together. Crashing before delivery hands the exact committed deadline and key to Runner B at epoch 2. Crashing before outcome commit blocks the stale epoch 1 write at ProviderFence while Runner B finishes under pay-42-a1.",
  render: (h, key) => CrashBoundaryPlate(h, { key, props: { title: crashBoundaryPlate.title } }),
}

export const threeRuntimesPlate: Explorable = {
  _tag: "Explorable",
  title: "One Statechart definition across three runtimes",
  outcome:
    "One immutable Statechart definition runs unchanged on Memory, on a SharedWorker locked to IndexedDB across browser tabs, and on sharded Effect Cluster runners over SQLite or PostgreSQL 18.4 with ViewRpc causal positions.",
  render: (h, key) => ThreeRuntimesPlate(h, { key, props: { label: threeRuntimesPlate.outcome } }),
}

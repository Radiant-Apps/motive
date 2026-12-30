import { Simulator } from "@radiantops/motive"
import { DateTime, Effect } from "effect"
import { DoorChart } from "./simulation-door.js"

export const timers = { AutoLock: "10 seconds" } as const
const startAt = DateTime.makeUnsafe("2026-01-01T09:00:00Z")

export const boot = Effect.runSync(Simulator.make(DoorChart, { name: "lab-door", startAt, timers }))

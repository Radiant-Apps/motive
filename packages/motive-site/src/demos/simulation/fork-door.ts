import { Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { DoorChart } from "./simulation-door.js"
import { timers } from "./start-door.js"
import { opened } from "./branch-door.js"

export const mid: typeof opened = Result.getOrThrow(opened.advance("6 seconds"))
export const recovered: typeof opened = Result.getOrThrow(mid.crash())
export const fork: typeof opened = Effect.runSync(
  Simulator.fromSnapshot(DoorChart, mid.snapshot, { startAt: mid.now, timers }),
)

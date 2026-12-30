import { DateTime, Result } from "effect"
import { action, readout } from "../runtime.js"
import type { Run } from "./trials.js"

export function ms(time: number | undefined) {
  return time === undefined ? "None" : time + " ms"
}

export function clock(run: Run) {
  return [
    readout("Virtual clock", ms(DateTime.toEpochMillis(run.now))),
    readout("Mounted timers", run.snapshot.timers.length),
    readout("Sequence", run.snapshot.seq),
  ]
}

export function advances(run: Run, ...steps: number[]) {
  const started = !run.snapshot.configuration.includes("Idle")
  return steps.map((n) => action(String(n), "Advance " + ms(n), "advance", started))
}

export function advance(run: Run, id: string): Run {
  return Result.getOrThrow(run.advance(Number(id)))
}

export function deadline(run: Run) {
  return readout("Resolved deadline", ms(run.snapshot.timers[0]?.deadline))
}

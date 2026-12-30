import type { Engine as Driver } from "@radiantops/motive/driver"
import { Effect, Schedule } from "effect"

export function waitForPark(ops: Pick<Driver.Ops, "listParked">, chart: string) {
  return ops.listParked(chart).pipe(
    Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced(5) }),
    Effect.timeout("5 seconds"),
    Effect.map((rows) => rows[0]!),
  )
}

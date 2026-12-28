import { it } from "@effect/vitest"
import { Effect } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { atOnce, givesUp, inARow, pauses, plans, rows } from "./own-send.js"

for (const plan of plans)
  it.live(
    `an Activity gives up on its ${plan.gives} and ${plan.next}`,
    () => givesUp(plan).pipe(Effect.provide(Engine.layerMemory)),
    20000,
  )
for (const row of rows)
  it.live(row.title, () => inARow(row).pipe(Effect.provide(Engine.layerMemory)), 20000)
it.live(
  "an Activity gives up on sends that it makes at once",
  () =>
    Effect.forEach(pauses, (ops) => atOnce(ops).pipe(Effect.provide(Engine.layerMemory, { local: true }))),
  60000,
)

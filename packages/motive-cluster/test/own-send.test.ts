import { it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { atOnce, givesUp, inARow, pauses, plans, rows } from "../../motive/test/own-send.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

type Services = Engine.StatechartEngine | Engine.StatechartOps
const run = <A, E>(name: string, test: Effect.Effect<A, E, Services | Scope.Scope>) => {
  const prefix = "own_send_" + name
  return test.pipe(
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
      { local: true },
    ),
  )
}

for (const [i, plan] of plans.entries())
  it.live(
    `an Activity gives up on its ${plan.gives} and ${plan.next}`,
    () => run(String(i), givesUp(plan)),
    20000,
  )
for (const [i, row] of rows.entries()) it.live(row.title, () => run("row_" + i, inARow(row)), 20000)
it.live(
  "an Activity gives up on sends that it makes at once",
  () => Effect.forEach(pauses, (ops) => run("once_" + ops, atOnce(ops))),
  60000,
)

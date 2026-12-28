import { it } from "@effect/vitest"
import { Context, Effect, Layer, type Scope } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Engine } from "@radiantops/motive/driver"
import { atOnce, givesUp, inARow, pauses, plans, rows } from "../../motive/test/own-send.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

/** An engine that still accepts charts. */
const engine = Layer.effectContext(
  Effect.gen(function* () {
    const { driver, ops } = yield* makeBrowserRuntime(yield* IndexedDbStorageService, {})
    return Context.make(Engine.StatechartEngine, driver).pipe(Context.add(Engine.StatechartOps, ops))
  }),
)

type Services = Engine.StatechartEngine | Engine.StatechartOps
const run = <A, E>(name: string, test: Effect.Effect<A, E, Services | Scope.Scope>) =>
  test.pipe(
    Effect.provide(
      engine.pipe(
        Layer.provide(
          IndexedDbStorage.layer({ database: name, namespace: "main", indexedDB: new IDBFactory() }),
        ),
      ),
      { local: true },
    ),
  )

for (const plan of plans)
  it.live(
    `an Activity gives up on its ${plan.gives} and ${plan.next}`,
    () => run("own", givesUp(plan)),
    20000,
  )
for (const row of rows) it.live(row.title, () => run("row", inARow(row)), 20000)
it.live(
  "an Activity gives up on sends that it makes at once",
  () => Effect.forEach(pauses, (ops) => run("once_" + ops, atOnce(ops))),
  60000,
)

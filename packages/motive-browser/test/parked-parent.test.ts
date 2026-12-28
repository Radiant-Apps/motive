import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { charts, parkedParent, parkedRoot, stuckRedrive } from "../../motive/test/parked-parent.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const host = () =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
    Layer.provide(
      IndexedDbStorage.layer({ database: "parked", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  )

it.live("nothing below a parked root moves until an operator resolves it", () => parkedRoot(host()), 22000)
it.live("an interrupt replaces a redrive that never ends", () => stuckRedrive(host()), 12000)
it.live(
  "a call below a parked machine names the machine that an operator has to resolve",
  () => parkedParent(host()),
  12000,
)

import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { besideParked, charts, host, redriven } from "../../motive/test/redriven-work.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const browser = () =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
    Layer.provide(
      IndexedDbStorage.layer({ database: "redriven", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  )
for (const [what, test] of Object.entries(redriven))
  it.live("a redrive takes " + what + " again", () => host(test, browser()), 12_000)

it.live(
  "a step is not lost if a handler of it reads a parked machine, for a timer",
  () => host(besideParked(false), browser()),
  12_000,
)

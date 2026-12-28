import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { expect, it } from "vitest"
import { closes, closings } from "../../motive/test/closing.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

for (const closing of closings)
  it.concurrent(`${closing.user} waits for ${closing.way} while the worker closes`, async () => {
    const storage = IndexedDbStorage.layer({
      database: "closing",
      namespace: "main",
      indexedDB: new IDBFactory(),
    })
    const result = await Effect.runPromise(
      closes(
        (register) =>
          BrowserStatechartEngine.layer(register, { beforeReady: Effect.void }).pipe(
            Layer.provide(storage),
          ),
        closing,
      ),
    )
    expect(result).toEqual({ log: closing.ends, parked: [] })
  })

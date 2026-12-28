import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { keyLimits } from "../../motive/test/key-limits.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const indexedDB = new IDBFactory()
keyLimits((namespace, charts) =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
    Layer.provideMerge(IndexedDbStorage.layer({ database: "key-limits", namespace, indexedDB })),
  ),
)

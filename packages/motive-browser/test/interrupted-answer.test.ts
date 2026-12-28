import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { charts, interruptedAnswer } from "../../motive/test/interrupted-answer.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

interruptedAnswer((database) =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
    Layer.provide(IndexedDbStorage.layer({ database, namespace: "main", indexedDB: new IDBFactory() })),
  ),
)

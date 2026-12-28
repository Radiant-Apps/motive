import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { eventKeys } from "../../motive/test/event-keys.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const indexedDB = new IDBFactory()
eventKeys((namespace, charts, receiptTtlMs) =>
  BrowserStatechartEngine.layer(charts, {
    beforeReady: Effect.void,
    ...(receiptTtlMs !== undefined && { receiptTtlMs }),
  }).pipe(Layer.provideMerge(IndexedDbStorage.layer({ database: "event-keys", namespace, indexedDB }))),
)

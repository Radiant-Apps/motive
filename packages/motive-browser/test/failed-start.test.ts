import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { charts, failedStart } from "../../motive/test/failed-start.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

it.live("a redrive starts a child that could not start, and its parent goes on", () =>
  failedStart(
    BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
      Layer.provide(
        IndexedDbStorage.layer({ database: "failed", namespace: "main", indexedDB: new IDBFactory() }),
      ),
    ),
  ),
)

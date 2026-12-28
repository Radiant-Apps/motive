import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { handover, retire } from "../../motive/test/handover.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

handover(
  (test, charts) =>
    BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
      Layer.provideMerge(
        IndexedDbStorage.layer({ database: "handover", namespace: test, indexedDB: new IDBFactory() }),
      ),
    ),
  { migrate: BrowserMigration.migrate(retire) },
)

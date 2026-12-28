import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { movedActivity, moves } from "../../motive/test/moved-activity.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const { migrate } = BrowserMigration
movedActivity(
  { south: migrate(moves.south), east: migrate(moves.east), north: migrate(moves.north) },
  (namespace, charts) =>
    BrowserStatechartEngine.layer(Layer.effectDiscard(charts), { beforeReady: Effect.void }).pipe(
      Layer.provide(IndexedDbStorage.layer({ database: "moved", namespace, indexedDB: new IDBFactory() })),
    ),
)

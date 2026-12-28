import { Effect } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { largeFamily } from "../../motive/test/large-family.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const indexedDB = new IDBFactory()
largeFamily(
  (namespace) => IndexedDbStorage.layer({ database: "large-family", namespace, indexedDB }),
  (_, charts) => BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }),
)

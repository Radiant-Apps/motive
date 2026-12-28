import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { type Host, migrationCauses, type Move, stepCauses } from "../../motive-ui/test/step-causes.js"
import {
  BrowserMigration,
  type BrowserMigrationParticipant,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "../src/index.js"

const host = ((charts, { name, trace }) =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void, trace }).pipe(
    Layer.provide(IndexedDbStorage.layer({ database: name, namespace: name, indexedDB: new IDBFactory() })),
  )) satisfies Host<unknown, BrowserMigrationParticipant>
stepCauses(host, { work: false })
const migrate = (request: Move) => BrowserMigration.migrate(request)
migrationCauses(host, migrate, { work: false })

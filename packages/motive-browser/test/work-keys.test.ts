import { expect, it } from "vitest"
import { Effect } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { move, run, target } from "../../motive/test/work-keys.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

it("repeated work keeps its keys, and a recreated or another database gets new ones", async () => {
  const work = Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const keys = yield* run(
      (registration) => BrowserStatechartEngine.layer(registration, { beforeReady: Effect.void }),
      BrowserMigration.migrate({ declaration: move, instanceId: "same" }),
      store.listDuties,
    )
    // Each of the three workers took the machine over from the one before.
    expect(yield* store.head(target("Bill"))).toMatchObject({ epoch: 3, status: "done" })
    return keys
  })
  const open = (indexedDB: IDBFactory, database: string) =>
    work.pipe(Effect.provide(IndexedDbStorage.layer({ indexedDB, database, namespace: "keys" })))
  const kept = new IDBFactory()
  const keys = await Effect.runPromise(
    Effect.all([open(kept, "one"), open(kept, "two"), open(new IDBFactory(), "one")]),
  )
  expect(new Set(keys.flat()).size).toBe(12)
}, 60_000)

import { expect, it } from "vitest"
import { Effect } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

it("a database keeps its own id until it is deleted, and each namespace has one", async () => {
  const id = (indexedDB: IDBFactory, namespace: string) =>
    Effect.map(IndexedDbStorageService, (store) => store.storeId).pipe(
      Effect.provide(IndexedDbStorage.layer({ indexedDB, database: "ids", namespace })),
    )
  const kept = new IDBFactory()
  const [first, again, together, other, recreated] = await Effect.runPromise(
    Effect.all([
      id(kept, "a"),
      id(kept, "a"),
      Effect.all([id(kept, "c"), id(kept, "c")], { concurrency: 2 }),
      id(kept, "b"),
      id(new IDBFactory(), "a"),
    ]),
  )
  expect(first).toMatch(/^[\w+/]{20}$/)
  expect(again).toBe(first)
  expect(together[0]).toBe(together[1])
  expect(new Set([first, together[0], other, recreated]).size).toBe(4)
})

import { it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { machine, type Open, stories, tell } from "../../motive/test/last-event.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const saved = (retention: number): Open => {
  const layer = IndexedDbStorage.layer({
    database: "last-event",
    namespace: "main",
    indexedDB: new IDBFactory(),
    retention,
  })
  return (idle) =>
    Effect.gen(function* () {
      const store = Context.get(yield* Layer.build(layer), IndexedDbStorageService)
      const { driver, ops } = yield* makeBrowserRuntime(
        idle ? { ...store, claimDuties: () => Effect.succeed([]) } : store,
      )
      return {
        engine: driver,
        ops,
        exhausted: Effect.map(store.listDuties(machine), (rows) =>
          rows.filter((r) => r.status === "exhausted"),
        ).pipe(Effect.orDie),
        owed: Effect.map(store.listDuties(machine), (rows) =>
          rows.map(({ kind, seq, attempts }) => [kind, seq, attempts] as const),
        ).pipe(Effect.orDie),
      }
    }).pipe(Effect.orDie)
}
for (const story of stories) it.live(story.title, () => tell(story, saved(story.kept)), 40000)

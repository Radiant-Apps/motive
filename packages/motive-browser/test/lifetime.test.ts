import { expect, it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Engine } from "@radiantops/motive/driver"
import { chosen, expected, title } from "../../motive/test/chosen-registration.js"
import { accepted, lifetimes, lives, logs, queuedLog, tells } from "../../motive/test/lifetime.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

/** An engine that still accepts charts. */
const engine = () =>
  Layer.effectContext(
    Effect.gen(function* () {
      const { driver, ops } = yield* makeBrowserRuntime(yield* IndexedDbStorageService, {})
      return Context.make(Engine.StatechartEngine, driver).pipe(Context.add(Engine.StatechartOps, ops))
    }),
  ).pipe(
    Layer.provide(
      IndexedDbStorage.layer({ database: "life", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  )

for (const life of [...lifetimes, ...accepted])
  it.live(life.title, () => lives(life).pipe(Effect.provide(engine())), 20000)

for (const life of [...logs, queuedLog]) it.live(life.title, () => tells(life, engine()), 20000)

it.live(
  title,
  () => Effect.map(chosen, (seen) => expect(seen).toEqual(expected)).pipe(Effect.provide(engine())),
  20000,
)

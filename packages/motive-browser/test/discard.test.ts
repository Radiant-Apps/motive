import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { below, busy, charts, ends, gone, interrupted, inTurn, parks } from "../../motive/test/discard.js"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"

const host = (database: string) =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
    Layer.provide(IndexedDbStorage.layer({ database, namespace: "main", indexedDB: new IDBFactory() })),
  )

it.live("a send that is discarded does not wait for its machine", () => busy(host("busy")), 12_000)
it.live(
  "an event is kept if its machine parks after taking it, and a parked machine takes none",
  () => parks(host("parks")),
  12_000,
)
it.live(
  "an event is kept if a machine above parks after it was taken, and then none is taken below",
  () => below(host("below")),
  12_000,
)
it.live("a command comes after the events that were taken before it", () => inTurn(host("in-turn")), 12_000)
for (const by of ["an Activity", "a child", "a timer"] as const)
  it.live(
    "what ends a state comes after the events that were taken before: " + by,
    () => ends(host(by), by),
    12_000,
  )
it.live("an interrupt says which events it has dropped", () => interrupted(host("interrupted")), 12_000)
it.live("an event whose step interrupts itself is dropped", () => gone(host("gone")), 12_000)

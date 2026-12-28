import { it } from "@effect/vitest"
import { Layer } from "effect"
import { busy, charts, ends } from "../../motive/test/discard.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const host = (prefix: string) =>
  charts.pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix })),
    Layer.provide(database({ prefix })),
  )

// A running step holds the only connection to SQLite, so there every send waits for it.
it.live.runIf(postgres)(
  "a send that is discarded does not wait for its machine",
  () => busy(host("discard")),
  12_000,
)
for (const by of ["an Activity", "a child", "a timer"] as const)
  it.live.runIf(postgres || by !== "a timer")(
    "what ends a state comes after the events that were taken before: " + by,
    () => ends(host("discard_" + by.split(" ")[1]!.toLowerCase()), by),
    12_000,
  )

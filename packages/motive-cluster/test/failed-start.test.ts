import { it } from "@effect/vitest"
import { Layer } from "effect"
import { charts, failedStart } from "../../motive/test/failed-start.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

it.live("a redrive starts a child that could not start, and its parent goes on", () =>
  failedStart(
    charts.pipe(
      Layer.provideMerge(layerSingle({ clusterPrefix: "failed_c" })),
      Layer.provide(database({ prefix: "failed" })),
    ),
  ),
)

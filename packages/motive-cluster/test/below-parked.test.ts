import { it } from "@effect/vitest"
import { Layer } from "effect"
import { belowParked, charts } from "../../motive/test/below-parked.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

it.effect("a step below a parked machine waits, and its handlers do not run again", () =>
  belowParked(
    charts.pipe(
      Layer.provideMerge(layerSingle({ clusterPrefix: "waits_c" })),
      // The test itself also needs the clock of `database`. On PostgreSQL, a read can pause for a moment.
      Layer.provideMerge(database({ prefix: "waits" })),
    ),
  ),
)

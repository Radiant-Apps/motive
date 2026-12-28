import { Layer } from "effect"
import { database } from "../../motive-storage/test/backend.js"
import { charts, interruptedAnswer } from "../../motive/test/interrupted-answer.js"
import { layerSingle } from "../src/index.js"

interruptedAnswer((name) => {
  const prefix = "interrupted_" + name
  return charts.pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })),
    Layer.provide(database({ prefix })),
  )
})

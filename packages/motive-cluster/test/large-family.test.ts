import { Layer } from "effect"
import { database } from "../../motive-storage/test/backend.js"
import { largeFamily } from "../../motive/test/large-family.js"
import { layerSingle } from "../src/index.js"

largeFamily(
  (prefix) => database({ prefix }),
  (prefix, charts) => Layer.provideMerge(charts, layerSingle({ clusterPrefix: prefix + "_c" })),
)

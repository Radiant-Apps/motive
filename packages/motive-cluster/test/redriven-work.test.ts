import { it } from "@effect/vitest"
import { Layer } from "effect"
import { charts, host, redriven } from "../../motive/test/redriven-work.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const cluster = (prefix: string) =>
  charts.pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })),
    Layer.provide(database({ prefix })),
  )
for (const [index, [what, test]] of Object.entries(redriven).entries())
  it.live("a redrive takes " + what + " again", () => host(test, cluster("redriven_" + index)), 12_000)

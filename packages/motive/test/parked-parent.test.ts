import { it } from "@effect/vitest"
import { Layer } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { charts, parkedRoot, stuckRedrive } from "./parked-parent.js"

it.live("nothing below a parked root moves until an operator resolves it", () =>
  parkedRoot(charts.pipe(Layer.provideMerge(Engine.layerMemory))),
)
it.live("an interrupt replaces a redrive that never ends", () =>
  stuckRedrive(charts.pipe(Layer.provideMerge(Engine.layerMemory))),
)

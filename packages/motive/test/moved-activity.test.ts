import { Layer } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import { movedActivity } from "./moved-activity.js"

movedActivity(undefined, (_, charts) =>
  Layer.effectDiscard(charts).pipe(Layer.provideMerge(StatechartEngine.layerMemory)),
)

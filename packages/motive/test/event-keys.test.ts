import { Layer } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import { eventKeys } from "./event-keys.js"

eventKeys((_name, charts, receiptLifetimeMillis) =>
  Layer.provideMerge(
    charts,
    StatechartEngine.layerMemoryWith(receiptLifetimeMillis === undefined ? {} : { receiptLifetimeMillis }),
  ),
)

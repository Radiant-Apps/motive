import { Layer } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { stopChildren } from "./stop-children.js"

stopChildren((_, { charts }) => Layer.provideMerge(charts, Engine.layerMemory))

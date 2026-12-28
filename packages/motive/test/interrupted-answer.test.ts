import { Layer } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import { charts, interruptedAnswer } from "./interrupted-answer.js"

interruptedAnswer(() => charts.pipe(Layer.provideMerge(StatechartEngine.layerMemory)))

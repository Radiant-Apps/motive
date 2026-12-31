import { State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

export const ShedChart = Statechart.make(Bikeshed)
export const live = ShedChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const start = Effect.gen(function* () {
  const client = yield* ShedChart.client
  const east = client(Statechart.id("east"))
  const west = client(Statechart.id("west"))
  const first = yield* east.start()
  yield* west.start()
  return { east, west, first }
})

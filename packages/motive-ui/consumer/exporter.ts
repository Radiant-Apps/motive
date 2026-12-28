import { type Activity, Query, Statechart, StatechartEngine } from "@radiantops/motive"
import { WorkbenchChart as W } from "@radiantops/motive-ui"
import { Effect, Layer } from "effect"

export const chart = W.chart
export const cursor = chart.at(W.Resolved).select(
  Query.gen(function* () {
    const workbench = yield* W.Workbench
    return { selected: workbench.selectedSeq, head: workbench.coherentHeadSeq }
  }),
)
const lookup: Activity.Handler<typeof W.ResolveWindow.spec, never> = ({ input }) =>
  Effect.succeed({ fromSeq: input.pendingSeq, toSeq: input.pendingSeq })
export const handlers = {
  activities: {
    CatchUp: () => Effect.succeed({}),
    ResolveWindow: lookup,
    ResolvePlaybackWindow: lookup,
    ResolveScrubWindow: lookup,
  },
  timers: { PlaybackCadence: () => W.PLAYBACK_CADENCE_MILLIS },
}
export const live = chart.toLayer(handlers).pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const bind = (id: string) => Effect.map(chart.client, (make) => make(Statechart.id(id)))

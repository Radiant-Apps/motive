import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Resize = Schema.TaggedStruct("Resize", { capacity: Schema.Int })
const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
const HoldRenderPool = Activity.make("HoldRenderPool", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Void,
})
const rules = Rules.of<typeof Studio>()
export class Studio extends State.Atomic<Studio>()("Studio", { capacity: Schema.Int }) {
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(RenderPool, {
      capacity: ({ state }) => Resource.Capacity.make(state.capacity),
      exclusive: true,
    }),
    invoke(HoldRenderPool, () => ({ pool: RenderPool.acquire("gpu", { permits: 2 }) })),
    on(HoldRenderPool.Done),
    on(HoldRenderPool.Error),
    on(Resize).update(Studio, ({ event }) => ({ capacity: event.capacity })),
  ])
}
export const chart = Statechart.make(Studio, {
  accepts: [Resize],
  input: Resource.Capacity,
  init: ({ input }) => [new Studio({ capacity: input })],
})
export const probe = (permits: number) => RenderPool.acquire("gpu", { permits })

export const simulation = Simulator.make(chart, { input: 2 })

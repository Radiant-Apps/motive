import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Resize = Schema.TaggedStruct("Resize", { capacity: Schema.Int })
const Classes: ResourceScheduling.Classes<"interactive" | "background"> = Resource.ServiceClass.make([
  "interactive",
  "background",
])
const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String }).classify(
  Classes,
)
const Render = Activity.make("Render", {
  input: Schema.Struct({ pool: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
export const Hold = Render.as("Hold")
const Export = Render.as("Export")
const Preview = Render.as("Preview")
const Scrub = Render.as("Scrub")
export const policies = [
  Resource.Discipline.fifo,
  Resource.Discipline.strictPriority,
  Resource.Discipline.boundedPriority({ maximumOvertakes: 1 }),
  Resource.Discipline.weightedFair({ weights: { interactive: 3, background: 1 } }),
] as const
export function studio(
  discipline: (typeof policies)[number],
): Statechart.AnyStatechart & { readonly input: typeof Resource.Capacity } {
  const rules = Rules.of<typeof Studio>()
  class Studio extends State.Atomic<Studio>()("Studio", { capacity: Schema.Int }) {
    static rules = rules(this, ({ invoke, provide, on }) => [
      provide(RenderPool, { capacity: ({ state }) => Resource.Capacity.make(state.capacity), discipline }),
      invoke(Hold, () => ({
        pool: RenderPool.acquire("holder", { permits: 2, serviceClass: "background" }),
      })),
      invoke(Export, () => ({
        pool: RenderPool.acquire("export", { permits: 2, serviceClass: "background" }),
      })),
      invoke(Preview, () => ({
        pool: RenderPool.acquire("preview", { permits: 2, serviceClass: "interactive" }),
      })),
      invoke(Scrub, () => ({
        pool: RenderPool.acquire("scrub", { permits: 2, serviceClass: "interactive" }),
      })),
      on(Hold.Done),
      on(Hold.Error),
      on(Export.Done),
      on(Export.Error),
      on(Preview.Done),
      on(Preview.Error),
      on(Scrub.Done),
      on(Scrub.Error),
      on(Resize).update(Studio, ({ event }) => ({ capacity: event.capacity })),
    ])
  }
  return Statechart.make(Studio, {
    accepts: [Resize],
    input: Resource.Capacity,
    init: ({ input }) => [new Studio({ capacity: input })],
  })
}
export const chart = studio(policies[0])

export const simulation = Simulator.make(chart, { input: 2 })

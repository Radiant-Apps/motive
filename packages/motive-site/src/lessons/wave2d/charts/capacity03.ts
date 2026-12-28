import { Activity, Resource, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Try = Schema.TaggedStruct("Try", {})
export const Queue = Schema.TaggedStruct("Queue", {})
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const Pause = Schema.TaggedStruct("Pause", {})
export const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
const Hold = Activity.make("Hold", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Never,
})
const FailFast = Activity.make("FailFast", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Void,
})
const Wait = Activity.make("Wait", {
  input: Schema.Struct({ pool: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const rules = Rules.of<typeof Studio>()
export class Studio extends State.Compound<Studio>()("Studio", {
  capacity: Schema.Int,
  reason: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [Idle, Trying, Queued])
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(RenderPool, { capacity: ({ state }) => Resource.Capacity.make(state.capacity) }),
    invoke(Hold, request),
    on(Hold.Error),
    on(Pause).update(Studio, () => ({ capacity: 0 })),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Try, Trying), on(Queue, Queued)])
}
class Trying extends State.Atomic<Trying>()("Trying") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FailFast, request),
    on(FailFast.Done, Idle),
    on(FailFast.Error, Idle).update(Studio, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Wait, request),
    on(Wait.Done, Idle),
    on(Wait.Error, Idle),
    on(Cancel, Idle),
  ])
}
const request = () => ({ pool: RenderPool.acquire("gpu") })
export const chart = Statechart.make(Studio, {
  accepts: [Try, Queue, Cancel, Pause],
  input: Resource.Capacity,
  init: ({ input }) => [new Studio({ capacity: input })],
})

export const simulation = Simulator.make(chart, { input: 1 })

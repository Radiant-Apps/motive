import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import type * as ChartAdapter from "@radiantops/motive-ui-effect"
import { Effect, Layer, Schema } from "effect"

const Audit = Schema.TaggedStruct("Audit", {})
const rules = Rules.of<typeof Counter>()
export class Counter extends State.Atomic<Counter>()("Counter") {
  static rules = rules(this, ({ on }) => [on(Audit)])
}
export const chart = Statechart.make(Counter, { accepts: [Audit] })
const label = chart.select(Query.of<string>("Open"))
const surface = View.make(chart)
  .withView("label", label, { schema: Schema.String, error: Schema.Never })
  .withSend(Audit)
const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const confirm = ({ fromClient, fromView }: typeof ChartAdapter) =>
  Effect.gen(function* () {
    const id = Statechart.id("front")
    const client = (yield* chart.client)(id)
    yield* client.start()
    const before = yield* client.snapshot
    const local = fromClient(client)
    const handle = yield* View.client(surface, id)
    const badge = fromView(surface, handle, "label")
    const receipt = yield* badge.send.Audit()
    const confirmed = yield* badge.readAfter(receipt.position)
    return {
      before,
      confirmed,
      receipt,
      key: local.key,
      frame: yield* client.snapshot,
      restore: badge.restore,
      dropPrevious: badge.dropPrevious,
    }
  }).pipe(Effect.provide(live))

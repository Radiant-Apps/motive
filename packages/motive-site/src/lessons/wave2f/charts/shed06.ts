import { Simulator, type Snapshot, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema, Result } from "effect"
export const PaintColor = Schema.Literals(["cobalt", "amber", "sage"])
export const Paint = Schema.TaggedStruct("Paint", { color: PaintColor })
const rules = Rules.of<typeof Bikeshed>()
export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed", {
  color: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pine"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Paint).update(Bikeshed, ({ event }) => ({ color: event.color })),
  ])
}

export const ShedChart = Statechart.make(Bikeshed, { accepts: [Paint] })
export const pair = Effect.gen(function* () {
  const east = yield* Simulator.make(ShedChart, { name: "east" })
  const west = yield* Simulator.make(ShedChart, { name: "west" })
  const saved = east.snapshot
  return { east, west, saved }
})
export const color = (snapshot: Snapshot.Frame) => Option.getOrThrow(snapshot.at(Bikeshed)).color
export const repaint = Effect.gen(function* () {
  const { east, west, saved } = yield* pair
  const next = Result.getOrThrow(east.send(Paint.make({ color: "cobalt" })))
  return [color(saved), color(next.snapshot), color(west.snapshot)]
})

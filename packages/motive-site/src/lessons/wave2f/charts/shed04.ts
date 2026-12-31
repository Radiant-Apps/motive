import { Simulator, type Snapshot, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed", {
  color: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pine"))),
}) {}

export const ShedChart = Statechart.make(Bikeshed)
export const pair = Effect.gen(function* () {
  const east = yield* Simulator.make(ShedChart, { name: "east" })
  const west = yield* Simulator.make(ShedChart, { name: "west" })
  const saved = east.snapshot
  return { east, west, saved }
})
export const color = (snapshot: Snapshot.Frame) => {
  return Option.getOrThrow(snapshot.at(Bikeshed)).color
}

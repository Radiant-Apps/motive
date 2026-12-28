import { Query, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const warehouse = Query.gen(function* () {
  return (yield* Ready).warehouse
})

export class PackingList extends State.Compound<PackingList>()("PackingList") {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing") {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting") {}
export class Ready extends State.Atomic<Ready>()("Ready", {
  warehouse: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("West"))),
}) {}

export const PackingListChart = Statechart.make(PackingList)
export const valid = PackingListChart.at(Ready).select(warehouse)

// StrictReadMustBeProvablyActive<"Ready", "perspective">
// export const illegal = PackingListChart.at(Collecting).select(warehouse)

// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  packing: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const Ship = Schema.TaggedStruct("Ship", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList") {
  static states = States.make(() => [Packing, Shipped])
}
export class Packing extends State.Compound<Packing>()("Packing") {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["mug", "tea"]))),
}) {
  static rules = rules(this, ({ on }) => [on(Finish, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Ship, Shipped)])
}
export class Shipped extends State.Done<Shipped>()("Shipped") {}

export const PackingListChart = Statechart.make(PackingList, { accepts: [Finish, Ship] })

export const items = PackingListChart.at(Collecting).select(
  Query.gen(function* () {
    return (yield* Collecting).items
  }),
)
export const packingItems = PackingListChart.at(Packing).select(
  Query.gen(function* () {
    const collecting = yield* Query.option(Collecting)
    return Option.map(collecting, (state) => state.items)
  }),
)`,
}

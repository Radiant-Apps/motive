import { Rules, Simulator, type Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-123"))),
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["label", "seal"]))),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, { accepts: FinishPacking })

export function facets(snapshot: Snapshot.Frame) {
  return { list: snapshot.at(PackingList), collecting: snapshot.at(Collecting) }
}

export const finish = Effect.gen(function* () {
  const start = yield* Simulator.make(PackingListChart)
  const next = Result.getOrThrow(start.send(FinishPacking.make({})))
  return { before: facets(start.snapshot), after: facets(next.snapshot) }
})

import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Edit = Schema.TaggedStruct("Edit", { keys: Schema.Array(Schema.String) })
export const Rearm = Schema.TaggedStruct("Rearm", {})
export const DeliverPackage = Activity.make("DeliverPackage", {
  input: Schema.String,
  success: Schema.Void,
})
export const Deliveries = DeliverPackage.batch("Deliveries")

const rules = Rules.of<typeof Shipping>()
export class Shipping extends State.Compound<Shipping>()("Shipping", {
  desired: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["alpha", "beta", "gamma"])),
  ),
}) {
  static states = States.make(() => [Delivering])
  static rules = rules(this, ({ on }) => [
    on(Edit).update(Shipping, ({ event }) => ({ desired: event.keys })),
  ])
}
export class Delivering extends State.Atomic<Delivering>()("Delivering", {
  receipts: Schema.NullOr(Schema.Array(Schema.String)).pipe(
    Schema.withConstructorDefault(Effect.succeed(null)),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Deliveries,
      Query.gen(function* () {
        return (yield* Shipping).desired.map((key) => [key, key] as const)
      }),
    ),
    on(Deliveries.Done).update(Delivering, ({ event }) => ({ receipts: Object.keys(event.value) })),
    on(Rearm, Delivering).reenter(),
  ])
}
export const ShippingChart = Statechart.make(Shipping, { accepts: [Edit, Rearm] })

import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const RedemptionFailed = Schema.TaggedStruct("RedemptionFailed", {})
export const Voucher = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
}).pipe(Resource.consumeOnSuccess)

export const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int }),
  error: RedemptionFailed,
})
const rules = Rules.of<typeof Checkout>()
class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Redeeming, Cancelled])
}
export class Redeeming extends State.Atomic<Redeeming>()("Redeeming", {
  credit: Schema.optionalKey(Schema.Int),
  failure: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Voucher),
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done).update(Redeeming, ({ event }) => ({ credit: event.value.credit })),
    on(Redeem.Error).update(Redeeming, ({ event }) => ({ failure: event.error._tag })),
    on(Cancel, Cancelled),
  ])
}
class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
export const chart = Statechart.make(Checkout, { accepts: [Cancel] })
export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const calls: string[] = []
  const hooks = Voucher.of({
    acquire: ({ key }) => Effect.succeed({ credit: credits.get(key)! }),
    release: (_request) =>
      Effect.sync(() => {
        calls.push("release")
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag === "Consume") {
          calls.push(commit.id)
          credits.delete(key)
        }
      }),
  })
  return { credits, calls, hooks }
}

import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Voucher = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
}).pipe(Resource.consumeOnSuccess)
export const Receipt = Resource.make("Receipt", { key: Schema.String, resource: Schema.String })
export const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int, receipt: Receipt.Output }),
})
const rules = Rules.of<typeof Redeeming>()

export class Redeeming extends State.Atomic<Redeeming>()("Redeeming", {
  credit: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Voucher),
    provide(Receipt),
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done).update(Redeeming, ({ event }) => ({ credit: event.value.credit })),
    on(Redeem.Error),
  ])
}

export const chart = Statechart.make(Redeeming)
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

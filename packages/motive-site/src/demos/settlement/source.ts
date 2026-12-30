// Copied verbatim from the four lab modules. Checked in settlement.test.ts.
export const voucher = `import { Resource } from "@radiantops/motive"
import { Schema } from "effect"

export const VoucherMissing = Schema.TaggedStruct("VoucherMissing", {
  key: Schema.String,
})
const base = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
  acquisitionError: VoucherMissing,
})

export const RetainedVoucher = base.pipe(Resource.retain)
export const Voucher = base.pipe(Resource.consumeOnSuccess)`

export const checkout = `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Voucher } from "./voucher.js"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const RedemptionFailed = Schema.TaggedStruct("RedemptionFailed", {
  reason: Schema.String,
})
export const Receipt = Resource.make("Receipt", {
  key: Schema.String,
  resource: Schema.String,
  preparationError: Schema.TaggedStruct("ReceiptUnavailable", {}),
})

const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int, receipt: Receipt.Output }),
  error: RedemptionFailed,
})
const rules = Rules.of<typeof Checkout>()
export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Redeeming, Redeemed, Failed, Cancelled])
  static rules = rules(this, ({ provide }) => [provide(Voucher), provide(Receipt)])
}
export class Redeeming extends State.Atomic<Redeeming>()("Redeeming") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done, Redeemed, ({ event }) => ({
      credit: event.value.credit,
      receiptKey: event.value.receipt,
    })),
    on(Redeem.Error, Failed, ({ event }) => ({ reason: event.error._tag })),
    on(Cancel, Cancelled),
  ])
}
export class Redeemed extends State.Done<Redeemed>()(
  "Redeemed",
  Schema.Struct({ credit: Schema.Int, receiptKey: Schema.String }),
) {}
export class Failed extends State.Atomic<Failed>()("Failed", { reason: Schema.String }) {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: [Cancel] })`

export const wallet = `import type { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { Voucher, VoucherMissing } from "./voucher.js"

export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const applied = new Set<string>()
  const grants: Resource.Disposition[] = []
  const calls = { releases: 0, grants, callbacks: 0, mutations: 0 }

  const hooks = Voucher.of({
    acquire: ({ key }) => {
      const credit = credits.get(key)
      if (credit === undefined) return Effect.fail(VoucherMissing.make({ key }))
      return Effect.succeed({ credit })
    },
    release: (_request) =>
      Effect.sync(() => {
        calls.releases++
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.grants.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag !== "Consume") return
        calls.callbacks++
        if (applied.has(commit.id)) return
        applied.add(commit.id)
        if (credits.delete(key)) calls.mutations++
      }),
  })
  return { credits, calls, hooks }
}`

export const cell = `import { Resource } from "@radiantops/motive"

type Credit = { readonly credit: number }
type Delivery = Pick<Resource.Settlement<Resource.Base>, "_tag" | "order">

// Inside one transaction, for one provider and canonical key.
export function apply(
  current: Resource.SettlementCell<Credit> | undefined,
  delivery: Delivery,
  loadMaterial: () => Credit,
  save: (cell: Resource.SettlementCell<Credit>) => void,
) {
  const next = Resource.orderedSettlement(current, delivery, loadMaterial)
  if (next !== current) save(next)
  return next
}`

import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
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

export const CheckoutChart = Statechart.make(Checkout, { accepts: [Cancel] })

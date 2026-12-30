import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Cancel, Cancelled, Failed, Receipt, Redeemed, RedemptionFailed } from "./checkout.js"
import { RetainedVoucher } from "./voucher.js"

const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: RetainedVoucher.Input }),
  success: Schema.Struct({ credit: Schema.Int, receipt: Receipt.Output }),
  error: RedemptionFailed,
})
const rules = Rules.of<typeof Checkout>()
class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Redeeming, Redeemed, Failed, Cancelled])
  static rules = rules(this, ({ provide }) => [provide(RetainedVoucher), provide(Receipt)])
}
class Redeeming extends State.Atomic<Redeeming>()("Redeeming") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Redeem, () => ({ voucher: RetainedVoucher.acquire("voucher-1") })),
    on(Redeem.Done, Redeemed, ({ event }) => ({
      credit: event.value.credit,
      receiptKey: event.value.receipt,
    })),
    on(Redeem.Error, Failed, ({ event }) => ({ reason: event.error._tag })),
    on(Cancel, Cancelled),
  ])
}

export const RetainedCheckout = Statechart.make(Checkout, { accepts: [Cancel] })

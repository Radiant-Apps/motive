import { Simulator } from "@radiantops/motive"
import { Cause, Effect, Result } from "effect"
import {
  Cancel,
  CardDeclined,
  ChargeCard,
  OrderChart,
  SubmitOrder,
} from "./orderChart.js"

const booted = Effect.runSync(Simulator.make(OrderChart))
const charging = Result.getOrThrow(
  booted.send(SubmitOrder.make({ orderId: "ord-42", cents: 4900 })),
)

// Branch 1. The payment succeeds.
export const paid = Result.getOrThrow(
  charging.resolve(ChargeCard, { receiptId: "rcpt-9" }),
)

// Branch 2. The card is declined.
export const declined = Result.getOrThrow(
  charging.reject(
    ChargeCard,
    Cause.fail(CardDeclined.make({ reason: "insufficient funds" })),
  ),
)

// Branch 3. The customer cancels before the reply arrives.
const cancelled = Result.getOrThrow(charging.send(Cancel.make({})))
export const late = Result.getOrThrow(
  cancelled.resolve(ChargeCard, { receiptId: "rcpt-stale" }),
)
// late.trace.at(-1)?.outcome === "Stale"

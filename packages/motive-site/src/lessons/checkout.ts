import { Simulator } from "@radiantops/motive"
import { Effect, Exit, Option, Result, Schema } from "effect"
import { defineLesson, excerpt } from "./authoring.js"
import {
  AuthorizePayment,
  CheckoutChart,
  Declined,
  Fulfilled,
  Order,
  SubmitOrder,
  authorize,
} from "./charts/checkout.js"
import { action, evidence, experiment, observed, readout, valueOf } from "./runtime.js"
import { sources } from "./sources/checkout.js"

const presets = [42, 0, 500, 501].map((total) => action(String(total), "Run $" + total, "preset"))
const start = () => Effect.runSync(Simulator.make(CheckoutChart))
type CheckoutRun = ReturnType<typeof start>

function payment(run: CheckoutRun) {
  const work = run.snapshot.activities[0]
  return work && Schema.decodeUnknownSync(AuthorizePayment.spec.input)(work.input)
}

function settle(run: CheckoutRun) {
  const input = payment(run)
  if (!input) return run
  // Use the very same pure payment Effect as the registered implementation.
  // The simulator receives its typed exit, including the actual decline.
  const result = Effect.runSyncExit(authorize(input.total))
  return Result.getOrThrow(
    Exit.isSuccess(result)
      ? run.resolve(AuthorizePayment, result.value)
      : run.reject(AuthorizePayment, result.cause),
  )
}

const createRuntime = experiment(
  start,
  (run) => {
    const { snapshot } = run
    const order = Option.getOrThrow(snapshot.at(Order))
    const receipt = Option.map(snapshot.at(Fulfilled), (state) => state.value.receiptId)
    const declined = Option.map(snapshot.at(Declined), (state) => state.error.reason)
    const input = payment(run)
    return evidence(
      run,
      [
        ...presets,
        action("reenter", "Run $42 · .reenter()", "preset"),
        action("submit", "Submit $42", "send", !input && snapshot._tag === "Running"),
        action("settle", "Settle payment", "resolve", !!input),
      ],
      [
        readout("Order.total", order.total, "active"),
        readout(
          "Receipt",
          Option.getOrElse(receipt, () => "None"),
          Option.isSome(receipt) ? "ok" : "neutral",
        ),
        readout(
          "event.error",
          Option.getOrElse(declined, () => "None"),
          Option.isSome(declined) ? "error" : "neutral",
        ),
        readout("AuthorizePayment.input", input ? JSON.stringify(input) : "None"),
        readout("Status", snapshot._tag),
        readout(
          "Root entries on last step",
          run.trace.at(-1)?.step?.trace?.filter((step) => step.entries.includes(0)).length ?? 0,
        ),
      ],
      { resolve: "AuthorizePayment.Done", reject: "AuthorizePayment.Error" },
    )
  },
  (run, id) => {
    if (id === "settle") return settle(run)
    const restart = id === "reenter"
    const total = restart || id === "submit" ? 42 : Number(id)
    const branch = id === "submit" ? run : start()
    const pending = Result.getOrThrow(branch.send(new SubmitOrder({ total, restart })))
    return id === "submit" ? pending : settle(pending)
  },
)

const program = sources.checkout
function pass(source: string, ...focus: string[]) {
  return {
    source,
    focus,
    runtimeKey: "checkout",
    guardLabels: { "#0": "state.restart", "Draft#0": "hasPositiveTotal" },
    program,
    presets,
    chart: CheckoutChart,
    createRuntime,
  }
}

export const checkout = defineLesson({
  id: "start/crash-course",
  title: "Crash Course",
  examplePrefix: "checkout",
  deck: "Build an order checkout machine with typed events, an order-total guard, a payment Activity, modeled card declines, and terminal outcomes.",
  summary:
    "Trace an order from draft to receipt or card decline, and compare keeping vs. resetting parent state with .reenter().",
  keywords: [
    "Checkout",
    "Order",
    "Draft",
    "payment",
    "guard",
    "completion",
    "receipt",
    "Declined",
    "reentry",
  ],
  symbols: [
    "Rules.of",
    "Query.event",
    "State.done",
    "Activity.make",
    "AuthorizePayment.Error",
    "event.error",
    "event.cause",
    ".reenter()",
    "awaitTerminal",
  ],
  diagnostics: ["WorkOutcomeNeedsHandler", "StateCompletionNeedsHandler"],
  beats: [
    {
      ...pass(
        excerpt(program, "import", "const hasPositiveTotal"),
        "class SubmitOrder",
        "class CardDeclined",
        "Activity.make",
      ),
      title: "Define the event, error, and activity schemas",
      body: "`SubmitOrder` carries a numeric total, and `AuthorizePayment` either returns a receipt or fails with a typed `CardDeclined` error that the chart can handle explicitly.",
    },
    {
      ...pass(
        excerpt(program, "const rules", "export const CheckoutChart"),
        "[Draft, Checkout",
        "[Authorizing, Authorized]",
      ),
      title: "Trace initial entry",
      body: "`Order` starts in `Draft`. Click `Submit $42` without settling to pause mid-flight: entering `Checkout` also enters `Authorizing` and schedules payment with the order total.",
    },
    {
      ...pass(
        excerpt(program, "const hasPositiveTotal", "export class Checkout"),
        "return event.total",
        ".when(hasPositiveTotal)",
        ".update(Order",
        ".reenter()",
      ),
      title: "Guard, update, and re-entry",
      body: "A `$0` order matches the `SubmitOrder` schema but fails the `hasPositiveTotal` guard, so it is refused. A positive total updates `Order.total`. Finishing `Checkout` normally keeps `Order` active, while `.reenter()` exits and re-enters `Order`, resetting its fields to defaults.",
      note: "Compare `Run $42` with `Run $42 · .reenter()`. Both produce `receipt-42`, but `.reenter()` resets `Order.total` back to `0`.",
    },
    {
      ...pass(
        excerpt(program, "export class Authorizing", "export const runCheckout"),
        "event.error",
        "accepts: SubmitOrder",
        "CheckoutChart.toLayer",
        "total > 500",
      ),
      title: "Bind the payment Activity",
      body: "`invoke` mounts `AuthorizePayment` while `Authorizing` is active, and `CheckoutChart.toLayer` binds its Effect implementation. Totals above `$500` fail with `CardDeclined`, which routes to `Declined` with `event.error` (the typed error) and `event.cause` (the full Effect `Cause`).",
      note: "Only a typed failure without unexpected defects takes the `AuthorizePayment.Error` branch. On a server, bind the real payment client through `CheckoutChart.toLayer`.",
    },
    {
      ...pass(
        excerpt(program, "export const runCheckout"),
        "checkout.start()",
        "checkout.send.SubmitOrder",
        "checkout.awaitTerminal",
      ),
      title: "Await the terminal outcome",
      body: "Start the instance first, send `SubmitOrder`, and call `awaitTerminal` only when the send was handled. If the event was refused, read the unchanged `Draft` snapshot instead of waiting forever.",
    },
  ],
  proseSections: [
    {
      id: "three-outcomes",
      heading: "Three order outcomes",
      blocks: [
        {
          _tag: "Table",
          headers: ["Order", "Send", "Outcome"],
          rows: [
            ["$0", "Refused", "Draft stays active and no payment starts."],
            ["$42 or $500", "Handled", "Fulfilled stores the payment receipt."],
            ["$501", "Handled", "Declined stores the typed CardDeclined error."],
          ],
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Keep the receipt while resetting Order.total to 0.",
      expected: "`receipt-42` is stored and `Order.total` resets to 0.",
      check: (s) => valueOf(s, "Receipt") === "receipt-42" && valueOf(s, "Order.total") === "0",
    },
    {
      beatId: "beat-5",
      prompt: "Submit an order that passes the guard but is declined by the payment handler.",
      expected: "A handled `SubmitOrder` over $500 is followed by `AuthorizePayment.Error`.",
      check: (s) => observed(s, "SubmitOrder", "Handled") && observed(s, "AuthorizePayment.Error", "Step"),
    },
  ],
})

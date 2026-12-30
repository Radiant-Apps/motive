import { Simulator } from "@radiantops/motive"
import { Cause, Effect, Exit, Option, Result, Schema } from "effect"
import {
  AuthorizePayment,
  CardDeclined,
  CheckoutChart,
  Declined,
  Fulfilled,
  Order,
  SubmitOrder,
  authorize,
} from "../../lessons/charts/checkout.js"
import { evidence } from "../../lessons/runtime.js"

export const start = () => Effect.runSync(Simulator.make(CheckoutChart))
type Run = ReturnType<typeof start>
export type Reply = "authorize" | "decline" | "double" | "crash"

export function submit(run: Run, total: number, restart: boolean) {
  return Result.getOrThrow(run.send(new SubmitOrder({ total, restart })))
}

function payment(run: Run) {
  const activity = run.snapshot.activities[0]
  return activity && Schema.decodeUnknownSync(AuthorizePayment.spec.input)(activity.input)
}

function gateway(reply: Reply, total: number) {
  const declined = new CardDeclined({ reason: "manual review required" })
  switch (reply) {
    case "authorize":
      return Effect.runSyncExit(authorize(total))
    case "decline":
      return Exit.failCause(Cause.fail(declined))
    case "double":
      return Exit.failCause(
        Cause.fromReasons([
          Cause.makeFailReason(declined),
          Cause.makeFailReason(new CardDeclined({ reason: "insufficient funds" })),
        ]),
      )
    case "crash":
      return Exit.failCause(Cause.die(new Error("gateway socket reset")))
  }
}

export function settle(run: Run, reply: Reply) {
  const input = payment(run)
  if (!input) throw new Error("AuthorizePayment is not armed")
  const exit = gateway(reply, input.total)
  // Declined stores just event.error. Retain the complete cause supplied to
  // the simulator too, so the two can be inspected after the rule runs.
  if (Exit.isFailure(exit))
    return {
      run: Result.getOrThrow(run.reject(AuthorizePayment, exit.cause)),
      cause: exit.cause,
    }
  return { run: Result.getOrThrow(run.resolve(AuthorizePayment, exit.value)) }
}

export function inspect(run: Run) {
  const { snapshot } = run
  const order = Option.getOrThrow(snapshot.at(Order))
  const receipt = Option.getOrUndefined(snapshot.at(Fulfilled))?.value.receiptId
  const error = Option.getOrUndefined(snapshot.at(Declined))?.error
  const { trace } = evidence(run, [], [], {
    resolve: "AuthorizePayment.Done",
    reject: snapshot._tag === "Escalated" ? "AuthorizePayment.Defect" : "AuthorizePayment.Error",
  })
  const rows = trace.map((row, i) => ({ ...row, microsteps: run.trace[i]!.step!.microsteps }))
  const last = rows.at(-1)!
  const sendIndex = rows.findLastIndex((row) => row.trigger === "SubmitOrder")
  const sent = run.trace[sendIndex]?.event
  return {
    snapshot,
    order,
    receipt,
    error,
    rows,
    last,
    send: rows[sendIndex],
    sentTotal: sent instanceof SubmitOrder ? sent.total : undefined,
    input: payment(run),
    reentered: last.enteredPaths?.includes("") && last.exitedPaths?.includes(""),
  }
}

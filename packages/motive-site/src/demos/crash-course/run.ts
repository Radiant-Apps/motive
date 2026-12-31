import { Simulator } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Cause, Effect, Option, Result, Schema } from "effect"
import {
  AddItem,
  Cancel,
  Cancelled,
  ChargeCard,
  Charging,
  Failed,
  Open,
  Order,
  OrderChart,
  Paid,
  PaymentDeclined,
  Submit,
  SwitchCard,
} from "./order.js"

export const Command = Schema.Literals([
  "AddItem",
  "Submit",
  "SwitchCard",
  "ChargeCard.Done",
  "ChargeCard.Error",
  "Cancel",
])
export type Command = typeof Command.Type
const Leaf = Schema.Literals(["Open", "Charging", "Paid", "Cancelled", "Failed"])
export type Leaf = typeof Leaf.Type

type Run = Simulator.Simulator<typeof OrderChart>
const start = Effect.runSync(Simulator.make(OrderChart, { input: { orderId: "ord-42" } }))

const steps: Readonly<Record<Command, (run: Run) => ReturnType<Run["send"]>>> = {
  AddItem: (run) => run.send(AddItem.make({ amountCents: 2500 })),
  Submit: (run) => run.send(Submit.make({ paymentMethodId: "pm_visa" })),
  SwitchCard: (run) => {
    const { paymentMethodId } = Option.getOrThrow(run.snapshot.at(Charging))
    return run.send(
      SwitchCard.make({ paymentMethodId: paymentMethodId === "pm_visa" ? "pm_amex" : "pm_visa" }),
    )
  },
  "ChargeCard.Done": (run) => run.resolve(ChargeCard, { receiptId: "rcpt_99" }),
  "ChargeCard.Error": (run) =>
    run.reject(ChargeCard, Cause.fail(new PaymentDeclined({ reason: "card_declined", retryable: false }))),
  Cancel: (run) => run.send(Cancel.make({ reason: "user_cancelled" })),
}

/** What one Snapshot shows. A field is null while no active state owns it. */
export interface Reading {
  readonly seq: number
  readonly leaf: Leaf
  readonly path: string
  readonly orderId: string
  readonly open: Pick<Open, "totalCents" | "itemCount"> | null
  readonly charging: Pick<Charging, "totalCents" | "paymentMethodId"> | null
  readonly receiptId: string | null
  readonly reason: string | null
  readonly declined: string | null
  /** ChargeCard has been invoked and has not settled. */
  readonly armed: boolean
  /** What the chart would take now. A guard can still refuse it. */
  readonly accepts: readonly Command[]
}

function read({ snapshot }: Run): Reading {
  const path = [snapshot.chartName, snapshot.configuration.at(-1)].join(".")
  const armed = snapshot.activities.some(({ status }) => status === "Running")
  const events = ReadModel.projectAcceptedEventTags(OrderChart, snapshot.configuration)
  return {
    seq: snapshot.seq,
    path,
    leaf: Schema.decodeUnknownSync(Leaf)(path.split(".").at(-1)),
    orderId: Option.getOrThrow(snapshot.at(Order)).orderId,
    open: Option.getOrNull(snapshot.at(Open)),
    charging: Option.getOrNull(snapshot.at(Charging)),
    receiptId: Option.getOrNull(Option.map(snapshot.at(Paid), ({ value }) => value.receiptId)),
    reason: Option.getOrNull(Option.map(snapshot.at(Cancelled), ({ value }) => value.reason)),
    declined: Option.getOrNull(Option.map(snapshot.at(Failed), ({ error }) => error.reason)),
    armed,
    accepts:
      snapshot._tag === "Running"
        ? Command.literals.filter((name) =>
            name === "ChargeCard.Done" || name === "ChargeCard.Error" ? armed : events.includes(name),
          )
        : [],
  }
}

/** Plays every command from the first Snapshot, and keeps the reading before the last one. */
export function play(commands: readonly Command[]) {
  let run = start
  let before: Reading | null = null
  for (const command of commands) {
    before = read(run)
    run = Result.getOrThrow(steps[command](run))
  }
  const now = read(run)
  return { now, before, refused: before !== null && before.seq === now.seq }
}

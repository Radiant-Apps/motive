import { Retry, Rules, Simulator, State, Statechart, States, Violation } from "@radiantops/motive"
import { Cause, Effect, Option, Result, Schema } from "effect"
import { CardDeclined, ChargeCard, OrderChart } from "../../lessons/charts/orderChart.js"
import { Run } from "../../lessons/wave2c/lab.js"
import { order } from "./flight.js"

const payment = () => ({ orderId: order.orderId, cents: order.cents })
const paid = { receiptId: "rcpt-9" }
const ChargeRetry = Retry.make("ChargeRetry")

// Only the retry experiment adds a policy. A restart alone does not consume
// a retry, even with includeAttempt turned on.
const withRetry = retryExample()
function retryExample() {
  class Charging extends State.Atomic<Charging>()("Charging") {
    static rules = Rules.of<typeof Charging>()(this, ({ invoke, on }) => [
      invoke(ChargeCard, payment).retry(ChargeRetry),
      on(ChargeCard.Done),
      on(ChargeCard.Error),
    ])
  }
  return Statechart.make(Charging)
}

export function compareKeys(includeAttempt: boolean, retry: boolean) {
  const keys: string[] = []
  const binding = ChargeCard.of({
    includeAttempt,
    handler: ({ idempotencyKey, subject }) =>
      Effect.suspend(() => {
        keys.push(idempotencyKey)
        return retry && subject.attempt === 1
          ? Effect.fail(CardDeclined.make({ reason: "try again" }))
          : Effect.succeed(paid)
      }),
  })
  const run = new Run(retry ? withRetry : OrderChart)
  if (!retry) run.accept(run.sim.send(order))
  const registration = retry
    ? withRetry.registration({
        activities: { ChargeCard: binding },
        retries: { ChargeRetry: () => ({ times: 1 }) },
      })
    : OrderChart.registration({ activities: { ChargeCard: binding } })
  const committed = run.sim
  run.execute(run.frame.activities[0]!, registration)
  if (retry) {
    const waiting = run.frame.activities[0]!
    if (waiting.status !== "Retrying") throw new Error("Expected a scheduled retry")
    run.step({ ...waiting, _tag: "Retry" })
  } else {
    // Discard the reply. The replacement sees the last committed snapshot
    // before the handler returned, while our mock ledger retains the call.
    run.sim = Result.getOrThrow(committed.crash())
  }
  run.execute(run.frame.activities[0]!, registration)
  const distinct = new Set(keys).size
  const summary =
    keys.length + " calls · " + distinct + (distinct === 1 ? " distinct key" : " distinct keys")
  return { keys, distinct, summary }
}

export function coverage(guarded: boolean, fixed: boolean) {
  const rules = Rules.of<typeof Payment>()
  class Payment extends State.Compound<Payment>()("Payment") {
    static states = States.make(() => [Charging, Charged, Declined, CheckReceipt])
  }
  class Charging extends State.Atomic<Charging>()("Charging") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(ChargeCard, payment),
      guarded
        ? fixed
          ? on(ChargeCard.Done, ({ match }) =>
              match
                .when(
                  ({ event }) => event.value.receiptId.length > 0,
                  (then) => then(Charged),
                )
                .orElse((then) => then(CheckReceipt)),
            )
          : on(ChargeCard.Done, Charged).when(({ event }) => event.value.receiptId.length > 0)
        : on(ChargeCard.Done, Charged),
      ...(guarded || fixed ? [on(ChargeCard.Error, Declined)] : []),
    ])
  }
  class Charged extends State.Atomic<Charged>()("Charged") {}
  class Declined extends State.Atomic<Declined>()("Declined") {}
  class CheckReceipt extends State.Atomic<CheckReceipt>()("CheckReceipt") {}
  try {
    const chart = Statechart.make(Payment)
    const start = Effect.runSync(Simulator.make(chart))
    return Result.getOrThrow(
      guarded
        ? start.resolve(ChargeCard, { receiptId: "" })
        : start.reject(ChargeCard, Cause.fail(CardDeclined.make({ reason: "expired" }))),
    ).snapshot.configuration.at(-1)!
  } catch (error) {
    if (!(error instanceof Violation) || error._tag !== "WorkOutcomeNeedsHandler") throw error
    return error._tag
  }
}

const Update = Schema.TaggedStruct("Update", { cents: Schema.Int })
function comparison(reenter: boolean) {
  class Charging extends State.Atomic<Charging>()("Charging", {
    cents: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(order.cents))),
  }) {
    static rules = Rules.of<typeof Charging>()(this, ({ invoke, on }) => [
      invoke(ChargeCard, ({ state }) => ({ orderId: order.orderId, cents: state.cents })),
      on(Update).update(Charging, ({ event }) => ({ cents: event.cents })),
      reenter ? on(ChargeCard.Done, Charging).reenter() : on(ChargeCard.Done),
      on(ChargeCard.Error),
    ])
  }
  return Statechart.make(Charging, { accepts: [Update] })
}

const stay = comparison(false)
const restart = comparison(true)

export function compareCompletion(resolved: boolean) {
  return [stay, restart].map((chart) => {
    const start = Effect.runSync(Simulator.make(chart))
    const run = resolved ? Result.getOrThrow(start.resolve(ChargeCard, paid)) : start
    const current = run.snapshot.activities[0]
    return {
      count: run.snapshot.activities.length,
      ref: current && (current.ref === start.snapshot.activities[0]!.ref ? 1 : 2),
    }
  })
}

export function captureInput(updated: boolean, crashed: boolean) {
  const start = Effect.runSync(Simulator.make(stay))
  const edited = updated ? Result.getOrThrow(start.send(Update.make({ cents: 9900 }))) : start
  const { snapshot } = crashed ? Result.getOrThrow(edited.crash()) : edited
  return {
    cents: Option.getOrThrow(snapshot.at(stay.root)).cents,
    input: Schema.decodeUnknownSync(ChargeCard.spec.input)(snapshot.activities[0]!.input).cents,
  }
}

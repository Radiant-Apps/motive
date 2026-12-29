import { Simulator, StatechartEngine, type Snapshot } from "@radiantops/motive"
import type { Decision } from "@radiantops/motive/driver"
import { Cause, Deferred, Effect, Layer, Option, Queue, Result, Schema, Stream } from "effect"
import { OrderLive, PaymentGateway } from "../../lessons/charts/chargeGateway.js"
import {
  Cancel,
  CardDeclined,
  ChargeCard,
  Charged,
  Declined,
  Failed,
  OrderChart,
  RetryCharge,
  SubmitOrder,
} from "../../lessons/charts/orderChart.js"

export const order = SubmitOrder.make({ orderId: "ord-42", cents: 4900 })
export const outcomes = ["Approve", "Decline", "Throw defect", "Self-interrupt"] as const
export type Outcome = (typeof outcomes)[number]

const receipt = { receiptId: "rcpt-9" }
const failure = CardDeclined.make({ reason: "insufficient funds" })

function answer(choice: Outcome) {
  switch (choice) {
    case "Approve":
      return Effect.succeed(receipt)
    case "Decline":
      return Effect.fail(failure)
    case "Throw defect":
      return Effect.die(new Error("Gateway unavailable"))
    case "Self-interrupt":
      return Effect.interrupt
  }
}

export function describe(snapshot: Snapshot.Frame) {
  const charged = Option.getOrUndefined(snapshot.at(Charged))
  if (charged) return "ChargeCard.Done → Charged · " + charged.receiptId
  const declined = Option.getOrUndefined(snapshot.at(Declined))
  if (declined) return "ChargeCard.Error → Declined · " + declined.reason
  const failed = Option.getOrUndefined(snapshot.at(Failed))
  if (failed)
    return (
      "ChargeCard.Defect → Failed · " +
      (failed.interrupted ? "ActivityInterruptedWithoutCancellation" : "Gateway unavailable")
    )
  return snapshot.configuration.at(-1)!
}

export function simulate() {
  const start = Effect.runSync(Simulator.make(OrderChart))
  return Result.getOrThrow(start.send(order))
}

export function simulateStep(run: ReturnType<typeof simulate>, action: "crash" | "resolve" | "reject") {
  switch (action) {
    case "crash":
      // Fork the last commit with the delivery already started. crash() models
      // owner loss, which would also commit Begin before a manual outcome.
      return Effect.runSync(Simulator.fromSnapshot(OrderChart, run.snapshot))
    case "resolve":
      return Result.getOrThrow(run.resolve(ChargeCard, receipt))
    case "reject":
      return Result.getOrThrow(run.reject(ChargeCard, Cause.fail(failure)))
  }
}

// The gate always checks the actual retired ref against a fork of the live head.
export const deliverLate = Effect.fn("Order.deliverLate")(function* (head: Snapshot.Frame, ref: string) {
  const fork = yield* Simulator.fromSnapshot(OrderChart, head)
  const late = Result.getOrThrow(fork.resolve(ChargeCard, { receiptId: "rcpt-old" }, { ref }))
  const entry = late.trace.at(-1)!
  if (entry.outcome !== "Stale" || !entry.reason || late.snapshot.seq !== head.seq)
    return yield* Effect.die(new Error("Expected a retired charge"))
  return entry.reason
})

const charge = Effect.fn("Order.charge")(function* (number: number) {
  return {
    number,
    key: "",
    ref: "",
    open: false,
    progress: 0,
    opened: yield* Deferred.make<void>(),
    released: yield* Deferred.make<void>(),
    reply: yield* Deferred.make<Outcome>(),
  }
})
type Charge = Effect.Success<ReturnType<typeof charge>>
type Commit = {
  readonly snapshot: Snapshot.Frame
  readonly plan: Decision["plan"]
  readonly encoded: unknown
  readonly action: string
  readonly work: Charge | undefined
  readonly replay: boolean
}

export class Flight extends Schema.Class<Flight, { readonly brand: unique symbol }>("OrderFlight")({}) {
  commits: Commit[] = []
  selected: number | undefined
  choice: Outcome = "Approve"
  paused = false
  busy = false
  problem = false
  retired: Charge | undefined
  stale: "NotArmed" | "Superseded" | undefined
  deliveries = 0
  send: ((command: string) => void) | undefined
  get head() {
    return this.commits.at(-1)
  }
  get active() {
    return this.head?.work
  }
  get shown() {
    return this.selected === undefined ? this.head : this.commits[this.selected]
  }
}

const address = [OrderChart.name, "order-42"] as const

// The Layer, command queue and outstanding payment share the component's
// scope. Switching runs or leaving the lesson interrupts the whole scope.
export const recordFlight = Effect.fn("Order.record")(function* (flight: Flight, draw: () => void) {
  const controls = yield* Queue.bounded<string>(8)
  const send = (command: string) => {
    Queue.offerUnsafe(controls, command)
  }
  let next: Charge
  let serial = 0
  const gateway = Layer.succeed(PaymentGateway, {
    charge: ({ idempotencyKey }) =>
      Effect.gen(function* () {
        const work = next
        yield* Effect.acquireRelease(
          Effect.gen(function* () {
            work.key = idempotencyKey
            work.open = true
            yield* Deferred.succeed(work.opened, undefined)
          }),
          () =>
            Effect.gen(function* () {
              work.open = false
              yield* Deferred.succeed(work.released, undefined)
            }),
        )
        // The delay belongs to the local gateway. Pausing never suspends the
        // engine mailbox, so Cancel can still interrupt a waiting handler.
        yield* Effect.forkScoped(
          Effect.gen(function* () {
            while (work.progress < 100) {
              yield* Effect.sleep(100)
              if (flight.paused || flight.selected !== undefined || flight.busy) continue
              work.progress++
              draw()
            }
            send("finish-" + work.number)
          }),
        )
        return yield* answer(yield* Deferred.await(work.reply))
      }).pipe(Effect.scoped),
  })
  const program = Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    yield* engine.start(...address)
    const record = Effect.fn("Order.commit")(function* (
      snapshot: Snapshot.Frame,
      plan: Decision["plan"],
      action: string,
      replay = false,
    ) {
      const row = (yield* engine.timeline(...address, { fromSeq: snapshot.seq, limit: 1 })).entries[0]!
      const ref = snapshot.activities[0]?.ref
      const work = ref ? next : undefined
      if (work) {
        work.ref = ref!
        yield* Deferred.await(work.opened)
      }
      flight.commits.push({ snapshot, plan, action, work, replay, encoded: row.snapshot })
      flight.selected = undefined
      flight.stale = undefined
    })
    yield* record(yield* engine.snapshot(...address), [], "Initial")
    flight.send = send
    draw()
    while (true) {
      const id = yield* Queue.take(controls)
      const active = flight.active
      const before = flight.head!.snapshot
      const retired = flight.retired
      flight.busy = true
      if (id === "late" && retired) {
        flight.stale = yield* deliverLate(before, retired.ref)
        flight.deliveries++
      } else if (active && (id === "finish" || id === "finish-" + active.number)) {
        active.progress = 100
        yield* Deferred.succeed(active.reply, flight.choice)
        const change = yield* engine
          .changes(...address, { after: { seq: before.seq } })
          .pipe(Stream.runHead)
        const { snapshot } = Option.getOrThrow(change)
        // Activity completions have no external send acknowledgement. Rebuild
        // only their plan from the preceding snapshot, and label it as such.
        const fork = yield* Simulator.fromSnapshot(OrderChart, before)
        const step = Result.getOrThrow(
          snapshot.configuration.includes("Charged")
            ? fork.resolve(ChargeCard, receipt)
            : snapshot.configuration.includes("Declined")
              ? fork.reject(ChargeCard, Cause.fail(failure))
              : fork.reject(
                  ChargeCard,
                  Option.getOrThrow(snapshot.at(Failed)).interrupted
                    ? Cause.interrupt()
                    : Cause.die(new Error("Gateway unavailable")),
                ),
        ).trace.at(-1)!.step!
        yield* record(snapshot, step.plan, describe(snapshot).split(" → ")[0]!, true)
      } else if (id === "submit" || id === "cancel" || id === "retry") {
        if (id !== "cancel") next = yield* charge(++serial)
        const event = id === "cancel" ? Cancel.make({}) : id === "retry" ? RetryCharge.make({}) : order
        const ack = yield* engine.send(...address, event)
        if (ack.outcome === "Handled" && "result" in ack) {
          if (active) {
            yield* Deferred.await(active.released)
            flight.retired = active
          }
          yield* record(ack.result.snapshot, ack.result.plan, event._tag)
        }
      }
      flight.busy = false
      draw()
    }
  })
  return yield* program.pipe(Effect.provide(OrderLive.pipe(Layer.provide(gateway))))
})

export const runLive = Effect.fn("Order.gateway")(function* (choice: Outcome) {
  const PaymentGatewayLive = Layer.succeed(PaymentGateway, { charge: () => answer(choice) })
  const step = Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    yield* engine.start(...address)
    const ack = yield* engine.send(...address, order)
    if (ack.outcome !== "Handled") return yield* Effect.die(new Error("Order refused"))
    const change = yield* engine
      .changes(...address, { after: { seq: ack.position.seq } })
      .pipe(Stream.runHead)
    return describe(Option.getOrThrow(change).snapshot)
  })
  return yield* step.pipe(Effect.provide(OrderLive.pipe(Layer.provide(PaymentGatewayLive))))
})

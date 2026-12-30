import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Layer, Schema } from "effect"
import * as plain from "../../lessons/wave2b/charts/emit01.js"
import { Approve, OrderChart, ReceiptRequested } from "../../lessons/wave2b/charts/emit02.js"
import { send, start } from "../../lessons/wave2b/trials.js"

function listeningOrder(action: "emit" | "raise") {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Pending, Approved, ReceiptLogged])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = rules(this, ({ on }) => [
      action === "emit"
        ? on(Approve, Approved).emit(ReceiptRequested, ({ event }) => ({ orderId: event.orderId }))
        : on(Approve, Approved).raise(ReceiptRequested, ({ event }) => ({ orderId: event.orderId })),
    ])
  }
  class Approved extends State.Atomic<Approved>()("Approved") {
    static rules = rules(this, ({ on }) => [on(ReceiptRequested, ReceiptLogged)])
  }
  class ReceiptLogged extends State.Atomic<ReceiptLogged>()("ReceiptLogged") {}

  return Statechart.make(Order, { accepts: [Approve, ReceiptRequested] })
}

type Mode = "plain" | "outward" | "emit" | "raise"
const charts: Record<Mode, Statechart.AnyStatechart> = {
  plain: plain.OrderChart,
  outward: OrderChart,
  emit: listeningOrder("emit"),
  raise: listeningOrder("raise"),
}

export function simulate(mode: Mode, orderId: string) {
  const event = mode === "plain" ? plain.Approve : Approve
  const { snapshot, trace } = send(start(charts[mode]), event.make({ orderId }))
  const decision = trace.at(-1)!.step!
  return {
    state: snapshot.configuration.at(-1)!,
    committed: decision.committed,
    microsteps: decision.microsteps,
    entries: decision.trace!.flatMap(({ entries }) => entries.map((i) => snapshot.program.nodes[i]!.tag)),
    emits: decision.plan
      .filter((item) => item._tag === "Emit")
      .map(({ _tag, event, origin }) => ({ _tag, event, phase: origin.phase })),
  }
}

export const validId = Schema.is(Statechart.RootInstanceId)

// The first delivery crosses the same hydration boundary as the controls.
export const Envelope = Schema.Struct({
  event: ReceiptRequested,
  stamp: Schema.Struct({ seq: Schema.Int, actionIndex: Schema.Int }),
  idempotencyKey: Schema.String,
  redelivery: Schema.Literals(["fresh", "reclaimed", "redriven"]),
  origin: Schema.Unknown,
  provenance: Schema.Unknown,
})
type Envelope = typeof Envelope.Type

// Keep the entire handler argument, including origin and provenance. Replays
// below change only redelivery. No outbox reclamation runs in the browser.
export function approve(orderId: string, bound: boolean) {
  return Effect.runSync(
    Effect.gen(function* () {
      const delivered = yield* Deferred.make<Envelope>()
      const registration = bound
        ? OrderChart.toLayer({
            emits: {
              ReceiptRequested: (envelope) => Effect.asVoid(Deferred.succeed(delivered, envelope)),
            },
          })
        : OrderChart.toLayer()
      const live = registration.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
      return yield* Effect.gen(function* () {
        const order = (yield* OrderChart.client)(Statechart.id(orderId))
        yield* order.start()
        yield* order.send.Approve({ orderId })
        const delivery = bound ? yield* Deferred.await(delivered) : undefined
        const snapshot = yield* order.snapshot
        return { state: snapshot.configuration.at(-1)!, delivery }
      }).pipe(Effect.provide(live), Effect.scoped)
    }),
  )
}

export function replay(original: Envelope, redelivery: "reclaimed" | "redriven"): Envelope {
  return { ...original, redelivery }
}

// Compare the two receivers against exactly the same sequence of calls.
export function receive(calls: readonly Envelope[], deduplicate: boolean) {
  const seen = new Set<string>()
  return calls.map(({ event, idempotencyKey, redelivery }) => {
    const repeated = seen.has(idempotencyKey)
    seen.add(idempotencyKey)
    const issued = !repeated || !deduplicate
    return { orderId: event.orderId, redelivery, idempotencyKey, repeated, issued }
  })
}

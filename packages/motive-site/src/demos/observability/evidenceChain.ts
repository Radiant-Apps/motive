import {
  Provenance,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import {
  Engine,
  Identity,
  Inspection,
  ResourceProtocol,
  evidence,
  type Intent,
} from "@radiantops/motive/driver"
import { Cause, Deferred, Effect, Layer, Result, Schema } from "effect"

const ConfirmReceipt = Schema.TaggedStruct("ConfirmReceipt", {})
const Authorize = Schema.TaggedStruct("Authorize", { orderId: Schema.String })
const WebhookRequested = Schema.TaggedStruct("WebhookRequested", { orderId: Schema.String })

const receiptRules = Rules.of<typeof Receipt>()
class Receipt extends State.Compound<Receipt>()("Receipt", { orderId: Schema.String }) {
  static states = States.make(() => [Writing, Issued])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = receiptRules(this, ({ on }) => [on(ConfirmReceipt, Issued)])
}
class Issued extends State.Done<Issued>()("Issued") {}
const ReceiptChart = Statechart.make(Receipt, {
  accepts: ConfirmReceipt,
  input: Schema.Struct({ orderId: Schema.String }),
  init: ({ input }) => [new Receipt(input)],
})

const SlaTimer = Timer.relative("SlaTimer")
const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Draft, Fulfilling, Escalated])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Authorize, Fulfilling, ({ event }) => ({ orderId: event.orderId })).emit(
      WebhookRequested,
      ({ event }) => ({ orderId: event.orderId }),
    ),
  ])
}
class Fulfilling extends State.Atomic<Fulfilling>()("Fulfilling", { orderId: Schema.String }) {
  static rules = rules(this, ({ spawn, arm, on }) => [
    spawn(ReceiptChart, ({ state }) => ({ orderId: state.orderId })),
    arm(SlaTimer),
    on(ReceiptChart.Done),
    on(SlaTimer.Done, Escalated),
  ])
}
class Escalated extends State.Done<Escalated>()("Escalated") {}
const OrderChart = Statechart.make(Order, { accepts: Authorize })

const orderId = Statechart.id("ord-42")
const duration = "15 millis"
export const exampleDefect = "secret-webhook-bearer-token"
const RequestContext = Schema.Struct({ requestId: Schema.String, tenant: Schema.String })
const Route = Schema.Struct({ route: Schema.String })
function correlated<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Provenance.annotateCorrelation(Route, { route: "/orders/authorize" }),
    Provenance.withCorrelation(RequestContext, { requestId: "req-84f", tenant: "acme" }),
  )
}

const owner = Inspection.Target
const stamp = Schema.Struct({ seq: Schema.Int, actionIndex: Schema.Int })
const intent = Inspection.Provenance.cases.CommittedIntent
const admission = Inspection.Provenance.cases.ExternalAdmission
const Attempt = Schema.Struct({
  event: WebhookRequested,
  stamp,
  origin: Schema.Struct({
    ancestry: Schema.Array(owner),
    phase: Schema.Literal("transition"),
    statePath: Schema.String,
    microstep: Schema.Int,
  }),
  idempotencyKey: Schema.String,
  redelivery: Schema.Literals(["fresh", "reclaimed", "redriven"]),
  provenance: intent,
  duplicate: Schema.Boolean,
  lost: Schema.Boolean,
})
export const Chain = Schema.Struct({
  parent: Schema.Struct({ seq: Schema.Int, provenance: admission, from: Schema.String, to: Schema.String }),
  child: Schema.Struct({ seq: Schema.Int, provenance: intent, id: Schema.String }),
  timer: Schema.Struct({
    seq: Schema.Int,
    provenance: intent,
    status: Schema.String,
    state: Schema.String,
  }),
  attempts: Schema.Array(Attempt),
  accepted: Schema.Int,
  acceptedOnAttempt: Schema.Int,
  duplicatesIgnored: Schema.Int,
  redacted: Engine.Evidence,
})
export type Chain = typeof Chain.Type

export function correlation(attempt: typeof Attempt.Type, restart: boolean) {
  const original = attempt.provenance
  const record = restart
    ? Schema.decodeSync(Schema.fromJsonString(intent))(JSON.stringify(original))
    : original
  return Provenance.correlationOf(record)
}

type Delivery = Pick<typeof Attempt.Type, "event" | "stamp" | "idempotencyKey" | "redelivery"> & {
  readonly origin: Extract<Intent, { _tag: "Emit" }>["origin"] | { readonly phase: "legacy" }
  readonly provenance: Engine.Provenance
}

// Each run owns a receiver. Record the write before deciding whether its reply gets through.
function receiver(dropFirstAck: boolean) {
  const ledger = new Map<string, { acceptedOnAttempt: number; duplicatesIgnored: number }>()
  const attempts: Array<typeof Attempt.Type> = []
  return {
    receive({ event, origin, stamp, idempotencyKey, redelivery, provenance }: Delivery) {
      if (origin.phase !== "transition" || provenance._tag !== "CommittedIntent")
        throw new Error("Expected a committed transition emit")
      const prior = ledger.get(idempotencyKey)
      if (prior) prior.duplicatesIgnored++
      else ledger.set(idempotencyKey, { acceptedOnAttempt: attempts.length + 1, duplicatesIgnored: 0 })
      const lost = dropFirstAck && attempts.length === 0
      attempts.push({
        event,
        origin: { ...origin, phase: origin.phase },
        stamp,
        idempotencyKey,
        redelivery,
        provenance,
        duplicate: !!prior,
        lost,
      })
      return lost
    },
    result() {
      const first = ledger.get(attempts[0]!.idempotencyKey)!
      return {
        attempts,
        accepted: ledger.size,
        ...first,
        redacted: evidence(Cause.die(exampleDefect)),
      }
    },
  }
}

// The simulator produces a plan, not deliveries. Preview the receiver against that
// plan, using the same commit identity as Memory. A live run replaces every row.
export function initialEvidenceChain(): Chain {
  return Effect.runSync(
    correlated(
      Effect.gen(function* () {
        const start = yield* Simulator.make(OrderChart, { name: orderId, timers: { SlaTimer: duration } })
        const sent = Result.getOrThrow(start.send(Authorize.make({ orderId })))
        const { plan, snapshot } = sent.trace.at(-1)!.step!
        const { chartName, instanceId, seq } = snapshot
        const owner = { chartName, instanceId }
        const provenance = Provenance.attachCorrelation(
          {
            _tag: "ExternalAdmission" as const,
            admissionId: JSON.stringify([chartName, instanceId, seq]),
          },
          yield* Provenance.CurrentCorrelation,
        )
        const at = (actionIndex: number) =>
          Provenance.inheritCorrelation(
            {
              _tag: "CommittedIntent" as const,
              owner,
              seq,
              actionIndex,
            },
            provenance,
          )
        const startIndex = (ref: string) =>
          plan.findIndex((i) => i._tag === "Start" && i.member.ref === ref)
        const child = snapshot.children[0]!
        const id = Identity.child(child)
        const receipt = yield* Simulator.make(ReceiptChart, { name: id, input: { orderId } })
        const terminal = Result.getOrThrow(sent.advance(duration)).snapshot
        const emit = plan.find((i) => i._tag === "Emit")!
        const index = plan.indexOf(emit)
        const stamp = ResourceProtocol.commit(owner, seq, index)
        const duty = {
          stamp,
          idempotencyKey: Identity.digest(stamp.id),
          origin: emit.origin,
          provenance: at(index),
          event: yield* Schema.decodeUnknownEffect(WebhookRequested)(emit.event),
        }
        const sink = receiver(true)
        if (sink.receive({ ...duty, redelivery: "fresh" }))
          sink.receive({ ...duty, redelivery: "reclaimed" })
        return {
          parent: {
            seq,
            provenance,
            from: start.snapshot.configuration.at(-1)!,
            to: snapshot.configuration.at(-1)!,
          },
          child: { id, seq: receipt.snapshot.seq, provenance: at(startIndex(child.ref)) },
          timer: {
            seq: terminal.seq,
            provenance: at(startIndex(snapshot.timers[0]!.ref)),
            status: terminal._tag,
            state: terminal.configuration.at(-1)!,
          },
          ...sink.result(),
        }
      }),
    ),
  )
}

const leaf = Schema.decodeUnknownSync(Schema.Array(Schema.String))
export function runEvidenceChain({ dropFirstAck }: { readonly dropFirstAck: boolean }) {
  return Effect.gen(function* () {
    const sink = receiver(dropFirstAck)
    const acknowledged = yield* Deferred.make<void>()
    const live = Layer.merge(
      ReceiptChart.toLayer(),
      OrderChart.toLayer(
        {
          timers: { SlaTimer: () => duration },
          emits: {
            WebhookRequested: (delivery) =>
              Effect.suspend(() =>
                sink.receive(delivery)
                  ? Effect.die(new Error("HTTP ack lost after receiver commit"))
                  : Effect.asVoid(Deferred.succeed(acknowledged, undefined)),
              ),
          },
        },
        { redelivery: { maxAttempts: 2, schedule: () => 0 } },
      ),
    ).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

    return yield* Effect.gen(function* () {
      const client = (yield* OrderChart.client)(orderId)
      yield* client.start()
      yield* correlated(client.send.Authorize({ orderId }))
      const receipt = yield* client.child(ReceiptChart)
      const birth = (yield* receipt.timeline()).entries[0]!
      const terminal = yield* client.awaitTerminal
      // The terminal snapshot alone says nothing about the receiver.
      yield* Deferred.await(acknowledged)
      const [draft, parent, timer] = (yield* client.timeline({ fromSeq: 1, limit: 10 })).entries
      if (
        !draft ||
        parent?.provenance._tag !== "ExternalAdmission" ||
        birth.provenance._tag !== "CommittedIntent" ||
        timer?.provenance._tag !== "CommittedIntent"
      )
        return yield* Effect.die(new Error("Missing order evidence"))
      const chain: Chain = {
        parent: {
          seq: parent.seq,
          provenance: parent.provenance,
          from: leaf(draft.snapshot.configuration).at(-1)!,
          to: leaf(parent.snapshot.configuration).at(-1)!,
        },
        child: { id: receipt.id, seq: birth.seq, provenance: birth.provenance },
        timer: {
          seq: timer.seq,
          provenance: timer.provenance,
          status: terminal._tag,
          state: terminal.configuration.at(-1)!,
        },
        ...sink.result(),
      }
      return chain
    }).pipe(Effect.provide(live))
  }).pipe(Effect.scoped, Effect.timeout("5 seconds"))
}

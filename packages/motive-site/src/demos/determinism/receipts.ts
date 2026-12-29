import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity, makeMemory, ResourceProtocol } from "@radiantops/motive/driver"
import { Clock, Effect, PrimaryKey, Result, Schema } from "effect"

class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
  request: Schema.NonEmptyString,
  revision: Schema.Int,
  tags: Schema.Array(Schema.String),
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}

const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [on(events.Approve, Approved)])
  }
  class Approved extends State.Atomic<Approved>()("Approved") {}
  return Review
})
class ReviewDesk extends State.Parallel<ReviewDesk>()("ReviewDesk") {
  static states = States.make(() => [Legal, Editorial])
}
class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
const chart = Statechart.make(ReviewDesk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve],
  input: Schema.Struct({ ticketId: Schema.String, tags: Schema.Array(Schema.String) }),
})
const id = Statechart.id("desk-42")
const tags = ["urgent", "billing"]
const ticketId = "42"
const request = "signoff-7"
const legal = { _tag: "Legal/Approve", request, revision: 4, tags }
const editorial = { ...legal, _tag: "Editorial/Approve" }
const inputs = {
  start: { ticketId, tags },
  reorder: { tags, ticketId },
  swap: { ticketId, tags: [...tags].reverse() },
}
const commands = {
  legal,
  replay: { tags, revision: legal.revision, request, _tag: legal._tag },
  edit: { ...legal, revision: 5 },
  editorial,
}
export type Birth = keyof typeof inputs
export type Action = keyof typeof commands | "advance"
const lifetime = 60_000

// No baseline on first use. A tombstone retains no digest to compare.
function describe(raw: unknown, baseline?: string | null) {
  const canonical = ResourceProtocol.canonical(raw)
  const digest = Identity.digest(canonical)
  const comparison =
    baseline === undefined
      ? "ORIGINAL"
      : baseline === null
        ? "TOMBSTONED"
        : digest === baseline
          ? "MATCH"
          : "DIFF"
  return { raw: JSON.stringify(raw), canonical, digest, baseline, comparison } as const
}

// Rebuild just the committed sends and the clock jump. Even after hundreds
// of retries, the UI retains only one send and one clock jump per slot.
export function runReceipts(birth: Birth, actions: readonly Action[] = []) {
  let now = 0
  const nanos = () => BigInt(now) * 1_000_000n
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.never,
  }
  return Effect.runSync(
    Effect.gen(function* () {
      const engine = makeMemory(yield* Effect.scope, { receiptLifetimeMillis: lifetime })
      yield* engine.register(yield* chart.registration())
      const start = (input: typeof inputs.start) =>
        engine.start(chart.name, id, Engine.StartInput.make({ input }))
      if (birth !== "start") yield* start(inputs.start)
      const started = yield* Effect.result(start(inputs[birth]))
      const outcome = Result.isSuccess(started) ? started.success.outcome : started.failure._tag
      const committed: Action[] = []
      const sent = new Map<string, typeof legal>()
      const send = (raw: typeof legal) => Effect.result(engine.send(chart.name, id, raw))
      function* apply(action: keyof typeof commands) {
        const raw = commands[action]
        const answer = yield* send(raw)
        if (Result.isFailure(answer))
          return { raw, outcome: answer.failure._tag, position: undefined, replay: false }
        const ack = answer.success
        if (ack.outcome !== "Handled")
          return { raw, outcome: ack.outcome, position: undefined, replay: false }
        const replay = "contentDigest" in ack
        if (!replay) {
          committed.push(action)
          sent.set(raw._tag, raw)
        }
        return { raw, outcome: ack.outcome, position: ack.position.seq, replay }
      }
      let last
      for (const action of actions) {
        if (action === "advance") {
          now += 61_000
          committed.push(action)
          last = undefined
        } else last = yield* apply(action)
      }
      // The first acknowledgement is a StepAck. Read each occupied slot
      // with its exact event to obtain the actual CommandReceipt or expiry.
      const ledger = yield* Effect.forEach([legal, editorial], (original) =>
        Effect.gen(function* () {
          const raw = sent.get(original._tag)
          const slot = { address: original._tag, key: original.request }
          if (!raw) return { ...slot, status: "Empty" as const }
          const answer = yield* send(raw)
          if (Result.isFailure(answer)) {
            if (answer.failure._tag !== "ReceiptExpired") return yield* answer.failure
            return { ...slot, status: "Tombstoned" as const }
          }
          if (!("contentDigest" in answer.success)) throw new Error("Expected a retained receipt")
          return { ...slot, status: "Live" as const, receipt: answer.success }
        }),
      )
      const snapshot = yield* engine.snapshot(chart.name, id)
      const event = last?.raw
      const slot = ledger.find((entry) => entry.address === event?._tag && entry.key === event.request)
      const baseline =
        slot?.status === "Tombstoned"
          ? null
          : slot?.status === "Live" && (last?.replay || last?.outcome === "Conflict")
            ? slot.receipt.contentDigest
            : undefined
      return {
        birth: {
          outcome,
          payload: describe(
            inputs[birth],
            birth === "start" ? undefined : Identity.digest(ResourceProtocol.canonical(inputs.start)),
          ),
        },
        now,
        committed,
        last: last && { ...last, payload: describe(last.raw, baseline) },
        ledger,
        seq: snapshot.seq,
        leaves: snapshot.configuration.filter((path) => path.includes(".")),
      }
    }).pipe(Effect.scoped, Effect.provideService(Clock.Clock, clock)),
  )
}

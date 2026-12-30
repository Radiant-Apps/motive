import { Rules, Runtime, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Cause, Deferred, Effect, Option, Schedule, Schema, Stream } from "effect"
import {
  Halted,
  NeedsManualReview,
  OrderReviewChart,
  ReviewOrder,
  ReviewUnavailable,
} from "./orderReview.js"

export const Outcome = Schema.Literals(["fail", "die", "mixed", "reverse", "interrupt", "never"])
export const Listener = Schema.Literals(["exact", "scope", "unhandled"])
const message = "Risk service unavailable"
const unavailable = () => Effect.fail(new ReviewUnavailable({ code: "UPSTREAM_503", message }))
const crash = () => Effect.die(new Error(message))
const eventTag = Schema.decodeUnknownSync(Schema.Struct({ _tag: Schema.String }))
let serial = 0
const instance = () => Statechart.id("order-" + ++serial)

export function openReview(outcome: typeof Outcome.Type) {
  return Effect.gen(function* () {
    const attempts: number[] = []
    const started = yield* Deferred.make<void>()
    const stopped = yield* Deferred.make<void>()
    const handler = ReviewOrder.of(({ input }) =>
      Effect.gen(function* () {
        attempts.push(yield* Runtime.CurrentAttempt)
        switch (outcome) {
          case "fail":
            return yield* unavailable()
          case "die":
            return yield* crash()
          case "mixed":
          case "reverse": {
            const fail = Cause.makeFailReason(
              new ReviewUnavailable({
                code: "TIMEOUT",
                message: "Timed out screening " + input.orderId,
              }),
            )
            const die = Cause.makeDieReason(new TypeError("Failed to close HTTP response body"))
            return yield* Effect.failCause(
              Cause.fromReasons(outcome === "mixed" ? [fail, die] : [die, fail]),
            )
          }
          case "interrupt":
            return yield* Effect.interrupt
          case "never":
            return yield* Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            )
        }
      }),
    )
    yield* OrderReviewChart.register({
      activities: { ReviewOrder: handler },
      retries: { ReviewBackoff: () => ({ times: 2, schedule: Schedule.spaced("20 millis") }) },
    })
    const client = (yield* OrderReviewChart.client)(instance())
    yield* client.start({ orderId: "ORD-42" })
    const read = Effect.gen(function* () {
      const frame = yield* client.snapshot
      const { entries } = yield* client.timeline({ fromSeq: 1, limit: 10 })
      return {
        attempts: [...attempts],
        state: frame.configuration.at(-1)!,
        activities: frame.activities.length,
        failure: Option.getOrUndefined(frame.at(NeedsManualReview)),
        halted: Option.getOrUndefined(frame.at(Halted)),
        timeline: entries.map(({ seq, event }) => ({ seq, event: eventTag(event)._tag })),
      }
    })
    if (outcome === "never") {
      yield* Deferred.await(started)
      return {
        reading: yield* read,
        cancel: Effect.gen(function* () {
          yield* client.send.CancelReview()
          yield* Deferred.await(stopped)
          return yield* read
        }),
      }
    }
    yield* client.changes.pipe(
      Stream.filter((snapshot) => !snapshot.activities.length),
      Stream.runHead,
    )
    return { reading: yield* read }
  }).pipe(Effect.timeout("5 seconds"))
}
export type ReviewReading = Effect.Success<ReturnType<typeof openReview>>["reading"]

function supervised(listener: typeof Listener.Type) {
  const rules = Rules.of<typeof OrderReview>()
  class OrderReview extends State.Compound<OrderReview>()("OrderReview") {
    static states = States.make(() => [Checking, Approved, NeedsManualReview, Halted, Degraded])
    static rules = rules(this, ({ on }) => {
      const done = on(ReviewOrder.Done, Approved)
      return listener === "scope"
        ? ([
            done,
            on(State.defect(OrderReview), Degraded, ({ event }) => ({ origin: event.incident.origin })),
          ] as const)
        : ([done] as const)
    })
  }
  class Checking extends State.Atomic<Checking>()("Checking") {
    static rules = rules(this, ({ invoke, on }) => {
      const mounts = [
        invoke(ReviewOrder, () => ({ orderId: "ORD-42" })),
        on(ReviewOrder.Error, NeedsManualReview),
      ] as const
      return listener === "exact"
        ? ([
            ...mounts,
            on(ReviewOrder.Defect, Halted, ({ event }) => ({ origin: event.incident.origin })),
          ] as const)
        : mounts
    })
  }
  class Approved extends State.Atomic<Approved>()("Approved") {}
  class NeedsManualReview extends State.Atomic<NeedsManualReview>()("NeedsManualReview") {}
  class Halted extends State.Atomic<Halted>()("Halted", { origin: Schema.String }) {}
  class Degraded extends State.Atomic<Degraded>()("Degraded", { origin: Schema.String }) {}
  return { chart: Statechart.make(OrderReview), Halted, Degraded }
}

const variants = {
  exact: supervised("exact"),
  scope: supervised("scope"),
  unhandled: supervised("unhandled"),
}

export function chartFor(listener: typeof Listener.Type): Statechart.AnyStatechart {
  return variants[listener].chart
}

const saved = Schema.decodeUnknownSync(
  Schema.Struct({ configuration: Schema.NonEmptyArray(Schema.String) }),
)

export function triggerDefect(listener: typeof Listener.Type) {
  return Effect.gen(function* () {
    const { chart, Halted, Degraded } = variants[listener]
    const ops = yield* StatechartEngine.StatechartOps
    yield* chart.register({ activities: { ReviewOrder: ReviewOrder.of(crash) } })
    const client = (yield* chart.client)(instance())
    yield* client.start()
    // Parking leaves the diary at the previous commit. A changes stream alone
    // would wait forever, so observe either a state exit or a fenced read.
    const snapshot = yield* client.snapshot.pipe(
      Effect.catchTag("InstanceParked", (error) => Effect.succeed(error)),
      Effect.repeat({
        until: (result) => result._tag === "InstanceParked" || !result.activities.length,
        schedule: Schedule.spaced("1 millis"),
      }),
    )
    const parked = yield* ops.listParked("OrderReview")
    const { entries } = yield* client.timeline()
    const first = entries[0]!
    const last = entries.at(-1)!
    return {
      start: { state: saved(first.snapshot).configuration.at(-1)!, seq: first.seq },
      state: saved(last.snapshot).configuration.at(-1)!,
      seq: last.seq,
      snapshot: snapshot._tag,
      incidentId: snapshot._tag === "InstanceParked" ? snapshot.incidentId : undefined,
      activities: snapshot._tag === "InstanceParked" ? undefined : snapshot.activities.length,
      origin:
        snapshot._tag === "InstanceParked"
          ? undefined
          : (Option.getOrUndefined(snapshot.at(Halted))?.origin ??
            Option.getOrUndefined(snapshot.at(Degraded))?.origin),
      parked,
    }
  }).pipe(Effect.timeout("5 seconds"))
}
export type SupervisionReading = Effect.Success<ReturnType<typeof triggerDefect>>

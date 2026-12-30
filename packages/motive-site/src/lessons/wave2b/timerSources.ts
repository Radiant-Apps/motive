export const holdChart = `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {
  orderId: Schema.NonEmptyString,
})
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const Release = Schema.TaggedStruct("Release", {})

export const HoldExpiry = Timer.relative("HoldExpiry")

const rules = Rules.of<typeof Hold>()

export class Hold extends State.Compound<Hold>()("Hold") {
  static states = States.make(() => [Available, Held, Confirmed, Expired])
}

export class Available extends State.Atomic<Available>()("Available") {
  static rules = rules(this, ({ on }) => [
    on(Reserve, Held, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export class Held extends State.Atomic<Held>()("Held", {
  orderId: Schema.String,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(HoldExpiry),
    on(Confirm, Confirmed, ({ state }) => ({ orderId: state.orderId })),
    on(Release, Available),
    on(HoldExpiry.Done, Expired, ({ state }) => ({
      lastOrderId: state.orderId,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", {
  orderId: Schema.String,
}) {}

export class Expired extends State.Atomic<Expired>()("Expired", {
  lastOrderId: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [
    on(Reserve, Held, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export const HoldChart = Statechart.make(Hold, {
  accepts: [Reserve, Confirm, Release],
})`

export const holdWithCutoff = `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {
  orderId: Schema.NonEmptyString,
})
export const Confirm = Schema.TaggedStruct("Confirm", {})

export const HoldExpiry = Timer.relative("HoldExpiry")
export const WindowCutoff = Timer.absolute("WindowCutoff")

const rules = Rules.of<typeof Hold>()

export class Hold extends State.Compound<Hold>()("Hold") {
  static states = States.make(() => [Available, Held, Confirmed, Expired])
}

export class Available extends State.Atomic<Available>()("Available") {
  static rules = rules(this, ({ on }) => [
    on(Reserve, Held, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export class Held extends State.Atomic<Held>()("Held", {
  orderId: Schema.String,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(HoldExpiry),
    arm(WindowCutoff),
    on(Confirm, Confirmed, ({ state }) => ({ orderId: state.orderId })),
    on(HoldExpiry.Done, Expired, ({ state }) => ({
      orderId: state.orderId,
      reason: "hold-timeout" as const,
    })),
    on(WindowCutoff.Done, Expired, ({ state }) => ({
      orderId: state.orderId,
      reason: "window-cutoff" as const,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", {
  orderId: Schema.String,
}) {}

export class Expired extends State.Atomic<Expired>()("Expired", {
  orderId: Schema.String,
  reason: Schema.Literals(["hold-timeout", "window-cutoff"]),
}) {}

export const HoldWithCutoffChart = Statechart.make(Hold, {
  accepts: [Reserve, Confirm],
})`

export const graceNotice = `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {
  orderId: Schema.NonEmptyString,
})
export const Confirm = Schema.TaggedStruct("Confirm", {})

export const GraceNotice = Timer.relative("GraceNotice")
export const HoldExpiry = Timer.relative("HoldExpiry")

const rules = Rules.of<typeof Hold>()

export class Hold extends State.Compound<Hold>()("Hold") {
  static states = States.make(() => [Available, Held, Confirmed, Expired])
}

export class Available extends State.Atomic<Available>()("Available") {
  static rules = rules(this, ({ on }) => [
    on(Reserve, Held, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export class Held extends State.Atomic<Held>()("Held", {
  orderId: Schema.String,
  warned: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(GraceNotice),
    arm(HoldExpiry),
    on(GraceNotice.Done).update(Held, () => ({ warned: true })),
    on(Confirm, Confirmed, ({ state }) => ({ orderId: state.orderId })),
    on(HoldExpiry.Done, Expired, ({ state }) => ({
      lastOrderId: state.orderId,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", {
  orderId: Schema.String,
}) {}

export class Expired extends State.Atomic<Expired>()("Expired", {
  lastOrderId: Schema.String,
}) {}

export const HoldWithNoticeChart = Statechart.make(Hold, {
  accepts: [Reserve, Confirm],
})`

export const staleRefs = `import { Simulator } from "@radiantops/motive"
import { Duration, Effect, Result } from "effect"
import { Confirm, HoldChart, HoldExpiry, Release, Reserve } from "./holdChart.js"

const booted = Effect.runSync(
  Simulator.make(HoldChart, {
    timers: { HoldExpiry: Duration.minutes(15) },
  }),
)

const firstHold = Result.getOrThrow(
  booted.send(Reserve.make({ orderId: "ord-402" })),
)
const firstRef = firstHold.snapshot.timers[0]!.ref

// Case 1: buyer confirms early, leaving Held. No HoldExpiry is armed now.
const confirmed = Result.getOrThrow(firstHold.send(Confirm.make({})))
const afterConfirm = Result.getOrThrow(
  confirmed.fireTimer(HoldExpiry, { ref: firstRef }),
)
// afterConfirm.snapshot.seq === confirmed.snapshot.seq
// afterConfirm.trace.at(-1) -> { outcome: "Stale", reason: "NotArmed" }

// Case 2: buyer releases and another buyer reserves, arming a new ref.
const released = Result.getOrThrow(firstHold.send(Release.make({})))
const secondHold = Result.getOrThrow(
  released.send(Reserve.make({ orderId: "ord-409" })),
)
const afterReentry = Result.getOrThrow(
  secondHold.fireTimer(HoldExpiry, { ref: firstRef }),
)
// afterReentry.snapshot.seq === secondHold.snapshot.seq
// afterReentry.trace.at(-1) -> { outcome: "Stale", reason: "Superseded" }`

export const holdLayer = `import { StatechartEngine } from "@radiantops/motive"
import { Context, DateTime, Duration, Effect, Layer } from "effect"
import { HoldWithCutoffChart } from "./holdWithCutoff.js"

export class HoldPolicy extends Context.Service<
  HoldPolicy,
  {
    readonly holdDuration: Duration.Duration
    readonly cutoffAt: DateTime.Utc
  }
>()("HoldPolicy") {}

export const HoldLive = HoldWithCutoffChart.toLayer({
  timers: {
    HoldExpiry: () =>
      Effect.gen(function* () {
        const policy = yield* HoldPolicy
        return policy.holdDuration
      }),
    WindowCutoff: () =>
      Effect.gen(function* () {
        const policy = yield* HoldPolicy
        return policy.cutoffAt
      }),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`

export const holdSimulation = `import { Simulator } from "@radiantops/motive"
import { DateTime, Duration, Effect, Result } from "effect"
import { HoldWithCutoffChart, Reserve } from "./holdWithCutoff.js"

const booted = Effect.runSync(
  Simulator.make(HoldWithCutoffChart, {
    startAt: DateTime.makeUnsafe("2026-06-01T18:50:00Z"),
    timers: {
      HoldExpiry: Duration.minutes(15),
      WindowCutoff: DateTime.makeUnsafe("2026-06-01T19:00:00Z"),
    },
  }),
)

const held = Result.getOrThrow(
  booted.send(Reserve.make({ orderId: "ord-402" })),
)
// Both timers are armed:
// HoldExpiry   -> 2026-06-01T19:05:00Z (receivedAt + 15m)
// WindowCutoff -> 2026-06-01T19:00:00Z (exact UTC instant)

const expired = Result.getOrThrow(held.advance(Duration.minutes(10)))
// WindowCutoff fires first at 19:00:00Z, enters Expired({ reason: "window-cutoff" }),
// and cancels HoldExpiry in the same commit.`

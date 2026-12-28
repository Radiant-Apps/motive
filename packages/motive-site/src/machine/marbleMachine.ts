import type { ResourceScheduling } from "@radiantops/motive/driver"
import {
  Activity,
  Component,
  Guard,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Ball = Schema.Int
const Lanes: ResourceScheduling.Classes<"L1" | "L2" | "L3" | "L4"> = Resource.ServiceClass.make([
  "L1",
  "L2",
  "L3",
  "L4",
])
const Waiting = Schema.Struct({ ball: Ball, lane: Lanes.schema })
const Queued = Schema.Struct({ ticket: Schema.Int, ball: Ball, lane: Lanes.schema })

// Every event is a sensor on the machine or a hand on one of its controls.
export const Flip = Schema.TaggedStruct("Flip", {})
export const Passed = Schema.TaggedStruct("Passed", { ball: Ball })
export const Load = Schema.TaggedStruct("Load", { ball: Ball })
export const Queue = Schema.TaggedStruct("Queue", { ball: Ball, lane: Lanes.schema })
export const Turn = Schema.TaggedStruct("Turn", {})
export const Detent = Schema.TaggedStruct("Detent", {})
export const Board = Schema.TaggedStruct("Board", { ball: Ball })
export const Snap = Schema.TaggedStruct("Snap", { tag: Schema.String, law: Schema.NullOr(Schema.String) })
export const Eject = Schema.TaggedStruct("Eject", {})
const Cleared = Schema.TaggedStruct("Cleared", {})

// One outlet permit, four lanes, and a policy that decides who holds it next.
export const Permit = Resource.make("Permit", {
  key: Schema.String,
  resource: Schema.String,
}).classify(Lanes)
const Meter = Activity.make("Meter", {
  input: Schema.Struct({ permit: Permit.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
export const FifoQueue = Meter.each("FifoQueue")
export const StrictQueue = Meter.each("StrictQueue")
export const BoundedQueue = Meter.each("BoundedQueue")
export const WeightedQueue = Meter.each("WeightedQueue")

export const RockerReturn = Timer.relative("RockerReturn")
export const Stroke = Timer.relative("Stroke")
export const Settle = Timer.relative("Settle")
export const Lower = Timer.relative("Lower")

const rules = Rules.of<typeof Machine>()

// One gate, defined once and mounted twice. A loaded gate has no rule for Load.
export const Gate = Component.make(({ namespace }) => {
  const local = namespace([Load])
  const rules = Rules.of<typeof Gate>()
  class Gate extends State.Compound<Gate>()("Gate") {
    static states = States.make(() => [Empty, Loaded])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {
    static rules = rules(this, ({ on }) => [on(local.Load, Loaded, ({ event }) => ({ ball: event.ball }))])
  }
  class Loaded extends State.Atomic<Loaded>()("Loaded", { ball: Ball }) {
    static rules = rules(this, ({ on }) => [on(Cleared, Empty)])
  }
  return Gate
})

const StepLift = Component.make(({ namespace }) => {
  const local = namespace([Board])
  const rules = Rules.of<typeof StepLift>()
  const loaded = Query.gen(function* () {
    const { waiting, treads } = yield* StepLift
    return waiting.length > 0 || treads.some((ball) => ball !== null)
  })
  class StepLift extends State.Compound<StepLift>()("StepLift", {
    waiting: Schema.Array(Ball).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
    treads: Schema.Array(Schema.NullOr(Ball)).pipe(
      Schema.withConstructorDefault(Effect.succeed([null, null, null, null, null])),
    ),
  }) {
    static states = States.make(() => [Idle, Lifting, Discharging, Returning])
    static rules = rules(this, ({ on }) => [
      on(local.Board).update(StepLift, ({ target, event }) => ({
        waiting: [...target.waiting, event.ball],
      })),
    ])
  }
  // Each stroke takes one waiting ball and advances every ball by one tread.
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ always }) => [
      always(Lifting)
        .when(loaded)
        .update(StepLift, ({ target }) => ({
          waiting: target.waiting.slice(1),
          treads: [target.waiting[0] ?? null, ...target.treads.slice(0, 4)],
        })),
    ])
  }
  class Lifting extends State.Atomic<Lifting>()("Lifting") {
    static rules = rules(this, ({ arm, on }) => [arm(Stroke), on(Stroke.Done, Discharging)])
  }
  class Discharging extends State.Atomic<Discharging>()("Discharging") {
    static rules = rules(this, ({ arm, on }) => [
      arm(Settle),
      on(Settle.Done, Returning).update(StepLift, ({ target }) => ({
        treads: [...target.treads.slice(0, 4), null],
      })),
    ])
  }
  class Returning extends State.Atomic<Returning>()("Returning") {
    static rules = rules(this, ({ arm, on }) => [arm(Lower), on(Lower.Done, Idle)])
  }
  return StepLift
})

const outlet = Query.gen(function* () {
  return (yield* Escapement).outlet
})
const claims = Query.gen(function* () {
  const { queue } = yield* Escapement
  return new Map(
    queue.map(({ ticket, lane }) => [
      ticketKey(ticket),
      { permit: Permit.acquire(ticketKey(ticket), { serviceClass: lane }) },
    ]),
  )
})
export class Machine extends State.Parallel<Machine>()("Machine") {
  static states = States.make(() => [Diverter, GateA, GateB, Rocker, Escapement, Lift, Socket])
}

export class Diverter extends State.Compound<Diverter>()("Diverter") {
  static states = States.make(() => [RouteA, RouteB])
}
export class RouteA extends State.Atomic<RouteA>()("RouteA") {
  static rules = rules(this, ({ on }) => [on(Flip, RouteB), on(Passed, RouteB)])
}
export class RouteB extends State.Atomic<RouteB>()("RouteB") {
  static rules = rules(this, ({ on }) => [on(Flip, RouteA), on(Passed, RouteA)])
}

export class GateA extends Gate.as<GateA>()("GateA") {}
export class GateB extends Gate.as<GateB>()("GateB") {}

export class Rocker extends State.Compound<Rocker>()("Rocker") {
  static states = States.make(() => [Idle, HalfReady, Released])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ always }) => [
    always(HalfReady).when(Guard.or(Guard.active(GateA.Loaded), Guard.active(GateB.Loaded))),
  ])
}
export class HalfReady extends State.Atomic<HalfReady>()("HalfReady") {
  static rules = rules(this, ({ always }) => [
    always(Released).when(Guard.and(Guard.active(GateA.Loaded), Guard.active(GateB.Loaded))),
  ])
}
export class Released extends State.Atomic<Released>()("Released") {
  static rules = rules(this, ({ arm, on }) => [
    arm(RockerReturn),
    on(RockerReturn.Done).raise(Cleared),
    on(Cleared, Idle),
  ])
}

export class Escapement extends State.Compound<Escapement>()("Escapement", {
  queue: Schema.Array(Queued),
  arrivals: Schema.Int,
  beats: Schema.Int,
  outlet: Resource.Capacity,
}) {
  static states = States.make(() => [Fifo, StrictPriority, Bounded, WeightedFair])
  static rules = rules(this, ({ on }) => [
    on(Queue).update(Escapement, ({ target, event }) => ({
      queue: [...target.queue, { ticket: target.arrivals + 1, ball: event.ball, lane: event.lane }],
      arrivals: target.arrivals + 1,
      beats: target.beats + (target.queue.length < 8 ? 0 : 1),
    })),
    // Turning the dial shuts the outlet. It opens on the detent, once every lane is
    // waiting, so the new policy chooses the first ball as well as the rest.
    on(Detent).update(Escapement, () => ({ outlet: 1 })),
  ])
}
export class Fifo extends State.Atomic<Fifo>()("Fifo") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Permit, { capacity: outlet, discipline: Resource.Discipline.fifo }),
    invoke(FifoQueue, claims),
    on(FifoQueue.MemberDone).update(Escapement, meter),
    on(FifoQueue.MemberError),
    on(Turn, StrictPriority).update(Escapement, beat),
  ])
}
export class StrictPriority extends State.Atomic<StrictPriority>()("StrictPriority") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Permit.as("StrictPriorityPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.strictPriority,
    }),
    invoke(StrictQueue, claims),
    on(StrictQueue.MemberDone).update(Escapement, meter),
    on(StrictQueue.MemberError),
    on(Turn, Bounded).update(Escapement, beat),
  ])
}
export class Bounded extends State.Atomic<Bounded>()("Bounded") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Permit.as("BoundedPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.boundedPriority({ maximumOvertakes: 1 }),
    }),
    invoke(BoundedQueue, claims),
    on(BoundedQueue.MemberDone).update(Escapement, meter),
    on(BoundedQueue.MemberError),
    on(Turn, WeightedFair).update(Escapement, beat),
  ])
}
export class WeightedFair extends State.Atomic<WeightedFair>()("WeightedFair") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Permit.as("WeightedFairPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.weightedFair({ weights: { L1: 1, L2: 2, L3: 3, L4: 4 } }),
    }),
    invoke(WeightedQueue, claims),
    on(WeightedQueue.MemberDone).update(Escapement, meter),
    on(WeightedQueue.MemberError),
    on(Turn, Fifo).update(Escapement, beat),
  ])
}

export class Lift extends StepLift.as<Lift>()("Lift") {}

// `law` carries Motive's own verdict on the tag. The socket never guesses.
export class Socket extends State.Compound<Socket>()("Socket") {
  static states = States.make(() => [Open, Seated, Rejected])
  static rules = rules(this, ({ on }) => [
    on(Snap, Rejected, ({ event }) => ({ tag: event.tag, law: event.law ?? "" })).when(
      ({ event }) => event.law !== null,
    ),
  ])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Snap, Seated, ({ event }) => ({ tag: event.tag })).when(({ event }) => event.law === null),
  ])
}
export class Seated extends State.Atomic<Seated>()("Seated", { tag: Schema.String }) {
  static rules = rules(this, ({ on }) => [on(Eject, Open)])
}
export class Rejected extends State.Atomic<Rejected>()("Rejected", {
  tag: Schema.String,
  law: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [
    on(Snap, Seated, ({ event }) => ({ tag: event.tag })).when(({ event }) => event.law === null),
    on(Eject, Open),
  ])
}

/**
 * A new policy mounts every claim again, in key order. Balls come round more than once,
 * so the key is an arrival ticket. It keeps each lane in the order its balls stand.
 */
export function ticketKey(ticket: number) {
  return String(ticket).padStart(6, "0")
}
function meter({ target, event }: Metered) {
  return {
    queue: target.queue.filter(({ ticket }) => ticketKey(ticket) !== event.key),
    beats: Math.max(0, target.beats - 1),
  }
}
function beat({ target }: Pick<Metered, "target">) {
  return { outlet: 0, beats: target.beats + (target.queue.length > 4 ? 1 : 0) }
}
interface Metered {
  readonly target: State.DataOf<typeof Escapement>
  readonly event: { readonly key: string }
}

export const MarbleMachineChart = Statechart.make(Machine, {
  input: Schema.Struct({ magazine: Schema.Array(Waiting) }),
  accepts: [
    Flip,
    Passed,
    GateA.events.Load,
    GateB.events.Load,
    Queue,
    Turn,
    Detent,
    Lift.events.Board,
    Snap,
    Eject,
  ],
  init: ({ input }) => [
    new Escapement({
      queue: input.magazine.map((waiting, i) => ({ ticket: i + 1, ...waiting })),
      arrivals: input.magazine.length,
      beats: 0,
      outlet: 1,
    }),
  ],
})

// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  openSlot: `import { Activity, ModelCheck, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { type Effect, Exit, Schema } from "effect"

const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.Int })
const Pool = Cache.slot("Pool")
const LocalPool = Cache.as("LocalPool")
const Read = Activity.make("Read", {
  input: Schema.Struct({ entry: Cache.Input }),
  success: Schema.Int,
})
const input = () => ({ entry: Cache.acquire("item-1") })

function stranded() {
  class Failed extends State.Atomic<Failed>()("Failed", { reason: Resource.UnavailableReason }) {}
  return Failed
}

function defineCacheReader(binding: "open" | "local", fixed: boolean) {
  const rules = Rules.of<typeof CacheReader>()
  class CacheReader extends State.Compound<CacheReader>()("CacheReader") {
    static states = States.make(() => [Reading, Finished, fixed ? Failed : Stuck])
    static rules =
      binding === "local" ? rules(this, ({ provide }) => [provide(LocalPool, { capacity: 1 })]) : undefined
  }
  class Reading extends State.Atomic<Reading>()("Reading") {
    static rules = rules(this, ({ invoke, on }) => [
      binding === "open" ? invoke(Read, input).using(Pool) : invoke(Read, input),
      on(Read.Done, Finished, ({ event }) => event.value),
      fixed
        ? on(Read.Error, Failed, ({ event }) => event.error.reason)
        : on(Read.Error, Stuck, ({ event }) => ({ reason: event.error.reason })),
    ])
  }
  class Finished extends State.Done<Finished>()("Finished", Schema.Int) {}
  class Failed extends State.Error<Failed>()("Failed", Resource.UnavailableReason) {}
  const Stuck = stranded()
  return Statechart.make(CacheReader)
}

const CacheReaderChart = defineCacheReader("open", true)
const ClosedCacheReaderChart = defineCacheReader("local", true)
const StuckReaderChart = defineCacheReader("local", false)
const unavailable = Resource.Unavailable(Cache).make({
  resource: "Cache",
  key: "item-1",
  path: ["entry"],
  permits: 1,
  reason: "Busy",
})
const readerModel = {
  activities: { Read: [Exit.succeed(42), Exit.fail(unavailable)] },
  deadlocks: true,
}

function defineHarness(fixed: boolean) {
  const rules = Rules.of<typeof Harness>()
  class Harness extends State.Compound<Harness>()("Harness") {
    static states = States.make(() => [Running, Complete, fixed ? Unavailable : Degraded])
    static rules = rules(this, ({ provide }) => [provide(LocalPool, { capacity: 1 })])
  }
  class Running extends State.Atomic<Running>()("Running") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool),
      on(CacheReaderChart.Done, Complete),
      fixed ? on(CacheReaderChart.Error, Unavailable) : on(CacheReaderChart.Error, Degraded),
    ])
  }
  class Complete extends State.Done<Complete>()("Complete") {}
  class Unavailable extends State.Done<Unavailable>()("Unavailable") {}
  class Degraded extends State.Atomic<Degraded>()("Degraded") {}
  return Statechart.make(Harness)
}

const HarnessChart = defineHarness(false)
const FixedHarnessChart = defineHarness(true)
const parentModel = {
  children: { CacheReader: [Exit.succeed(42), Exit.fail("Busy")] },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof HarnessChart>

type Search = Effect.Effect<
  ModelCheck.Report<Statechart.AnyStatechart>,
  ModelCheck.Error | ModelCheck.ModelCheckFailure
>
export const checkParent: Search = ModelCheck.explore(HarnessChart, parentModel)
export const checkReader: Search = ModelCheck.explore(StuckReaderChart, readerModel)
export const verifyReader: Search = ModelCheck.verify(ClosedCacheReaderChart, readerModel)
export const verifyOpenSlot: Search = ModelCheck.verify(FixedHarnessChart, parentModel)

// Compare those checks with the same rules and only a successful outcome.
export const requirements = CacheReaderChart.resourceRequirements

export function experiment(
  mode: "open" | "child" | "parent",
  fixed: boolean,
  both: boolean,
): {
  machine: Statechart.AnyStatechart
  search: Search
} {
  if (mode === "open")
    return {
      machine: CacheReaderChart,
      search: ModelCheck.explore(CacheReaderChart, readerModel),
    }
  if (mode === "child") {
    const machine = fixed ? ClosedCacheReaderChart : StuckReaderChart
    const success = { activities: { Read: [Exit.succeed(42)] }, deadlocks: true }
    return {
      machine,
      search: both ? (fixed ? verifyReader : checkReader) : ModelCheck.explore(machine, success),
    }
  }
  const machine = fixed ? FixedHarnessChart : HarnessChart
  const success = { children: { CacheReader: [Exit.succeed(42)] }, deadlocks: true }
  return {
    machine,
    search: both ? (fixed ? verifyOpenSlot : checkParent) : ModelCheck.explore(machine, success),
  }
}`,
  order01: `import { Activity, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Shipped, Cancelled])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [on(State.done(this), Shipped)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order)

// List every way each Activity can end. No handler runs.
export const model = {
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
  },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.explore(OrderChart, model)`,
  order02: `import { Activity, Guard, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Exit, Schema } from "effect"

export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
export const Refund = Activity.make("Refund", { success: Schema.Void })
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [on(State.done(this), Shipped)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {
  static rules = rules(this, ({ always }) => [always(Refunding).when(Guard.active(Paid))])
}
export class Refunding extends State.Atomic<Refunding>()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Refund), on(Refund.Done, Cancelled)])
}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order)

export const model = {
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
    Refund: [Exit.void],
  },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.verify(OrderChart, model)

// The path that stranded a paid customer, kept as a regression test.
export const stranded: readonly ModelCheck.Step<typeof OrderChart>[] = [
  { op: "activity", mount: 0, site: "Charge", exit: Exit.void },
  { op: "activity", mount: 1, site: "Reserve", exit: Exit.fail("SoldOut") },
]
export const endsIn = Effect.map(ModelCheck.replay(OrderChart, stranded), (order) =>
  order.snapshot.configuration.at(-1),
)`,
  order03: `import { Activity, Guard, ModelCheck, Rules, Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
export const Refund = Activity.make("Refund", { success: Schema.Void })
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [on(State.done(this), Shipped), on(Cancel, Cancelled)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {
  static rules = rules(this, ({ always }) => [always(Refunding).when(Guard.active(Paid))])
}
export class Refunding extends State.Atomic<Refunding>()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Refund), on(Refund.Done, Cancelled)])
}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order, { accepts: [Cancel] })

export const model = {
  events: [Cancel.make({})],
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
    Refund: [Exit.void],
  },
  deadlocks: true,
  transitionInvariants: {
    "refund before cancelling": (before, after) =>
      !(Snapshot.isStateActive(before, Paid) && Snapshot.isStateActive(after, Cancelled)),
  },
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.explore(OrderChart, model)`,
  order04: `import { Activity, Guard, ModelCheck, Rules, Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
export const Refund = Activity.make("Refund", {
  success: Schema.Void,
  error: Schema.Literal("Unavailable"),
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Shipped),
    on(Cancel, Refunding).when(Guard.active(Paid)),
    on(Cancel, Cancelled),
  ])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {
  static rules = rules(this, ({ always }) => [always(Refunding).when(Guard.active(Paid))])
}
export class Refunding extends State.Atomic<Refunding>()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund),
    on(Refund.Done, Cancelled),
    on(Refund.Error, Refunding).reenter(),
  ])
}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order, { accepts: [Cancel] })

export const model = {
  events: [Cancel.make({})],
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
    Refund: [Exit.void, Exit.fail("Unavailable")],
  },
  deadlocks: true,
  eventually: {
    "the order ends": (order) => order._tag === "Done",
  },
  transitionInvariants: {
    "refund before cancelling": (before, after) =>
      !(Snapshot.isStateActive(before, Paid) && Snapshot.isStateActive(after, Cancelled)),
  },
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.explore(OrderChart, model)`,
  order05: `import { Activity, Guard, ModelCheck, Rules, Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
export const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
export const Refund = Activity.make("Refund", {
  success: Schema.Void,
  error: Schema.Literal("Unavailable"),
})
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled, NeedsReview])
}
export class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Shipped),
    on(Cancel, Refunding, () => ({ attempt: 1 })).when(Guard.active(Paid)),
    on(Cancel, Cancelled),
  ])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
export class Paid extends State.Done<Paid>()("Paid") {}
export class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
export class Reserved extends State.Done<Reserved>()("Reserved") {}
export class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {
  static rules = rules(this, ({ always }) => [
    always(Refunding, () => ({ attempt: 1 })).when(Guard.active(Paid)),
  ])
}
export class Refunding extends State.Atomic<Refunding>()("Refunding", {
  attempt: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund),
    on(Refund.Done, Cancelled),
    on(Refund.Error, Refunding, ({ state }) => ({ attempt: state.attempt + 1 }))
      .when(({ state }) => state.attempt < 3)
      .reenter(),
    on(Refund.Error, NeedsReview),
  ])
}
export class Shipped extends State.Done<Shipped>()("Shipped") {}
export class Cancelled extends State.Done<Cancelled>()("Cancelled") {}
export class NeedsReview extends State.Done<NeedsReview>()("NeedsReview") {}

export const OrderChart = Statechart.make(Order, { accepts: [Cancel] })

export const model = {
  events: [Cancel.make({})],
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
    Refund: [Exit.void, Exit.fail("Unavailable")],
  },
  deadlocks: true,
  eventually: {
    "the order ends": (order) => order._tag === "Done",
  },
  transitionInvariants: {
    "refund before cancelling": (before, after) =>
      !(Snapshot.isStateActive(before, Paid) && Snapshot.isStateActive(after, Cancelled)),
  },
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.verify(OrderChart, model)

// The same model, stopped after two steps.
export const glance = ModelCheck.explore(OrderChart, { ...model, maxDepth: 2 })`,
}

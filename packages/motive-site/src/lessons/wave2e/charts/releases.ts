import { Migration, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const units = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2)))
export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Packed])
}
export class Packed extends State.Atomic<Packed>()("Packed", { units }) {
  static stableId = "parcel"
}
export const original = Statechart.make(Order)

// Scope each revision separately so its original state tags remain literal.
function rename(): Statechart.AnyStatechart {
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Boxed])
  }
  class Boxed extends State.Atomic<Boxed>()("Boxed", { units }) {
    static stableId = "parcel"
  }
  return Statechart.make(Order)
}
function unmarked(): Statechart.AnyStatechart {
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Boxed])
  }
  class Boxed extends State.Atomic<Boxed>()("Boxed", { units }) {}
  return Statechart.make(Order)
}
function changeField(): Statechart.AnyStatechart {
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed])
  }
  class Packed extends State.Atomic<Packed>()("Packed", { count: units }) {
    static stableId = "parcel"
  }
  return Statechart.make(Order)
}
function expand(): Statechart.AnyStatechart {
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed])
  }
  class Packed extends State.Compound<Packed>()("Packed", { units }) {
    static stableId = "parcel"
    static states = States.make(() => [Sealed])
  }
  class Sealed extends State.Atomic<Sealed>()("Sealed") {}
  return Statechart.make(Order)
}
export const variants = {
  Rename: rename(),
  Unmarked: unmarked(),
  Field: changeField(),
  Topology: expand(),
}
const stamp = { release: "1", build: "order-1" }
function manifestOf(chart: Statechart.AnyStatechart): Migration.Manifest {
  return Effect.runSync(Simulator.make(chart)).snapshot.program.manifest
}
export const before = Migration.versioned(manifestOf(original), stamp)
export function compare(change: keyof typeof variants) {
  const manifest = manifestOf(variants[change])
  const after = Migration.versioned(manifest, {
    release: "2",
    build: "order-2-" + change,
    readsMessagesFrom: [stamp],
  })
  return {
    after,
    same: Migration.canonical(before) === Migration.canonical(after),
    forward: Migration.readsMessages(after, stamp),
    rollback: Migration.readsMessages(before, after.lineage),
  }
}

export default original

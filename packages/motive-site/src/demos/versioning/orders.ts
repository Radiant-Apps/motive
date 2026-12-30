import { Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { compile, ruleDigest, type Engine } from "@radiantops/motive/driver"
import { Effect, Option, Schema, type Layer } from "effect"

const units = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2)))
const Dispatch = Schema.TaggedStruct("Dispatch", {})
const PackTimeout = Timer.relative("PackTimeout")

function control() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed, Shipped, Expired])
  }
  class Packed extends State.Atomic<Packed>()("Packed", { units }) {
    static stableId = "parcel"
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.units).when(({ state }) => state.units > 0),
    ])
  }
  return Statechart.make(Order, { accepts })
}
const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Packed, Shipped, Expired])
}
class Packed extends State.Atomic<Packed>()("Packed", { units }) {
  static stableId = "parcel"
  static rules = rules(this, ({ arm, on }) => [
    arm(PackTimeout),
    on(PackTimeout.Done, Expired),
    on(Dispatch, Shipped, ({ state }) => state.units),
  ])
}
class Shipped extends State.Done<Shipped>()("Shipped", Schema.Int) {}
class Expired extends State.Atomic<Expired>()("Expired") {}

const accepts = [Dispatch] as const
export const original = Statechart.make(Order, { accepts })
export const stamp = { release: "1", build: "order-1" }
export const bindings = { timers: { PackTimeout: () => "30 minutes" as const } }

type Work = Pick<Parameters<typeof original.restore>[0], "history" | "dispositions">
function renamed(pinned: boolean) {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Boxed, Shipped, Expired])
  }
  class Boxed extends State.Atomic<Boxed>()("Boxed", { units }) {
    static stableId = pinned ? "parcel" : undefined
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.units),
    ])
  }

  const chart = Statechart.make(Order, { accepts })
  return {
    chart,
    restore: (units: number, work: Work) =>
      chart.restore({ _tag: "Running", configuration: [new Order(), new Boxed({ units })], ...work }),
  }
}
function field() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed, Shipped, Expired])
  }
  class Packed extends State.Atomic<Packed>()("Packed", { count: units }) {
    static stableId = "parcel"
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.count),
    ])
  }
  const chart = Statechart.make(Order, { accepts })
  return {
    chart,
    restore: (count: number, work: Work) =>
      chart.restore({ _tag: "Running", configuration: [new Order(), new Packed({ count })], ...work }),
  }
}
function changedType() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed, Shipped, Expired])
  }
  class Packed extends State.Atomic<Packed>()("Packed", {
    units: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("2"))),
  }) {
    static stableId = "parcel"
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => Number(state.units)),
    ])
  }
  const chart = Statechart.make(Order, { accepts })
  return {
    chart,
    restore: (units: number, work: Work) =>
      chart.restore({
        _tag: "Running",
        configuration: [new Order(), new Packed({ units: String(units) })],
        ...work,
      }),
  }
}
function topology() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed, Shipped, Expired])
  }
  class Packed extends State.Compound<Packed>()("Packed", { units }) {
    static stableId = "parcel"
    static states = States.make(() => [Sealed])
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.units),
    ])
  }
  class Sealed extends State.Atomic<Sealed>()("Sealed") {}
  const chart = Statechart.make(Order, { accepts })
  return {
    chart,
    restore: (units: number, work: Work) =>
      chart.restore({
        _tag: "Running",
        configuration: [new Order(), new Packed({ units }), new Sealed()],
        ...work,
      }),
  }
}

const revisions = {
  stable: renamed(true),
  unmarked: renamed(false),
  field: field(),
  type: changedType(),
  topology: topology(),
}
const charts = {
  control: control(),
  stable: revisions.stable.chart,
  unmarked: revisions.unmarked.chart,
  field: revisions.field.chart,
  type: revisions.type.chart,
  topology: revisions.topology.chart,
}
export type Revision = (typeof presets)[number]
export const variants: Record<Revision, Statechart.AnyStatechart> = charts
export const presets = ["control", "stable", "unmarked", "field", "type", "topology"] as const

export function destination(key: Revision) {
  return key === "control" ? stamp : { release: "2", build: "order-2-" + key }
}
function lineage(key: Revision) {
  return key === "type" ? stamp : destination(key)
}
// Keep each registration checked against its concrete root before composing the layer.
export function registration(
  key: Revision,
  release = lineage(key),
): Layer.Layer<never, never, Engine.StatechartEngine> {
  const options = { lineage: release }
  switch (key) {
    case "control":
      return charts.control.toLayer(bindings, options)
    case "stable":
    case "unmarked":
      return charts[key].toLayer(bindings, options)
    case "field":
      return charts.field.toLayer(bindings, options)
    case "type":
      return charts.type.toLayer(bindings, options)
    case "topology":
      return charts.topology.toLayer(bindings, options)
  }
}
export function compare(key: Revision) {
  const a = compile(original)
  const b = compile(variants[key])
  // The manifest's initial array only holds explicit targets. The compiled
  // entry path also includes the first child selected by default.
  const initialChild = (program: typeof a) =>
    program.initial.map((i) => program.nodes[i]!).find((node) => node.parent === 1)?.path ?? "None"
  const before = Migration.versioned(a.manifest, stamp)
  const after = Migration.versioned(b.manifest, lineage(key))
  return {
    before,
    after,
    initial: [initialChild(a), initialChild(b)] as const,
    same: Migration.canonical(before) === Migration.canonical(after),
    rules: [ruleDigest(a), ruleDigest(b)] as const,
  }
}
const NotPacked = Schema.TaggedStruct("NotPacked", {})
export function declaration(
  key: Exclude<Revision, "control">,
): Migration.Declaration<typeof original, Statechart.AnyStatechart, typeof NotPacked, never> {
  const revision = revisions[key]
  return Migration.make({
    migrationId: "order-" + key,
    from: original,
    to: revision.chart,
    rejection: NotPacked,
    migrate: (source) =>
      Effect.gen(function* () {
        const state = source.snapshot.at(Packed)
        const timer = source.timer(PackTimeout)
        if (Option.isNone(state) || Option.isNone(timer))
          return yield* Effect.fail({ _tag: "NotPacked" as const })
        return yield* revision.restore(state.value.units, {
          history: Migration.History.clear(source.history),
          dispositions: [Migration.retain(timer.value, PackTimeout)],
        })
      }),
  })
}

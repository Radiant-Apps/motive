import { Effect, Schema } from "effect"
import { Activity, Component, Resource, Rules, State, Statechart, States, check } from "@radiantops/motive"

// Charts whose own names, rules and addresses are in what a release saves.
export const Berth = Resource.make("Berth", { key: Schema.String, resource: Schema.String })
const [Sea, River] = [Berth.as("Quay"), Berth.as("Quay")]
const Mooring = Berth.slot("Mooring")
const Unload = Activity.make("Unload", {
  input: Schema.Struct({ berth: Berth.Input }),
  success: Schema.Void,
})
const shipRules = Rules.of<typeof Ship>()
class Ship extends State.Compound<Ship>()("Ship") {
  static states = States.make(() => [Full, Empty])
}
class Full extends State.Atomic<Full>()("Full") {
  static rules = shipRules(this, ({ invoke, on }) => [
    invoke(Unload, () => ({ berth: Berth.acquire("ship") })).using(Mooring),
    on(Unload.Done, Empty),
    on(Unload.Error),
  ])
}
class Empty extends State.Done<Empty>()("Empty") {}
export const ship = Statechart.make(Ship)

export const Dim = Schema.TaggedStruct("Dim", {})
const Lamps = Activity.make("Shine", { input: Schema.String, success: Schema.Never }).each("Lamps")
const harbourRules = Rules.of<typeof Harbour>()
/** Two pools have one name. The first states are written in reverse order, and a rule names one lamp. */
class Harbour extends State.Compound<Harbour>()("Harbour") {
  static states = States.make(() => [Quays], { initial: () => [RiverOpen, SeaOpen] })
  static rules = harbourRules(this, ({ provide }) => [provide(Sea)])
}
class Quays extends State.Parallel<Quays>()("Quays") {
  static states = States.make(() => [SeaSide, RiverSide])
  static rules = harbourRules(this, ({ provide, spawn, invoke, on }) => [
    provide(River),
    spawn(ship).bind(Mooring, Sea),
    on(ship.Done),
    invoke(Lamps, () => ({ red: "red", green: "green" })),
    on(Dim).cancel(Lamps, "red"),
  ])
}
class SeaSide extends State.Compound<SeaSide>()("SeaSide") {
  static states = States.make(() => [SeaShut, SeaOpen])
}
class SeaShut extends State.Atomic<SeaShut>()("SeaShut") {}
class SeaOpen extends State.Atomic<SeaOpen>()("SeaOpen") {}
class RiverSide extends State.Compound<RiverSide>()("RiverSide") {
  static states = States.make(() => [RiverShut, RiverOpen])
}
class RiverShut extends State.Atomic<RiverShut>()("RiverShut") {}
class RiverOpen extends State.Atomic<RiverOpen>()("RiverOpen") {}
export const harbour = Statechart.make(Harbour, { accepts: [Dim] })
const [quay] = check(harbour).manifest.mounts.filter((mount) => mount.kind === "Provider")
/** The version of the harbour. The senders that it can read are not in order. */
export const lineage = {
  release: "2",
  build: "sample",
  readsMessagesFrom: [
    { release: "1", build: "late" },
    { release: "1", build: "early" },
  ],
  providers: { [quay!.id]: "wide" },
}

export const Fill = Schema.TaggedStruct("Fill", {})
export const Clear = Schema.TaggedStruct("Clear", {})
/** A chart with a name of its own. Rules of its root take every step, with data for the state and without. */
export function kiosk(root: string) {
  class Kiosk extends State.Compound<Kiosk>()(root) {
    static states = States.make(() => [Stock])
    static rules = Rules.of<typeof Kiosk>()(this, ({ on }) => [
      on(Fill, Stock, () => ({ papers: 12 })),
      on(Clear, Stock),
    ])
  }
  class Stock extends State.Atomic<Stock>()("Stock", {
    papers: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {}
  return Statechart.named(Statechart.make(Kiosk, { accepts: [Fill, Clear] }), "Kiosk")
}
export const papers = kiosk("Papers")

const Ring = Schema.TaggedStruct("Ring", {})
const Heard = Schema.TaggedStruct("Heard", {})
function bell({ namespace }: Component.Context) {
  const local = namespace([Ring, Heard])
  const Press = Activity.make("Press", { success: Schema.Void, sends: [local.Ring], emits: [local.Heard] })
  class Bell extends State.Atomic<Bell>()("Bell", {
    rings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static rules = Rules.of<typeof Bell>()(this, ({ invoke, on }) => [
      invoke(Press),
      on(Press.Done),
      on(local.Ring).update(Bell, ({ target }) => ({ rings: target.rings + 1 })),
    ])
  }
  /** One machine sends itself an event of the component, and the others tell the outside one. */
  const press = Press.of(({ meta, send, emit }) =>
    meta.instanceId === "sending" ? Effect.asVoid(send(local.Ring)) : emit(local.Heard),
  )
  return { Bell, press }
}
let made: ReturnType<typeof bell>
const Bell = Component.make((context) => (made = bell(context)).Bell)
export const { press } = made!
const Floor = Component.make(() => {
  class Floor extends State.Compound<Floor>()("Floor") {
    static states = States.make(() => [Front])
  }
  class Front extends Bell.as<Front>()("Front") {}
  return Floor
})
export class Upstairs extends Floor.as<Upstairs>()("Upstairs") {}
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Upstairs])
}
/** Its bell is a component in a component, so the address of its events is Upstairs/Front. */
export const house = Statechart.make(House)

class Stairs extends State.Compound<Stairs>()("Upstairs") {
  static states = States.make(() => [Front])
}
class Front extends Bell.as<Front>()("Front") {}
class Hut extends State.Compound<Hut>()("House") {
  static states = States.make(() => [Stairs])
}
/** The same states as in the house, but Upstairs is no component. */
export const hut = Statechart.make(Hut)

export const Wail = Schema.TaggedStruct("Wail", {})
class Siren extends State.Atomic<Siren>()("Siren") {
  static rules = Rules.of<typeof Siren>()(this, ({ entry }) => [entry().emit(Wail)])
}
export const siren = Statechart.make(Siren)
/** It has a quote to escape, and only half of an emoji. */
export const requestId = 'job-"\ud800'

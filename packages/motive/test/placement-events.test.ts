import { expect, it } from "@effect/vitest"
import {
  Activity,
  Component,
  Namespace,
  Rules,
  State,
  Statechart,
  States,
  StatechartEngine as Engine,
  check,
} from "@radiantops/motive"
import { Delivery } from "@radiantops/motive/driver"
import { Deferred, Effect, Option, Schema } from "effect"
import { Left, Right, channels, run } from "../fixtures/Placements.js"

it.effect(
  "one shared handler sends to its nested placement and the absolute namespace, emitting to both",
  () =>
    Effect.gen(function* () {
      const program = check(channels)
      const left = program.mounts[program.locate(Left.Inner.activities.Relay)]!
      const right = program.mounts[program.locate(Right.Inner.activities.Relay)]!
      expect(left.sends).toEqual(["Left/Inner/Ping", "Left/Inner/Sync/Inbox/Signal", "Global/Ping"])
      expect(right.emits).toEqual(["Right/Inner/Notice", "Global/Notice"])
      const out: string[] = []
      const finished = yield* Deferred.make<void>()
      const mark = (source: string) => () =>
        Effect.sync(() => {
          out.push(source)
          if (out.length === 4) Deferred.doneUnsafe(finished, Effect.void)
        })
      yield* channels.register({
        activities: { Relay: run },
        emits: {
          Left: { Inner: { Notice: mark("left") } },
          Right: { Inner: { Notice: mark("right") } },
          Global: { Notice: mark("global") },
        },
      })
      const c = (yield* channels.client)(Statechart.id("two"))
      yield* c.start()
      yield* Deferred.await(finished)
      expect(out.toSorted()).toEqual(["global", "global", "left", "right"])
      const counts = Effect.map(c.snapshot, (s) => [
        Option.getOrThrow(s.at(Left.Inner)).count,
        Option.getOrThrow(s.at(Right.Inner)).count,
      ])
      expect(yield* counts).toEqual([211, 211])
      yield* c.send.Left.Inner.Ping()
      expect(yield* counts).toEqual([212, 211])
      yield* c.send.Right.Inner.Sync.Inbox.Signal()
      expect(yield* counts).toEqual([212, 221])
      yield* c.send.Global.Ping()
      expect(yield* counts).toEqual([312, 321])
      yield* c.interrupt
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it("a moved Activity finds its events at its new placement, and no others", () => {
  const program = check(channels)
  const right = program.mounts[program.locate(Right.Inner.activities.Relay)]!
  const find = (kind: "sends" | "emits", name: string) => Delivery.resolveEvent(right, kind, name).address
  expect(find("sends", "Sync/Inbox/Signal/")).toBe("Right/Inner/Sync/Inbox/Signal")
  expect(find("sends", "Right/Inner/Ping")).toBe("Right/Inner/Ping")
  expect(find("emits", "Global/Notice")).toBe("Global/Notice")
  for (const name of ["Notice/", "Left/Inner/Ping", "Ping"])
    expect(() => find("sends", name)).toThrow("UnknownEvent")
})

const Ring = Schema.TaggedStruct("Ring", {})
const Bell = Namespace.make("Bell", [Ring])
/** Its Activity can send five events with the tag Ring. The state keeps the last. */
const booth = ({ namespace }: Component.Context) => {
  const own = namespace([Ring])
  const inner = namespace("Inner", [Ring])
  const bell = namespace("Bell", [Ring])
  const Call = Activity.make("Call", {
    success: Schema.Void,
    sends: [Ring, own.Ring, inner.Ring, bell.Ring, Bell.Ring],
  })
  class Booth extends State.Atomic<Booth>()("Booth", {
    last: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static rules = Rules.of<typeof Booth>()(this, ({ invoke, on }) => [
      invoke(Call),
      on(Ring).update(Booth, () => ({ last: "Ring" })),
      on(own.Ring).update(Booth, () => ({ last: "its own Ring" })),
      on(inner.Ring).update(Booth, () => ({ last: "its own Inner/Ring" })),
      on(bell.Ring).update(Booth, () => ({ last: "its own Bell/Ring" })),
      on(Bell.Ring).update(Booth, () => ({ last: "Bell/Ring" })),
      on(Call.Done),
    ])
  }
  return { Booth, Call, own, inner }
}
let made: ReturnType<typeof booth>
const Booth = Component.make((context) => (made = booth(context)).Booth)
const { Call, own, inner } = made!
const Outer = Component.make(() => {
  class Pair extends State.Compound<Pair>()("Pair") {
    static states = States.make(() => [Inner])
  }
  class Inner extends Booth.as<Inner>()("Inner") {}
  return Pair
})
// Under an empty tag, the full address of its own Ring is "/Inner/Ring".
class Empty extends Outer.as<Empty>()("") {}
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Empty])
}
class Street extends State.Compound<Street>()("Street") {
  static states = States.make(() => [House])
}
const street = Statechart.make(Street)
const ring = Ring.make({})
for (const [name, event] of [
  ["its own Ring", Namespace.prepare(own.Ring, ring)],
  ["its own Inner/Ring", Namespace.prepare(inner.Ring, ring)],
  // Made in another place, with the same name and schema.
  ["Bell/Ring", Namespace.prepare(Namespace.make("Bell", [Ring]).Ring, ring)],
] as const)
  it.effect(`an Activity of a component sends ${name} and no other event with that tag`, () =>
    Effect.gen(function* () {
      const sent = yield* Deferred.make<void>()
      yield* street.register({
        activities: {
          Call: Call.of(({ send }) => Effect.andThen(send(event), Deferred.succeed(sent, undefined))),
        },
      })
      const client = (yield* street.client)(Statechart.id("one"))
      yield* client.start()
      yield* Deferred.await(sent)
      const frame = yield* client.snapshot
      expect(Option.getOrThrow(frame.at(Empty.Inner)).last).toBe(name)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it("a premature placement lookup can retry a lazy tuple after the later class initializes", () => {
  const Section = Component.make(({ namespace }) => {
    const e = namespace("Local", [Schema.TaggedStruct("Refresh", {})])
    const rules = Rules.of<typeof Section>()
    class Section extends State.Compound<Section>()("Section", { label: Schema.String }) {
      static states = States.make(() => [First, Later])
      static rules = rules(this, ({ on }) => [on(e.Refresh)])
    }
    class First extends State.Atomic<First>()("First") {}
    return Section
  })
  class Shelf extends Section.as<Shelf>()("Shelf") {}
  expect(new Shelf({ label: "early" }).label).toBe("early")
  expect(Schema.decodeSync(Shelf)({ _tag: "Shelf", label: "decoded" })).toBeInstanceOf(Shelf)
  expect(Shelf.events.Local.Refresh.prefix).toBe("Shelf/Local/")
  expect(() => Shelf.Later).toThrow(ReferenceError)
  class Later extends State.Atomic<Later>()("Later") {}
  expect(new Shelf.Later()._tag).toBe("Later")
  const chart = Statechart.make(Shelf, {
    accepts: [Shelf.events.Local.Refresh],
    input: Schema.String,
    init: ({ input }) => [new Shelf({ label: input })],
  })
  expect(chart.paths.get(Shelf.Later)).toBe("Later")
  expect(chart.paths.get(Shelf.First)).toBe("First")
})

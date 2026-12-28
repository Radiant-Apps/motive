import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import {
  Activity,
  Component,
  Namespace,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { compile, type Delivery, Engine } from "@radiantops/motive/driver"
import * as ReadModel from "../src/ReadModel.js"
import { causeOf, failing, failure, inspect, saved, stepCauses, until, untraced } from "./step-causes.js"

const memory = (trace: boolean) => StatechartEngine.layerMemoryWith({ trace })
stepCauses((charts, { trace }) => Layer.provideMerge(charts, memory(trace)), { work: false })

const Bell = Schema.TaggedStruct("Timer", {})
const Hall = Namespace.make("Hall", [Bell])
function room({ namespace }: Component.Context) {
  const local = namespace(["Wall", "Clock"], [Bell])
  const Relay = Activity.make("Relay", { success: Schema.Void, sends: [local.Timer, Hall.Timer] })
  class Room extends State.Atomic<Room>()("Room") {
    static rules = Rules.of<typeof Room>()(this, ({ invoke, on }) => [
      invoke(Relay),
      on(Relay.Done),
      on(local.Timer),
      on(Hall.Timer),
    ])
  }
  const relay = Relay.of(({ send }) =>
    Effect.gen(function* () {
      yield* send(local.Timer)
      yield* send(Hall.Timer)
    }),
  )
  return { Room, relay }
}
let made: ReturnType<typeof room>
const Room = Component.make((context) => (made = room(context)).Room)
const Floor = Component.make(() => {
  class Floor extends State.Compound<Floor>()("Floor") {
    static states = States.make(() => [Inner])
  }
  class Inner extends Room.as<Inner>()("Inner") {}
  return Floor
})
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Upper])
}
class Upper extends Floor.as<Upper>()("Upper") {}
const house = Statechart.make(House, { accepts: [Upper.Inner.events.Wall.Clock.Timer, Hall.Timer] })

for (const trace of [true, false])
  it.live(
    `only the trace tells apart two events that an Activity sends ${trace ? "with" : "without"} it`,
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* house.register({ activities: { Relay: made.relay } })
        yield* engine.start(house.name, "one")
        yield* until(house.name, "one", 4)
        const names = ["Upper/Inner/Wall/Clock/Timer", "Hall/Timer"]
        for (const _tag of names) yield* engine.send(house.name, "one", { _tag })
        const model = ReadModel.projectStatechart(house)
        const causes = (yield* saved(house.name, "one")).map((row) => causeOf(model, row))
        const commands = (tags: readonly string[]) => tags.map((tag) => ({ _tag: "External", tag }))
        // This chart has no timer, so even the bare name is that of a command.
        expect(causes.slice(1, 3)).toEqual(commands(trace ? names : ["Timer", "Timer"]))
        expect(causes.slice(4)).toEqual(commands(names))
      }).pipe(Effect.provide(memory(trace))),
  )

// The memory engine keeps what an Activity sends as it is. The engine also has an
// event `Outcome`, but always in JSON.
const Counted = Schema.TaggedStruct("Outcome", { count: Schema.BigInt })
const Noted = Schema.TaggedStruct("Noted", { count: Schema.Int })
const Measure = Activity.make("Measure", { success: Schema.Void, sends: [Counted, Noted] })
class Scale extends State.Atomic<Scale>()("Scale") {
  static rules = Rules.of<typeof Scale>()(this, ({ invoke, on }) => [
    invoke(Measure),
    on(Measure.Done),
    on(Counted),
    on(Noted),
  ])
}
const scale = Statechart.make(Scale)

it.live("an event with a value that is not JSON keeps its step, and says that its data is missing", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* scale.register({
      activities: {
        Measure: Measure.of(({ send }) =>
          Effect.gen(function* () {
            yield* send(Counted, { count: 7n })
            yield* send(Noted, { count: 7 })
          }),
        ),
      },
    })
    yield* engine.start(scale.name, "one")
    yield* until(scale.name, "one", 4)
    const model = ReadModel.projectStatechart(scale)
    const [, counted, noted] = yield* saved(scale.name, "one")
    for (const row of [counted!, untraced(counted!)]) {
      expect(causeOf(model, row)).toEqual({ _tag: "External", tag: "Outcome" })
      const { cause } = inspect(model, row).views.step
      expect(cause).toMatchObject({ event: { _tag: "Outcome" }, dataOmitted: true })
      expect(cause.event).not.toHaveProperty("count")
    }
    const { cause } = inspect(model, noted!).views.step
    expect(cause.event).toEqual({ _tag: "Noted", count: 7 })
    expect(cause).not.toHaveProperty("dataOmitted")
  }).pipe(Effect.provide(memory(true))),
)

for (const nested of [false, true])
  it.live(
    `an error that throws while it is read changes no later read${nested ? " (as a cause)" : ""}`,
    () => {
      let readable = false
      const broken = Object.defineProperty(new Error(), "message", {
        get() {
          if (readable) return "paper jam"
          throw new Error("unreadable")
        },
      })
      const defect = nested ? new Error("outer", { cause: broken }) : broken
      return Effect.gen(function* () {
        // The step stays readable. The second read is of the same step, and the third of another machine.
        for (const id of ["one", "one", "two"])
          expect((yield* failure(id)).cause).toEqual([{ _tag: "Die" }])
        readable = true
        const inner = { name: "Error", message: "paper jam" }
        const shown = nested ? { name: "Error", message: "outer", cause: inner } : inner
        // Effect shares this encoder with everybody else who uses it.
        expect(yield* Schema.encodeEffect(Schema.Defect())(defect)).toEqual(shown)
        expect((yield* failure("one")).cause).toEqual([{ _tag: "Die", defect: shown }])
      }).pipe(Effect.provide(Layer.provideMerge(failing(defect), memory(true))))
    },
  )

// Only a whole delivery could be the engine's.
const Outcome = Schema.TaggedStruct("Outcome", {
  mountId: Schema.String,
  packet: Schema.optionalKey(Schema.Json),
})
const WaitRetry = Schema.TaggedStruct("WaitRetry", {})
const Wait = Activity.make("Wait", { success: Schema.Void })
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = Rules.of<typeof Desk>()(this, ({ invoke, on }) => [
    invoke(Wait),
    on(Wait.Done),
    on(Outcome),
    on(WaitRetry),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Outcome, WaitRetry] })

it.effect("a command with the ID of some work is not taken for its result", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* desk.register({ activities: { Wait: () => Effect.never } })
    yield* engine.start(desk.name, "one")
    const mountId = compile(desk).mounts[0]!.id
    const packet: Delivery.Finish = {
      _tag: "Finish",
      ref: "ref",
      attempt: 1,
      epoch: 1,
      delivery: 1,
      through: 0,
    }
    for (const event of [{ mountId }, { mountId, packet }])
      yield* engine.send(desk.name, "one", { _tag: "Outcome", ...event })
    yield* engine.send(desk.name, "one", { _tag: "WaitRetry" })
    const model = ReadModel.projectStatechart(desk)
    const [, some, whole, retry] = yield* saved(desk.name, "one")
    expect(causeOf(model, some!)).toEqual({ _tag: "External", tag: "Outcome" })
    expect(causeOf(model, whole!)).toEqual({ _tag: "Uncertain", tag: "Outcome" })
    // This Activity is never tried again.
    expect(causeOf(model, retry!)).toEqual({ _tag: "External", tag: "WaitRetry" })
  }).pipe(Effect.provide(memory(false))),
)

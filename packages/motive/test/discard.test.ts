import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Logger, References, Schema } from "effect"
import { Rules, State, StatechartEngine as Engine, Statechart, Timer } from "@radiantops/motive"
import { Engine as Driver } from "@radiantops/motive/driver"
import {
  below,
  busy,
  charts,
  childFails,
  closes,
  ends,
  interrupted,
  inTurn,
  parks,
  redriven,
} from "./discard.js"

const host = charts.pipe(Layer.provideMerge(Engine.layerMemory))

it.live("a send that is discarded does not wait for its machine", () => busy(host), 12_000)
it.live(
  "an event is kept if its machine parks after taking it, and a parked machine takes none",
  () => parks(host),
  12_000,
)
it.live(
  "an event is kept if a machine above parks after it was taken, and then none is taken below",
  () => below(host),
  12_000,
)
it.live("a command comes after the events that were taken before it", () => inTurn(host), 12_000)
for (const by of ["an Activity", "a child", "a timer"] as const)
  it.live(
    "what ends a state comes after the events that were taken before: " + by,
    () => ends(host, by),
    12_000,
  )
it.live("a redrive of the parent does not wait for the events of its child", () => redriven(host), 12_000)

it.live("an event that fails in a child ends the child", () => childFails(host), 12_000)
it.live("an interrupt says which events it has dropped", () => interrupted(host), 12_000)

for (const waiting of ["the cleanup of a handler", "a message of the parent"] as const)
  it.live("closing the engine ends the wait for an event of " + waiting, () => closes(host, waiting))

const Ring = Schema.TaggedStruct("Ring", {})
const Soon = Timer.relative("Soon")
class Bell extends State.Atomic<Bell>()("Bell") {
  static rules = Rules.of<typeof Bell>()(this, ({ arm, on }) => [arm(Soon), on([Ring, Soon.Done])])
}
const bell = Statechart.make(Bell, { accepts: [Ring] })

it.live("an event is dropped if its machine cannot start because of another parked machine", () => {
  const logs: unknown[] = []
  const logger = Logger.make(({ message, fiber }) => {
    logs.push([...[message].flat().slice(0, 1), fiber.getRef(References.CurrentLogAnnotations)])
  })
  const target = { chartName: bell.name, instanceId: "bell" }
  const other = new Driver.InstanceParked({ ...target, instanceId: "other", incidentId: "one" })
  /** What gives the timer its duration. */
  let soon: Effect.Effect<"1 day"> = Effect.die(other)
  const layer = bell
    .toLayer({ timers: { Soon: () => Effect.suspend(() => soon) } })
    .pipe(Layer.provideMerge(Engine.layerMemory), Layer.provideMerge(Logger.layer([logger])))
  return Effect.gen(function* () {
    const engine = yield* Driver.StatechartEngine
    yield* engine.send(target.chartName, target.instanceId, Ring.make({}), {
      discard: true,
      messageId: "first",
    })
    while (!logs.length) yield* Effect.sleep("5 millis")
    expect(logs).toEqual([["Dropped an accepted command", { ...target, event: "Ring" }]])
    soon = Effect.succeed("1 day")
    expect(yield* engine.send(target.chartName, target.instanceId, Ring.make({}))).toMatchObject({
      outcome: "Handled",
    })
  }).pipe(Effect.provide(layer), Effect.timeout("5 seconds"))
})

const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = Rules.of<typeof Desk>()(this, ({ arm, on }) => [arm(Soon), on([Note, Soon.Done])])
}
const desk = Statechart.make(Desk, { accepts: [Note] })

it.live("the log leaves out the key of an event that is dropped because of it", () => {
  const logs: string[] = []
  const logger = Logger.make(({ message }) => void logs.push(JSON.stringify(message)))
  return Effect.gen(function* () {
    const engine = yield* Driver.StatechartEngine
    const [started, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    yield* desk.register({
      timers: {
        Soon: () =>
          Effect.as(Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(go)), "1 day"),
      },
    })
    const post = (n: number) =>
      engine.send(desk.name, "one", Note.make({ n }), { discard: true, messageId: "private-123456" })
    yield* post(1)
    yield* Deferred.await(started)
    yield* post(2)
    yield* Deferred.succeed(go, undefined)
    yield* engine.send(desk.name, "one", Note.make({ n: 3 }))
    expect(logs).toEqual([JSON.stringify(["Dropped an accepted command", "Conflict"])])
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provideMerge(Engine.layerMemory, Logger.layer([logger]))),
    Effect.timeout("5 seconds"),
  )
})

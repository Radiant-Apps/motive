// An Activity has returned, but its worker pauses before it hands the result over. Its machine can park in that
// time, and an operator can even resolve that.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Option, Schedule, Schema } from "effect"
import { vi } from "vitest"
import { Activity, Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import type * as ActivityHost from "../src/ActivityHost.js"

let pause = Effect.void as Effect.Effect<unknown>
let handedOver = () => {}
vi.mock("../src/ActivityHost.js", async (load) => {
  const real = await load<typeof ActivityHost>()
  const run: typeof real.run = (host) =>
    real.run({
      ...host,
      submit: (s) =>
        "finish" in s
          ? Effect.andThen(
              Effect.suspend(() => pause),
              Effect.suspend(() => {
                handedOver()
                return host.submit(s)
              }),
            )
          : host.submit(s),
    })
  return { ...real, run }
})

const Go = Schema.TaggedStruct("Go", {})
let works = false
const Write = Activity.make("Write", { success: Schema.String })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Write),
    on(Write.Done).update(Desk, ({ event }) => ({ text: event.value })),
    on(Go).when(() => {
      if (!works) throw new Error("offline")
      return true
    }),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Go] })
const soon = Effect.sleep("20 millis")
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.repeat(read, { until: done, schedule: Schedule.spaced("1 millis") })

/** A desk whose first Activity has returned and pauses until `resume`. The second one never returns. */
const paused = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const there = yield* Deferred.make<void>()
  const on = yield* Deferred.make<void>()
  const over = yield* Deferred.make<void>()
  let runs = 0
  pause = Effect.suspend(() =>
    runs === 1 ? Effect.andThen(Deferred.succeed(there, undefined), Deferred.await(on)) : Effect.void,
  )
  handedOver = () => Deferred.doneUnsafe(over, Effect.void)
  yield* desk.register({
    activities: {
      Write: () => Effect.suspend(() => (++runs === 2 ? Effect.never : Effect.succeed("run " + runs))),
    },
  })
  yield* engine.start(desk.name, "one")
  yield* Deferred.await(there)
  return {
    runs: Effect.sync(() => runs),
    resume: Deferred.succeed(on, undefined).pipe(
      Effect.andThen(Deferred.await(over)),
      Effect.andThen(soon),
    ),
    park: Effect.gen(function* () {
      works = false
      yield* engine.send(desk.name, "one", Go.make({}), { discard: true })
      yield* until(ops.listParked(desk.name), (all) => all.length > 0)
      works = true
    }),
    redrive: Effect.gen(function* () {
      const [incident] = yield* ops.listParked(desk.name)
      const { target, incidentId } = incident!
      return (yield* ops.redriveParked({ target, expectedIncidentId: incidentId })).outcome
    }),
    text: Effect.map(engine.snapshot(desk.name, "one"), (it) => Option.getOrThrow(it.at(Desk)).text),
  }
})

it.live("a result that comes after a whole redrive does not count as that of the new worker", () =>
  Effect.gen(function* () {
    const { park, redrive, resume, runs, text } = yield* paused
    yield* park
    expect(yield* redrive).toBe("ReplayCommitted")
    // The new worker starts only once the first one has ended.
    yield* resume
    yield* until(runs, (count) => count === 2)
    // It is still at work, so the next redrive has to start it again.
    yield* park
    expect(yield* redrive).toBe("ReplayCommitted")
    expect(yield* until(text, (value) => value !== "")).toBe("run 3")
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

it.live("a result that comes after its machine has parked is kept", () =>
  Effect.gen(function* () {
    const { park, redrive, resume, runs, text } = yield* paused
    yield* park
    yield* resume
    expect(yield* redrive).toBe("ReplayCommitted")
    expect(yield* until(text, (value) => value !== "")).toBe("run 1")
    yield* soon
    expect(yield* runs).toBe(1)
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

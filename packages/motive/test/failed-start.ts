// A child that cannot start parks its parent on an engine that saves its work. The
// memory engine has no such case: there the child ends, and its parent hears of it.
import { expect } from "@effect/vitest"
import { Effect, Layer, Schedule, Schema } from "effect"
import { Retry, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Ask = Schema.TaggedStruct("Ask", {})
const Told = Schema.TaggedStruct("Told", {})
const Fail = Schema.TaggedStruct("Fail", {})
const Break = Timer.relative("Break")
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk") {
  static states = States.make(() => [Serving, Sick])
}
class Serving extends State.Atomic<Serving>()("Serving") {
  static rules = clerkRules(this, ({ arm, on }) => [
    arm(Break),
    on(Break.Done),
    on(Ask).emit(Told),
    on(Fail, Sick, () => "sick"),
  ])
}
class Sick extends State.Error<Sick>()("Sick", Schema.String) {}
const clerk = Statechart.make(Clerk, { accepts: [Ask, Fail] })

const Again = Retry.make("Again")
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  heard: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = deskRules(this, ({ spawn, on }) => [
    spawn(clerk).retry(Again),
    on(Ask).send(clerk.events.Ask),
    on(Fail).send(clerk.events.Fail),
    on(clerk.emits.Told).update(Desk, ({ state }) => ({ heard: state.heard + 1 })),
    on([clerk.Error, clerk.Defect]),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Ask, Fail] })

/** The clerk asks this service of the app each time it starts. */
const service = { down: false, calls: 0 }
export const charts = Layer.merge(
  clerk.toLayer({
    timers: {
      Break: () =>
        Effect.suspend(() => {
          service.calls++
          return service.down ? Effect.die(new Error("No roster")) : Effect.succeed("1 hour")
        }),
    },
  }),
  desk.toLayer({ retries: { Again: () => Effect.succeed(Schedule.recurs(1)) } }),
)

function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    let value = yield* read
    while (!done(value)) {
      yield* Effect.sleep("5 millis")
      value = yield* read
    }
    return value
  })
}

/** A redrive starts the child although its parent is still parked, and then the parent goes on. */
export function failedStart<E>(layer: Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>) {
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const parked = Effect.map(
      until(ops.listParked(desk.name), (all) => all.length > 0),
      ([incident]) => {
        expect(incident!.duties).toMatchObject([{ kind: "Birth", state: "Failed" }])
        return incident!
      },
    )
    const redrive = ({ target, incidentId }: Engine.Incident) =>
      Effect.gen(function* () {
        const requestId = "after " + incidentId
        yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId })
        const answer = yield* until(ops.disposition(target, requestId), (d) => d?.outcome !== "Queued")
        return answer?.outcome
      })
    const works = (heard: number, attempt: number) =>
      Effect.gen(function* () {
        yield* engine.send(desk.name, "one", Ask.make({}))
        const frame = yield* until(
          engine.snapshot(desk.name, "one"),
          ({ states }) => (states[0] as Desk).heard === heard,
        )
        expect(frame.children).toMatchObject([{ status: "Running", attempt }])
      })

    Object.assign(service, { down: true, calls: 0 })
    yield* engine.start(desk.name, "one")
    // The service is still down for the first redrive.
    expect(yield* redrive(yield* parked)).toBe("StillParked")
    service.down = false
    expect(yield* redrive(yield* parked)).toBe("ReplayCommitted")
    yield* works(1, 1)
    expect(service.calls).toBe(3)

    // The parent's retry starts the child again, and that start fails too.
    service.down = true
    yield* engine.send(desk.name, "one", Fail.make({}))
    const second = yield* parked
    service.down = false
    expect(yield* redrive(second)).toBe("ReplayCommitted")
    yield* works(2, 2)
    expect(service.calls).toBe(5)
    expect(yield* ops.listParked(desk.name)).toEqual([])
  }).pipe(Effect.provide(layer))
}

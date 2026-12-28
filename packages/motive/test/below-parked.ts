// While a machine is parked, no step of a machine below it can be saved. Its
// handlers must not run again and again for a step that cannot happen.
import { expect } from "@effect/vitest"
import { Clock, Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"

const Said = Activity.make("Said", { success: Schema.Void })
const Lunch = Timer.relative("Lunch")
const Return = Timer.relative("Return")
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk") {
  static states = States.make(() => [Serving, Eating])
}
class Serving extends State.Atomic<Serving>()("Serving") {
  static rules = clerkRules(this, ({ arm, on }) => [arm(Lunch), on(Lunch.Done, Eating)])
}
class Eating extends State.Atomic<Eating>()("Eating") {
  static rules = clerkRules(this, ({ arm, on }) => [arm(Return), on(Return.Done)])
}
const clerk = Statechart.make(Clerk)

const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ spawn, on, invoke }) => [
    spawn(clerk),
    on(clerk.Defect),
    invoke(Said),
    on(Said.Done),
  ])
}
const desk = Statechart.make(Desk)

/** The desk parks when its mail fails. `asked` counts the calls that the clerk's step for lunch makes. */
const app = { mail: Effect.void as Effect.Effect<void>, asked: 0 }
export const charts = Layer.merge(
  clerk.toLayer({
    timers: { Lunch: () => "5 minutes", Return: () => Effect.sync(() => (app.asked++, "1 hour")) },
  }),
  desk.toLayer({ activities: { Said: () => Effect.suspend(() => app.mail) } }),
)

/** Move the test clock. The database works in real time and needs a turn after each step. */
const step = (millis: number) =>
  Effect.andThen(TestClock.adjust(millis), TestClock.withLive(Effect.sleep("5 millis")))
const tick = step(100)
const pass = (seconds: number) => Effect.repeat(step(1000), { times: seconds - 1 })
function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    let value = yield* read
    while (!done(value)) {
      yield* tick
      value = yield* read
    }
    return value
  })
}

/** A step of the clerk that comes due while the desk is parked happens as soon as the desk works again. */
export function belowParked<E>(layer: Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>) {
  return Effect.gen(function* () {
    const fail = yield* Deferred.make<void>()
    Object.assign(app, {
      mail: Effect.andThen(Deferred.await(fail), Effect.die(new Error("No mail"))),
      asked: 0,
    })
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* engine.start(desk.name, "one")
    const parent = yield* engine.snapshot(desk.name, "one")
    const child = engine.snapshot(clerk.name, Identity.child(parent.children[0]!))
    yield* until(Effect.option(child), (found) => found._tag === "Some")
    yield* Deferred.succeed(fail, undefined)
    const [incident] = yield* until(ops.listParked(desk.name), (all) => all.length > 0)

    yield* TestClock.adjust("5 minutes")
    yield* pass(10)
    // An engine may try the step once before it finds out.
    const tried = app.asked
    expect(tried).toBeLessThanOrEqual(1)
    yield* pass(10)
    expect(app.asked).toBe(tried)

    // A redrive that takes its time is no reason to try again either.
    const sent = yield* Deferred.make<void>()
    app.mail = Deferred.await(sent)
    const { target, incidentId } = incident!
    yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "retry" })
    yield* pass(10)
    expect(app.asked).toBe(tried)
    expect((yield* child).seq).toBe(1)

    const start = yield* Clock.currentTimeMillis
    yield* Deferred.succeed(sent, undefined)
    expect((yield* until(child, ({ seq }) => seq > 1)).states[1]).toBeInstanceOf(Eating)
    // By now, a pause between two tries would be a minute long.
    expect((yield* Clock.currentTimeMillis) - start).toBeLessThan(20_000)
    expect(app.asked).toBe(tried + 1)
  }).pipe(Effect.provide(layer))
}

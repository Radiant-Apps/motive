// A machine parks while the last event in its line lets go of a waiting Activity. That Activity ends at once, so the
// list of what a redrive has to start again must exist before that. Otherwise nothing ever starts it again.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Rules,
  State,
  StatechartEngine as Memory,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Note = Schema.TaggedStruct("Note", {})
const Tell = Schema.TaggedStruct("Tell", {})
const Alarm = Timer.relative("Alarm")
const Errand = Activity.make("Errand", { input: Schema.Struct({}), success: Schema.Void })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Working, Ready])
  static rules = rules(this, ({ arm, on }) => [
    arm(Alarm),
    on(Alarm.Done),
    on(Note),
    on(Tell).restart(Alarm),
  ])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Errand, () => ({})),
    on([Errand.Done, Errand.Error], Ready),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready") {}
const desk = Statechart.make(Desk, { accepts: [Note, Tell] })

it.effect("redrive restarts an Activity waiting behind the discarded event that parks its machine", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const deciding = yield* Deferred.make<void>()
    const fail = yield* Deferred.make<void>()
    const sending = yield* Deferred.make<void>()
    const stopped = yield* Deferred.make<void>()
    let runs = 0
    let arms = 0
    yield* desk.register({
      timers: {
        Alarm: () =>
          ++arms === 2
            ? Deferred.succeed(deciding, undefined).pipe(
                Effect.andThen(Deferred.await(fail)),
                Effect.andThen(Effect.die("offline")),
              )
            : 60000,
      },
      activities: {
        Errand: () =>
          Effect.gen(function* () {
            if (++runs > 1) return
            yield* Deferred.await(deciding)
            yield* Deferred.succeed(sending, undefined)
            yield* engine
              .send(desk.name, "one", Note.make({}))
              .pipe(Effect.exit, Effect.ensuring(Deferred.succeed(stopped, undefined)))
          }),
      },
    })
    yield* engine.start(desk.name, "one")
    yield* engine.send(desk.name, "one", Tell.make({}), { discard: true })
    yield* Deferred.await(sending)
    // Let the Activity reach the back of the queue while Tell still holds its turn.
    yield* TestClock.adjust(0)
    expect(yield* Deferred.isDone(stopped)).toBe(false)
    expect(runs).toBe(1)
    yield* Deferred.succeed(fail, undefined)
    yield* Deferred.await(stopped)
    const [incident] = yield* ops.listParked(desk.name)
    const { target, incidentId } = incident!
    expect(
      (yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "again" })).outcome,
    ).toBe("ReplayCommitted")
    yield* TestClock.adjust(0)
    expect((yield* engine.snapshot(desk.name, "one")).states.some((state) => state instanceof Ready)).toBe(
      true,
    )
    expect(runs).toBe(2)
  }).pipe(Effect.provide(Memory.layerMemory)),
)

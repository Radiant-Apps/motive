import { decision } from "./decision-fault.js"
// A machine parks while the last event in its line lets go of a waiting Activity. That Activity ends at once, so the
// list of what a redrive has to start again must exist before that. Otherwise nothing ever starts it again.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, References, Schema } from "effect"
import { Activity, Rules, State, StatechartEngine as Memory, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Note = Schema.TaggedStruct("Note", {})
const Tell = Schema.TaggedStruct("Tell", {})
const Errand = Activity.make("Errand", { input: Schema.Struct({}), success: Schema.Void })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Working, Ready])
  static rules = rules(this, ({ on }) => [on(Note), on(Tell)])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Errand, () => ({})),
    on([Errand.Done, Errand.Error], Ready),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready") {}
const desk = Statechart.make(Desk, { accepts: [Note, Tell] })

/** A decision of the desk fails after so many turns of the scheduler. */
const trial = (turns: number) => {
  const go = Deferred.makeUnsafe<void>()
  let [runs, tells] = [0, 0]
  const layer = desk
    .toLayer({
      activities: {
        Errand: () =>
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            if (++runs > 1) return
            yield* Deferred.await(go)
            // It waits behind the events in line, and ends whatever the answer is.
            yield* Effect.exit(engine.send(desk.name, "one", Note.make({})))
          }),
      },
    })
    .pipe(Layer.provideMerge(Memory.layerMemory))
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* engine.start(desk.name, "one")
    yield* engine.send(desk.name, "one", Tell.make({}))
    yield* Effect.sleep(1)
    // With the fiber of this sender, the mailbox is free for a moment between two events.
    yield* Effect.forEach(
      Array.from({ length: 12 }),
      () => engine.send(desk.name, "one", Note.make({}), { discard: true }),
      { discard: true },
    ).pipe(Effect.provideService(References.MaxOpsBeforeYield, 1))
    yield* Deferred.succeed(go, undefined)
    for (let i = 0; i < turns; i++) yield* Effect.yieldNow
    yield* decision(desk.name, () => (++tells > 1 ? Effect.void : Effect.die("offline")))
    let [incident] = yield* ops.listParked(desk.name)
    while (!incident) {
      yield* Effect.sleep(1)
      ;[incident] = yield* ops.listParked(desk.name)
    }
    const { target, incidentId } = incident
    yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "again" })
    while (!(yield* engine.snapshot(desk.name, "one")).states.some((state) => state instanceof Ready))
      yield* Effect.sleep(1)
    return true
  }).pipe(
    Effect.provide(layer),
    Effect.timeoutOrElse({ duration: "4 seconds", orElse: () => Effect.succeed(false) }),
  )
}
it.live(
  "a redrive starts the Activity again, whenever the machine parks",
  () =>
    Effect.gen(function* () {
      const turns = Array.from({ length: 6 }, (_, n) => n)
      expect(yield* Effect.forEach(turns, trial)).toEqual(turns.map(() => true))
    }),
  30_000,
)

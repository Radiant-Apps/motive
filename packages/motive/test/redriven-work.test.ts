import { decision } from "./decision-fault.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  Timer,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import {
  besideParked,
  charts,
  clerk,
  closed,
  does,
  host,
  hour,
  isAlone,
  offline,
  open,
  redriven,
  shop,
} from "./redriven-work.js"

const memory = charts.pipe(Layer.provideMerge(Engine.layerMemory))
const soon = Effect.sleep("20 millis")

for (const [what, test] of Object.entries(redriven))
  it.live("a redrive takes " + what + " again", () => host(test, memory))

it.live("a redrive tells the parent of a child that still cannot start", () =>
  host(
    Effect.gen(function* () {
      const { parked, redrive, reaches } = yield* closed
      const incident = yield* parked()
      does.alone = hour
      yield* redrive(incident)
      yield* reaches(isAlone)
    }),
    memory,
  ),
)

for (const event of [false, true])
  it.live(
    `a step that fails after its machine has parked is not lost, ${event ? "for an accepted event" : "for a timer"}`,
    () =>
      host(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const begun = yield* Deferred.make<void>()
          const go = yield* Deferred.make<void>()
          const { parked, redrive, reaches } = yield* open(shop.name, {
            ...(!event && { soon: Effect.succeed(0) }),
            alone: Deferred.succeed(begun, undefined).pipe(
              Effect.andThen(Deferred.await(go)),
              Effect.andThen(offline),
            ),
          })
          if (event) yield* engine.send(shop.name, "one", { _tag: "Leave" }, { discard: true })
          yield* Deferred.await(begun)
          does.opened = offline
          yield* decision(shop.name, () => does.opened)
          yield* parked()
          yield* Deferred.succeed(go, undefined)
          const incident = yield* parked(2)
          does.opened = Effect.void
          does.alone = hour
          yield* redrive(incident)
          yield* reaches(isAlone)
        }),
        memory,
      ),
  )

for (const event of [false, true])
  it.live(
    `a step is not lost if a handler of it reads a parked machine, ${event ? "for an accepted event" : "for a timer"}`,
    () => host(besideParked(event), memory),
  )

for (const [what, leaves, ends] of [
  ["starts after a redrive", false, false],
  ["never starts if the redrive makes its parent leave", true, false],
  ["never starts if an operator interrupts its parent", false, true],
] as const)
  it.live("a child that an event would start waits for the incident of its parent, and " + what, () =>
    host(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const begun = yield* Deferred.make<void>()
        const go = yield* Deferred.make<void>()
        let starts = 0
        const start = (then: Effect.Effect<number>) =>
          Effect.suspend(() => {
            starts++
            return then
          })
        const { parked, reaches } = yield* open(shop.name, {
          clerk: start(
            Deferred.succeed(begun, undefined).pipe(
              Effect.andThen(Deferred.await(go)),
              Effect.andThen(offline),
            ),
          ),
          alone: offline,
        })
        const enter = engine.send(shop.name, "one", { _tag: "Enter" })
        yield* enter
        yield* Deferred.await(begun)
        const { children } = yield* engine.snapshot(shop.name, "one")
        const id = Identity.child(children[0]!)
        // The event for the child waits, because its first start is still going on.
        yield* enter
        yield* soon
        yield* Deferred.succeed(go, undefined)
        const { target, incidentId } = yield* parked()
        const request = { target, expectedIncidentId: incidentId }
        does.clerk = start(leaves ? offline : hour)
        yield* soon
        expect(starts).toBe(1)
        if (leaves) does.alone = hour
        expect(yield* ends ? ops.interruptParked(request) : ops.redriveParked(request)).toMatchObject({
          outcome: ends ? "Interrupted" : "ReplayCommitted",
        })
        yield* soon
        expect(starts).toBe(ends ? 1 : 2)
        if (leaves) yield* reaches(isAlone)
        else if (!ends)
          expect(yield* engine.snapshot(clerk.name, id)).toMatchObject({ _tag: "Running", seq: 2 })
      }),
      memory,
    ),
  )

// Each of these steps is taken by other work. A redrive of that work has to take the step too, not wait for itself.
it.live("a redrive of an event for a child takes the step that its failed start leads to", () =>
  host(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const begun = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      let starts = 0
      const { parked, redrive, reaches } = yield* open(shop.name, {
        // The first clerk is slow to leave, so the event is the first to start the next one.
        clerk: Effect.suspend(() =>
          ++starts > 1
            ? offline
            : Effect.andThen(Deferred.succeed(begun, undefined), Effect.never).pipe(
                Effect.ensuring(Deferred.await(go)),
              ),
        ),
        alone: offline,
      })
      yield* engine.send(shop.name, "one", { _tag: "Enter" })
      yield* Deferred.await(begun)
      yield* engine.send(shop.name, "one", { _tag: "Swap" })
      yield* engine.send(shop.name, "one", { _tag: "Enter" })
      const incident = yield* parked()
      expect(incident.duties).toContainEqual(expect.objectContaining({ kind: "Send", state: "Failed" }))
      does.alone = hour
      yield* redrive(incident).pipe(Effect.ensuring(Deferred.succeed(go, undefined)))
      expect(starts).toBe(3)
      yield* reaches(isAlone)
    }),
    memory,
  ),
)

const Enter = Schema.TaggedStruct("Enter", {})
const Table = Resource.make("Table", { key: Schema.String, resource: Schema.String })
const Eat = Activity.make("Eat", {
  input: Schema.Struct({ table: Table.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Gone = Timer.relative("Gone", { input: Schema.String }).each("Meal")
const Meal = Resource.make("Meal", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Gone),
)
const Cook = Activity.make("Cook", { success: Meal.Output })
let places = () => 1
class Diner extends State.Atomic<Diner>()("Diner") {
  static rules = Rules.of<typeof Diner>()(this, ({ provide, invoke, on }) => [
    provide(Table, { capacity: () => places() }),
    invoke(Eat, () => ({ table: Table.acquire("one") })),
    on([Eat.Done, Eat.Error, Enter]),
  ])
}
const diner = Statechart.make(Diner, { accepts: [Enter] })
class Kitchen extends State.Atomic<Kitchen>()("Kitchen") {
  static rules = Rules.of<typeof Kitchen>()(this, ({ provide, invoke, on }) => [
    provide(Meal, { capacity: () => places() }),
    invoke(Cook),
    on([Cook.Done, Cook.Error]),
  ])
}
const kitchen = Statechart.make(Kitchen)
/** The next step works, and the one after that fails. */
const once = () => {
  places = () => {
    throw new Error("no places")
  }
  return 1
}
for (const [what, kind, chart] of [
  ["gives a free slot to an Activity that waited", "Wake", diner.name],
  ["expires what an Activity has published", "Expiry", kitchen.name],
] as const)
  it.effect("a redrive of the work that " + what + " takes that step", () =>
    host(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const done = yield* Deferred.make<void>()
        const finish = Effect.asVoid(Deferred.succeed(done, undefined))
        const settled = yield* Deferred.make<void>()
        places = () => (chart === diner.name ? 0 : 1)
        yield* diner.register({ activities: { Eat: () => finish } }).pipe(
          Effect.provide(
            Table.toLayer({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        )
        yield* kitchen
          .register({
            activities: { Cook: () => Effect.succeed("soup") },
            timers: { Gone: () => 10 },
          })
          .pipe(
            Effect.provide(
              Meal.toLayer({
                prepare: () => Effect.succeed("one"),
                abandon: () => Effect.void,
                settle: ({ _tag }) => {
                  if (_tag === "Expire") return finish
                  places = once
                  return Effect.asVoid(Deferred.succeed(settled, undefined))
                },
              }),
            ),
          )
        yield* engine.start(chart, "one")
        if (chart === diner.name) {
          places = once
          yield* engine.send(chart, "one", Enter.make({}))
        } else {
          // Let the Resource expire once the result of its Activity has taken its step.
          yield* Deferred.await(settled)
          yield* Effect.repeat(Effect.yieldNow, { until: () => places !== once })
          yield* TestClock.adjust(10)
        }
        const [incident] = yield* ops
          .listParked(chart)
          .pipe(Effect.repeat({ until: (all) => !!all.length }))
        expect(incident!.duties).toContainEqual(expect.objectContaining({ kind, state: "Failed" }))
        places = () => 1
        const { target, incidentId } = incident!
        expect(yield* ops.redriveParked({ target, expectedIncidentId: incidentId })).toMatchObject({
          outcome: "ReplayCommitted",
        })
        yield* Deferred.await(done)
      }),
      memory,
    ),
  )

class Kiosk extends State.Atomic<Kiosk>()("Kiosk") {
  static rules = Rules.of<typeof Kiosk>()(this, ({ spawn }) => [spawn(clerk)])
}
const kiosk = Statechart.make(Kiosk)
it.live("a child that cannot start is in the incident once if its parent has no rule for that", () =>
  host(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      does.clerk = offline
      yield* kiosk.register()
      yield* engine.start(kiosk.name, "one")
      yield* soon
      const [incident] = yield* ops.listParked(kiosk.name)
      expect(incident?.duties).toMatchObject([{ kind: "ChildOutcome", state: "Failed" }])
    }),
    memory,
  ),
)

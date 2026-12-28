// `interruptParked` answers `Interrupted` once the machine has ended, on every engine. What the machine still owes
// can fail again after that and retries independently.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Say = Schema.TaggedStruct("Say", {})
const Said = Schema.TaggedStruct("Said", {})
const Rest = Schema.TaggedStruct("Rest", {})
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", {
  input: Schema.Struct({ pen: Pen.Input }),
  success: Schema.Void,
})
const Watch = Activity.make("Watch", { success: Schema.Void })
let trigger = Deferred.makeUnsafe<void>()
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Busy, Resting])
  static rules = deskRules(this, ({ on, provide, invoke }) => [
    provide(Pen),
    invoke(Watch),
    on(Watch.Done),
    on(Say).emit(Said),
  ])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })),
    on([Write.Done, Write.Error]),
    on(Rest, Resting),
  ])
}
class Resting extends State.Atomic<Resting>()("Resting") {}
const desk = Statechart.make(Desk, { accepts: [Say, Rest] })
const target = { chartName: desk.name, instanceId: "one" }

type Work = "Emit" | "Release"
/** The work whose handler throws now. */
let broken: Work | undefined
let writing = false
let failures: Work[] = []
let done: Work[] = []
const run = (work: Work) =>
  Effect.suspend(() => {
    if (broken === work) {
      failures.push(work)
      return Effect.die(new Error("offline"))
    }
    done.push(work)
    return Effect.void
  })
export const charts = desk
  .toLayer({
    activities: {
      Watch: () => Effect.andThen(Deferred.await(trigger), Effect.die("watch failed")),
      Write: () =>
        Effect.andThen(
          Effect.sync(() => {
            writing = true
          }),
          Effect.never,
        ),
    },
    emits: { Said: () => run("Emit") },
  })
  .pipe(
    Layer.provide(
      Pen.toLayer(
        Pen.of({
          acquire: ({ key }) => Effect.succeed(key),
          release: () => Effect.void,
          releaseGrant: () => run("Release"),
        }),
      ),
    ),
  )
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.repeat(read, { until: done, schedule: Schedule.spaced("2 millis") })

type Services = Engine.StatechartEngine | Engine.StatechartOps
export function interruptedAnswer<E>(host: (name: string) => Layer.Layer<Services, E>) {
  for (const [name, title, first, then] of [
    ["notification", "a notification fails again", "Emit", "Emit"],
    ["release", "a releaseGrant fails again", "Release", "Release"],
    ["later", "its releaseGrant fails after that", "Emit", "Release"],
  ] as const)
    it.live(`an interrupted machine has ended, also if ${title}`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const parked = (previous?: string) =>
          Effect.map(
            until(ops.listParked(desk.name), (all) => !!all[0] && all[0].incidentId !== previous),
            ([incident]) => incident!,
          )
        failures = []
        done = []
        trigger = Deferred.makeUnsafe<void>()
        writing = false
        broken = first
        yield* engine.start(target.chartName, target.instanceId)
        yield* until(
          Effect.sync(() => writing),
          (begun) => begun,
        )
        const event = first === "Emit" ? Say.make({}) : Rest.make({})
        yield* engine.send(target.chartName, target.instanceId, event)
        yield* until(
          Effect.sync(() => failures.length),
          (count) => count >= 1,
        )
        expect(yield* ops.listParked(desk.name)).toEqual([])
        yield* Deferred.succeed(trigger, undefined)
        const { incidentId } = yield* parked()
        broken = then
        const ended = { outcome: "Interrupted", pending: [], incidentId }
        expect(
          yield* ops.interruptParked({ target, expectedIncidentId: incidentId, requestId: "end" }),
        ).toMatchObject(ended)
        yield* until(
          Effect.sync(() => failures),
          (list) => list.length > 1 && list.includes(then),
        )
        expect(yield* ops.disposition(target, "end")).toMatchObject(ended)
        const read = engine.snapshot(target.chartName, target.instanceId)
        expect((yield* read)._tag).toBe("Interrupted")
        expect(yield* ops.listParked(desk.name)).toEqual([])
        broken = undefined
        yield* until(
          Effect.sync(() => done),
          (list) => list.includes(then),
        )
        expect((yield* read)._tag).toBe("Interrupted")
      }).pipe(Effect.provide(host(name)), Effect.timeout("10 seconds")),
    )
}

// A redrive that says that it is done must have done the failed work, on every engine.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Resource, Retry, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, type Snapshot } from "@radiantops/motive/driver"

const Enter = Schema.TaggedStruct("Enter", {})
const Leave = Schema.TaggedStruct("Leave", {})
const Swap = Schema.TaggedStruct("Swap", {})
const Opened = Schema.TaggedStruct("Opened", {})
const Soon = Timer.relative("Soon")
const shopRules = Rules.of<typeof Shop>()
const Later = Timer.relative("Later")
const Again = Retry.make("Again")
const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Seat.Input }),
  success: Schema.Void,
  error: Schema.String,
})
class Shop extends State.Compound<Shop>()("Shop") {
  static states = States.make(() => [Closed, Open, Alone])
  static rules = shopRules(this, ({ entry }) => [entry().emit(Opened)])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = shopRules(this, ({ arm, on }) => [
    arm(Soon),
    on([Soon.Done, Leave], Alone),
    on(Enter, Open),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = shopRules(this, ({ spawn, on }) => [
    spawn(clerk),
    on(clerk.Defect, Alone),
    on(Enter).send(clerk.events.Enter),
    on(Swap, Open).reenter(),
  ])
}
class Alone extends State.Atomic<Alone>()("Alone") {
  static rules = shopRules(this, ({ arm, on }) => [arm(Later), on(Later.Done)])
}
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = Rules.of<typeof Clerk>()(this, ({ arm, on }) => [arm(Later), on(Later.Done), on(Enter)])
}
let seats = () => 1
const hallRules = Rules.of<typeof Hall>()
class Hall extends State.Atomic<Hall>()("Hall") {
  static rules = hallRules(this, ({ provide, invoke, on }) => [
    provide(Seat, { capacity: () => seats() }),
    invoke(Sit, () => ({ seat: Seat.acquire("front") })).retry(Again),
    on([Sit.Done, Sit.Error]),
  ])
}
const hall = Statechart.make(Hall)
export const clerk = Statechart.make(Clerk, { accepts: [Enter] })
export const shop = Statechart.make(Shop, { accepts: [Enter, Leave, Swap] })

export const hour = Effect.succeed(3_600_000)
const works = {
  soon: hour as Effect.Effect<number>,
  clerk: hour as Effect.Effect<number>,
  alone: hour as Effect.Effect<number>,
  opened: Effect.void as Effect.Effect<void>,
}
/** What the handlers of each test do now. */
export const does = { ...works }
let sits = 0
export const offline = Effect.die(new Error("offline"))
export const charts = Layer.mergeAll(
  clerk.toLayer({ timers: { Later: () => Effect.suspend(() => does.clerk) } }),
  shop.toLayer({
    timers: { Soon: () => Effect.suspend(() => does.soon), Later: () => Effect.suspend(() => does.alone) },
    emits: { Opened: () => Effect.suspend(() => does.opened) },
  }),
  hall
    .toLayer({
      activities: { Sit: () => Effect.suspend(() => (sits++ ? Effect.never : Effect.fail("taken"))) },
      retries: { Again: () => Schedule.spaced("500 millis") },
    })
    .pipe(
      Layer.provide(
        Seat.toLayer(
          Seat.of({
            acquire: ({ key }) => Effect.succeed(key),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    ),
)

function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.repeat(read, { until: done, schedule: Schedule.spaced("2 millis") })
}
export const open = (chart: string, now: Partial<typeof works> = {}, id = "one") =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    Object.assign(does, works, now)
    sits = 0
    seats = () => 1
    yield* engine.start(chart, id)
    const reaches = (test: (frame: Snapshot.Frame) => boolean) => until(engine.snapshot(chart, id), test)
    const incident = Effect.map(ops.listParked(chart), (all) =>
      all.find(({ target }) => target.instanceId === id),
    )
    const parked = (failed = 1) =>
      until(incident, (it) => it?.duties.filter(({ state }) => state === "Failed").length === failed).pipe(
        Effect.map((it) => it!),
      )
    /** The incident of failed work of this kind, and of no other. It can also hold back work that was on its way,
     * such as the notification of the start. */
    const failed = (kind: Engine.Incident["duties"][number]["kind"]) =>
      Effect.tap(parked(), ({ duties }) =>
        Effect.sync(() =>
          expect(duties.filter(({ state }) => state === "Failed")).toMatchObject([{ kind }]),
        ),
      )
    /** Ask for it, and wait until it says that the work is done. */
    const redrive = ({ target, incidentId }: Engine.Incident) =>
      Effect.gen(function* () {
        yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "again" })
        const answer = yield* until(ops.disposition(target, "again"), (d) => d?.outcome !== "Queued")
        expect(answer).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
      })
    return { reaches, parked, failed, redrive }
  })
/** The clerk of this shop cannot start, and the shop cannot go on without. */
export const closed = Effect.gen(function* () {
  const it = yield* open(shop.name, { clerk: offline, alone: offline })
  const engine = yield* Engine.StatechartEngine
  yield* engine.send(shop.name, "one", Enter.make({}))
  return it
})
type Host<E> = Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>
export const host = <A, E, R, E2>(body: Effect.Effect<A, E, R>, layer: Host<E2>) =>
  body.pipe(Effect.provide(layer), Effect.timeout("10 seconds"))
export const isAlone = ({ configuration }: Snapshot.Frame) => configuration.includes("Alone")

/** What had failed, and a test of each. */
export const redriven = {
  "the step of a timer": Effect.gen(function* () {
    const { reaches, failed, redrive } = yield* open(shop.name, { soon: Effect.succeed(0), alone: offline })
    const incident = yield* failed("Timer")
    does.alone = hour
    yield* redrive(incident)
    yield* reaches(isAlone)
  }),
  "the step of a scheduled retry": Effect.gen(function* () {
    const { reaches, failed, redrive } = yield* open(hall.name)
    yield* reaches(({ activities: [sit] }) => sit?.status === "Retrying")
    seats = () => {
      throw new Error("offline")
    }
    const incident = yield* failed("Retry")
    seats = () => 1
    yield* redrive(incident)
    yield* reaches(({ activities: [sit] }) => sit?.status === "Running" && sit.attempt === 2)
    yield* until(
      Effect.sync(() => sits),
      (count) => count === 2,
    )
  }),
  "the start of a child": Effect.gen(function* () {
    const { parked, redrive } = yield* closed
    const incident = yield* parked()
    const started = yield* Deferred.make<void>()
    does.clerk = Effect.andThen(Deferred.succeed(started, undefined), hour)
    yield* redrive(incident)
    yield* Deferred.await(started)
  }),
}

/** A step that fails because a handler reads a machine that is parked. */
export const besideParked = (event: boolean) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const peer = yield* open(shop.name, { soon: Effect.succeed(0), alone: offline }, "peer")
    const incident = yield* peer.parked()
    const asked = yield* Deferred.make<void>()
    const { parked, redrive, reaches } = yield* open(shop.name, {
      ...(!event && { soon: Effect.succeed(0) }),
      alone: engine
        .snapshot(shop.name, "peer")
        .pipe(Effect.orDie, Effect.andThen(hour), Effect.ensuring(Deferred.succeed(asked, undefined))),
    })
    if (event) yield* engine.send(shop.name, "one", Leave.make({}), { discard: true })
    yield* Deferred.await(asked)
    const own = yield* parked()
    does.alone = hour
    yield* peer.redrive(incident)
    yield* redrive(own)
    yield* reaches(isAlone)
  })

import { Context, Deferred, Effect, Exit, Layer, Option, Queue, Schedule, Schema, Scope } from "effect"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Flip = Schema.TaggedStruct("Flip", {})
const Rang = Schema.TaggedStruct("Rang", {})
const Work = Activity.make("Work", { success: Schema.Void, error: Schema.String })
const Room = Resource.make("Room", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Room.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Soon = Timer.relative("Soon")
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Quiet, Loud])
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Room),
    invoke(Work),
    invoke(Sit, () => ({ seat: Room.acquire("a") })),
    on(Work.Done).update(Desk, ({ state }) => ({ log: state.log + "w" })),
    on(Work.Error).update(Desk, ({ state }) => ({ log: state.log + "?" })),
    on(Sit.Done).update(Desk, ({ state }) => ({ log: state.log + "s" })),
    on(Sit.Error).update(Desk, ({ state }) => ({ log: state.log + "?" })),
  ])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Soon),
    on(Soon.Done, Loud)
      .update(Desk, ({ target }) => ({ log: target.log + "t" }))
      .emit(Rang),
    on(Flip, Loud)
      .update(Desk, ({ target }) => ({ log: target.log + "f" }))
      .emit(Rang),
  ])
}
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = rules(this, ({ arm, spawn, on }) => [
    arm(Bell),
    on(Bell.Done),
    spawn(kid),
    on(kid.Done).update(Desk, ({ target }) => ({ log: target.log + "k" })),
  ])
}
const Grow = Timer.relative("Grow")
const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Compound<Kid>()("Kid") {
  static states = States.make(() => [Young, Grown])
}
class Young extends State.Atomic<Young>()("Young") {
  static rules = kidRules(this, ({ arm, on }) => [arm(Grow), on(Grow.Done, Grown)])
}
class Grown extends State.Done<Grown>()("Grown") {}
const kid = Statechart.make(Kid)
const desk = Statechart.make(Desk, { accepts: [Flip] })
/** Another chart, which stays open longer than the desk whose room it uses. */
const Shared = Room.slot("Shared")
const guestRules = Rules.of<typeof Guest>()
class Guest extends State.Atomic<Guest>()("Guest", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = guestRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Room.acquire("b") })).using(Shared),
    on(Sit.Done).update(Guest, ({ state }) => ({ log: state.log + "g" })),
    on(Sit.Error).update(Guest, ({ state }) => ({ log: state.log + "?" })),
  ])
}
const guest = Statechart.make(Guest)
const room = desk.resource(Room)

/** What a service of the app does to those who wait for it when it closes. */
const ways = {
  "a queue that shuts down": Effect.map(Queue.unbounded<void>(), (q) => ({
    wait: Queue.take(q),
    close: Queue.shutdown(q),
  })),
  "a pool that throws": Effect.map(Deferred.make<void>(), (d) => ({
    wait: Deferred.await(d),
    close: Deferred.die(d, new Error("The pool is closed")),
  })),
  "a client with a typed error": Effect.map(Deferred.make<void, string>(), (d) => ({
    wait: Deferred.await(d),
    close: Deferred.fail(d, "The client is closed"),
  })),
}
const users = {
  "an Activity": "sw",
  acquire: "sw",
  releaseGrant: "sw",
  "an emit": "kstw",
  "a timer": "kstw",
  "an accepted send": "fksw",
  "another chart": "gsw",
  "a new child": "kstw",
}
export const closings = (Object.keys(users) as (keyof typeof users)[]).flatMap((user) =>
  (Object.keys(ways) as (keyof typeof ways)[]).map((way) => ({ user, way, ends: users[user] })),
)

/** An app closes while `user` waits for one of the app's services, and that
 * takes a moment. The next server finds the machine as it was. */
export const closes = <E>(
  engine: (
    register: Layer.Layer<never, never, Engine.StatechartEngine>,
  ) => Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>,
  { user, way, ends }: (typeof closings)[number],
) =>
  Effect.gen(function* () {
    const waiting = yield* Deferred.make<void>()
    let first = true
    let wait: Effect.Effect<void, string> = Effect.void
    const service = Layer.effectDiscard(
      Effect.gen(function* () {
        const made = yield* ways[way]
        ;({ wait } = made)
        yield* Effect.addFinalizer(() => Effect.andThen(made.close, Effect.sleep("700 millis")))
      }),
    )
    const use = (name: keyof typeof users) =>
      Effect.suspend(() =>
        name === user && first ? Effect.andThen(Deferred.succeed(waiting, undefined), wait) : Effect.void,
      )
    const guests = Layer.effectDiscard(
      guest.register(
        { activities: { Sit: () => Effect.orDie(use("another chart")) } },
        { slots: { Shared: room.instance(Statechart.id("one")) } },
      ),
    ).pipe(Layer.orDie)
    const desks = Layer.effectDiscard(
      desk.register(
        {
          timers: {
            Soon: () => (["a timer", "an emit", "a new child"].includes(user) ? 100 : 3_600_000),
            Bell: () =>
              Effect.andThen(use("a timer"), use("an accepted send")).pipe(
                Effect.orDie,
                Effect.as(3_600_000),
              ),
          },
          emits: { Rang: () => Effect.orDie(use("an emit")) },
          activities: { Work: () => use("an Activity"), Sit: () => Effect.void },
        },
        { access: [room.authorize({ input: () => true })] },
      ),
    ).pipe(
      Layer.provide(
        Room.toLayer(
          Room.of({
            acquire: () => Effect.as(Effect.orDie(use("acquire")), "seat"),
            release: () => Effect.void,
            releaseGrant: () => Effect.orDie(use("releaseGrant")),
          }),
        ),
      ),
      Layer.provide(service),
      Layer.orDie,
    )
    const kids = Layer.effectDiscard(
      kid.register({
        timers: { Grow: () => use("a new child").pipe(Effect.orDie, Effect.as(10)) },
      }),
    ).pipe(Layer.provide(service), Layer.orDie)
    const register = Layer.provideMerge(desks, Layer.merge(guests, kids))
    const boot = Effect.gen(function* () {
      const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
      const context = yield* Layer.buildWithScope(engine(register), scope)
      return {
        scope,
        engine: Context.get(context, Engine.StatechartEngine),
        ops: Context.get(context, Engine.StatechartOps),
      }
    })
    const one = yield* boot
    yield* one.engine.start(desk.name, "one")
    if (user === "an accepted send")
      yield* one.engine.send(desk.name, "one", Flip.make({}), { discard: true })
    if (user === "another chart") yield* one.engine.start(guest.name, "guest")
    yield* Deferred.await(waiting)
    yield* Scope.close(one.scope, Exit.void)
    first = false
    const two = yield* boot
    const read = Effect.gen(function* () {
      const { log } = Option.getOrThrow((yield* two.engine.snapshot(desk.name, "one")).at(Desk))
      const other =
        user === "another chart"
          ? Option.getOrThrow((yield* two.engine.snapshot(guest.name, "guest")).at(Guest)).log
          : ""
      return Array.from(log + other)
        .sort()
        .join("")
    })
    yield* read.pipe(
      Effect.repeat({ until: (log) => log === ends, schedule: Schedule.spaced("50 millis") }),
      Effect.timeoutOption("15 seconds"),
    )
    const parked = [
      ...(yield* two.ops.listParked(desk.name)),
      ...(yield* two.ops.listParked(guest.name)),
    ].map(({ cause }) => cause)
    return { log: yield* read, parked }
  }).pipe(Effect.scoped)

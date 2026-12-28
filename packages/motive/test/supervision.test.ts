import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Incident,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  StatechartEngine as Engine,
  Timer,
} from "@radiantops/motive"
import { waitFor } from "./contract.js"

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Worker = Activity.make("Worker", { success: Schema.Int })
const Observer = Activity.make("Observer", { success: Schema.Never })
const Wake = Timer.relative("Wake")
it.effect("redrive replays an outcome without rerunning its handler and reopens the sibling delivery", () =>
  Effect.gen(function* () {
    let broken = true
    const r = Rules.of<typeof Watching>()
    class Watching extends State.Atomic<Watching>()("Watching", { done: zero, woke: zero }) {
      static rules = r(this, ({ invoke, arm, on }) => [
        invoke(Observer),
        invoke(Worker),
        arm(Wake),
        on(Wake.Done).update(Watching, () => ({ woke: 1 })),
        on(Worker.Done).update(Watching, ({ event }) => {
          if (broken) throw new Error("unavailable formula")
          return { done: event.value }
        }),
      ])
    }
    const chart = Statechart.make(Watching)
    const engine = yield* Engine.StatechartEngine,
      ops = yield* Engine.StatechartOps
    const watching = yield* Deferred.make<void>(),
      stopped = yield* Deferred.make<void>(),
      resumed = yield* Deferred.make<void>()
    let calls = 0
    const keys: string[] = []
    yield* chart.register({
      activities: {
        Worker: () =>
          Effect.andThen(Deferred.await(watching), () =>
            Effect.sync(() => {
              calls++
              return 41
            }),
          ),
        Observer: ({ idempotencyKey }) =>
          Effect.gen(function* () {
            keys.push(idempotencyKey)
            yield* Deferred.succeed(keys.length === 1 ? watching : resumed, undefined)
            return yield* Effect.never
          }).pipe(Effect.onInterrupt(() => Effect.asVoid(Deferred.succeed(stopped, undefined)))),
      },
      timers: { Wake: () => 50 },
    })
    yield* engine.start(chart.name, "a")
    yield* Deferred.await(stopped)
    const incident = (yield* ops.listParked(chart.name))[0]!
    expect(incident.seq).toBe(1)
    expect((yield* Effect.flip(engine.snapshot(chart.name, "a")))._tag).toBe("InstanceParked")
    yield* TestClock.adjust(100)
    expect((yield* engine.timeline(chart.name, "a")).entries).toHaveLength(1)
    broken = false
    const request = { target: incident.target, expectedIncidentId: incident.incidentId }
    yield* ops.redriveParked(request)
    yield* Deferred.await(resumed)
    const live = yield* waitFor(engine, chart.name, "a", (s) => s.seq >= 4)
    expect(live.states[0]).toMatchObject({ done: 41, woke: 1 })
    expect(live.activities).toHaveLength(1)
    expect(live.activities[0]?.delivery).toMatchObject({ delivery: 2, through: 0 })
    expect(calls).toBe(1)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect((yield* Effect.flip(ops.interruptParked(request)))._tag).toBe("ParkIncidentConflict")
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Failure = Activity.make("Failure", { success: Schema.Never, error: Schema.String })
const Repeat = Retry.make("Repeat")
const guard = Rules.of<typeof Supervisor>()
class Supervisor extends State.Atomic<Supervisor>()("Supervisor", {
  defect: Schema.optionalKey(Schema.Unknown),
  incident: Schema.optionalKey(Schema.Unknown),
}) {
  static rules = guard(this, ({ invoke, on }) => [
    invoke(Failure).retry(Repeat),
    on(Failure.Error).update(Supervisor, () => ({ defect: "modeled" })),
    on(Failure.Defect).update(Supervisor, ({ event }) => ({
      defect: event.defect,
      incident: event.incident,
    })),
    on(State.defect(Supervisor)).update(Supervisor, () => ({ defect: "scope" })),
  ])
}
const supervisor = Statechart.make(Supervisor)
it.effect("a mixed Cause bypasses retry and the exact listener sees both reasons before the scope", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const cause = Cause.fromReasons([Cause.makeFailReason("busy"), Cause.makeDieReason("broken")])
    yield* supervisor.register({
      activities: { Failure: () => Effect.failCause(cause) },
      retries: {
        Repeat: () => {
          throw Error("must not retry")
        },
      },
    })
    yield* engine.start(supervisor.name, "mixed")
    const after = yield* waitFor(engine, supervisor.name, "mixed", (s) => s.seq >= 2)
    expect(after.states[0]).toMatchObject({ incident: { cause, origin: "Activity" } })
    const { incident } = yield* Schema.decodeUnknownEffect(Schema.Struct({ incident: Incident.Record }))(
      after.states[0],
    )
    expect(incident.ancestry.at(-1)).toEqual(incident.target)
    expect(incident.incidentId).toMatch(/^incident-[0-9a-f-]{36}$/u)
    expect(incident.seq).toBe(after.seq)
    expect(
      Schema.is(Incident.Record)({ ...incident, ancestry: [{ ...incident.target, instanceId: "wrong" }] }),
    ).toBe(false)
    const withExtras = {
      ...incident,
      privateField: "secret",
      messageId: "secret",
      provenance: { _tag: "ExternalAdmission" as const, admissionId: "secret", correlation: "secret" },
    }
    const safe = Incident.redact(withExtras)
    expect(safe.cause).toEqual([
      { kind: "Fail", index: 0 },
      { kind: "Die", index: 1 },
    ])
    expect(JSON.stringify(safe)).not.toMatch(/broken|busy|secret/)
    expect(after.activities).toHaveLength(0)
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("unexpected self-interruption delivers an Activity defect", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* supervisor.register({
      activities: { Failure: () => Effect.interrupt },
      retries: { Repeat: () => ({ times: 1 }) },
    })
    yield* engine.start(supervisor.name, "interrupted")
    const after = yield* waitFor(engine, supervisor.name, "interrupted", (s) => s.seq >= 2)
    expect(after.states[0]).toMatchObject({
      defect: {
        _tag: "ActivityInterruptedWithoutCancellation",
        activity: "Failure",
        attempt: 1,
        statePath: "",
      },
    })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Fault = Schema.TaggedStruct("Fault", {})
const Leave = Schema.TaggedStruct("Leave", {})
class Fragile extends State.Atomic<Fragile>()("Fragile") {
  static rules = Rules.of<typeof Fragile>()(this, ({ on }) => [
    on(Fault).update(Fragile, ({ event }) => {
      if (event._tag === "Fault") throw new Error("author bug")
      return {}
    }),
  ])
}
const fragile = Statechart.make(Fragile, { accepts: [Fault] })
const Job = fragile.as("Job")
class Office extends State.Compound<Office>()("Office") {
  static states = States.make(() => [Open, Closed, Broken])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = Rules.of<typeof Office>()(this, ({ on, spawn }) => [
    spawn(Job),
    on(Job.Defect, Broken),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
class Broken extends State.Atomic<Broken>()("Broken") {}
const office = Statechart.make(Office, { accepts: [Leave] })
it.live("a discarded send whose rule throws ends the child and reaches its parent", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const services = yield* Layer.buildWithScope(Engine.layerMemory, scope)
    yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      yield* fragile.register()
      yield* office.register()
      const handle = (yield* office.client)(Statechart.id("office"))
      yield* handle.start()
      const child = yield* handle.child(Job)
      yield* child.send.Fault({}, { discard: true })
      yield* waitFor(yield* Engine.StatechartEngine, office.name, handle.id, (s) =>
        s.configuration.includes("Broken"),
      )
      expect(yield* ops.listParked(office.name)).toEqual([])
      expect((yield* handle.interrupt)._tag).toBe("Interrupted")
    }).pipe(Effect.provide(services), Effect.timeout("5 seconds"))
    yield* Scope.close(scope, Exit.void)
  }),
)

it.live("closing the engine answers a discarded send that is still being admitted", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const services = yield* Layer.buildWithScope(Engine.layerMemory, scope)
    const handle = yield* Effect.gen(function* () {
      yield* office.register()
      yield* fragile.register()
      return (yield* office.client)(Statechart.id("closing"))
    }).pipe(Effect.provide(services))
    yield* handle.start()
    const [sent] = yield* Effect.all(
      [Effect.exit(handle.send.Leave({}, { discard: true })), Scope.close(scope, Exit.void)],
      { concurrency: "unbounded" },
    ).pipe(Effect.timeout("5 seconds"))
    expect(Exit.isSuccess(sent) || Cause.hasInterruptsOnly(sent.cause)).toBe(true)
  }),
)

it.live(
  "redrive escalates the child again when its exit action failed, and sends its event to nobody",
  () => {
    let broken = true
    class Leaving extends State.Compound<Leaving>()("Leaving") {
      static states = States.make(() => [Before, After])
    }
    class Before extends State.Atomic<Before>()("Before") {
      static rules = Rules.of<typeof Leaving>()(this, ({ on, exit }) => [
        on(Leave, After),
        exit().update(Leaving, () => {
          if (broken) throw new Error("author bug")
          return {}
        }),
      ])
    }
    class After extends State.Atomic<After>()("After") {}
    const leaving = Statechart.make(Leaving, { accepts: [Leave] })
    const Guest = leaving.as("Guest")
    class House extends State.Compound<House>()("House") {
      static states = States.make(() => [Full, Empty, Repairs])
    }
    class Full extends State.Atomic<Full>()("Full") {
      static rules = Rules.of<typeof House>()(this, ({ on, spawn }) => [
        spawn(Guest),
        on(Guest.Defect, Repairs),
        on(Leave, Empty),
      ])
    }
    class Empty extends State.Atomic<Empty>()("Empty") {}
    class Repairs extends State.Atomic<Repairs>()("Repairs") {}
    const house = Statechart.make(House, { accepts: [Leave] })
    return Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      yield* leaving.register()
      yield* house.register()
      const handle = (yield* house.client)(Statechart.id("house"))
      yield* handle.start()
      yield* (yield* handle.child(Guest)).send.Leave({}, { discard: true })
      let incident: Engine.Incident | undefined
      while (!(incident = (yield* ops.listParked(house.name))[0])) yield* Effect.yieldNow
      broken = false
      const { outcome } = yield* ops.redriveParked({
        target: incident.target,
        expectedIncidentId: incident.incidentId,
      })
      expect(outcome).toBe("ReplayCommitted")
      yield* waitFor(yield* Engine.StatechartEngine, house.name, handle.id, (s) => s.seq >= 2)
      expect((yield* handle.snapshot).configuration).toContain("Repairs")
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("5 seconds"))
  },
)

it.live("a child whose rule throws on an Activity's result reaches its parent once", () => {
  const Do = Activity.make("Do", { success: Schema.Void })
  class Careless extends State.Atomic<Careless>()("Careless") {
    static rules = Rules.of<typeof Careless>()(this, ({ invoke, on }) => [
      invoke(Do),
      on(Do.Done).update(Careless, ({ event }) => {
        if ("value" in event) throw new Error("author bug")
        return {}
      }),
    ])
  }
  const careless = Statechart.make(Careless)
  const Task = careless.as("Task")
  class Desk extends State.Compound<Desk>()("Desk") {
    static states = States.make(() => [Busy, Failed])
  }
  class Busy extends State.Atomic<Busy>()("Busy") {
    static rules = Rules.of<typeof Desk>()(this, ({ on, spawn }) => [spawn(Task), on(Task.Defect, Failed)])
  }
  class Failed extends State.Atomic<Failed>()("Failed") {}
  const desk = Statechart.make(Desk)
  return Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    yield* careless.register({ activities: { Do: () => Effect.void } })
    yield* desk.register()
    const handle = (yield* desk.client)(Statechart.id("desk"))
    yield* handle.start()
    yield* waitFor(yield* Engine.StatechartEngine, desk.name, handle.id, (s) =>
      s.configuration.includes("Failed"),
    )
    expect(yield* ops.listParked(desk.name)).toEqual([])
    expect((yield* handle.interrupt)._tag).toBe("Interrupted")
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("5 seconds"))
})

it.live("closing before the first child turn releases a waiting child reader", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const services = yield* Layer.buildWithScope(Engine.layerMemory, scope)
    const handle = yield* Effect.gen(function* () {
      yield* office.register()
      yield* fragile.register()
      return (yield* office.client)(Statechart.id("unborn"))
    }).pipe(Effect.provide(services))
    yield* handle.start()
    const reader = yield* Effect.forkChild(handle.child(Job), { startImmediately: true })
    expect(reader.pollUnsafe()).toBeUndefined()
    yield* Scope.close(scope, Exit.void)
    const result = yield* Fiber.await(reader).pipe(Effect.timeout("1 second"))
    expect(Exit.isFailure(result) && Cause.hasInterruptsOnly(result.cause)).toBe(true)
  }),
)

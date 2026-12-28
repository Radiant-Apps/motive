// What happens below a parked machine.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"

export const Say = Schema.TaggedStruct("Say", {})
const Said = Schema.TaggedStruct("Said", {})
const Begin = Schema.TaggedStruct("Begin", {})
const Alarm = Timer.relative("Alarm")
const Look = Activity.make("Look", { input: Schema.Struct({}), success: Schema.Void })
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk", { rang: zero, looked: zero }) {
  static states = States.make(() => [Idle, Busy])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = clerkRules(this, ({ on }) => [on(Say).emit(Said), on(Begin, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = clerkRules(this, ({ arm, invoke, on }) => [
    arm(Alarm),
    on(Alarm.Done).update(Clerk, ({ target }) => ({ rang: target.rang + 1 })),
    invoke(Look, () => ({})),
    on(Look.Done).update(Clerk, ({ target }) => ({ looked: target.looked + 1 })),
    on(Look.Error),
    on(Say).emit(Said),
  ])
}
export const clerk = Statechart.make(Clerk, { accepts: [Say, Begin] })
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ spawn, on }) => [spawn(clerk), on(clerk.Defect), on(Say).emit(Said)])
}
const desk = Statechart.make(Desk, { accepts: [Say] })
const Watch = Activity.make("Watch", { success: Schema.Void })
const Check = Timer.relative("Check")
let trigger = Deferred.makeUnsafe<void>()
let repaired = false
const hallRules = Rules.of<typeof Hall>()
class Hall extends State.Atomic<Hall>()("Hall") {
  static rules = hallRules(this, ({ spawn, on, arm, invoke }) => [
    spawn(desk),
    on(desk.Defect),
    on(Say).emit(Said),
    invoke(Watch),
    on(Watch.Done),
    on(Watch.Defect)
      .when(() => repaired)
      .restart(Check),
    arm(Check),
    on(Check.Done),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Say] })

type Machine = Engine.Incident["target"]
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

/** Hold the repaired Activity or its replayed outcome until the operator intervenes. */
const mail = new Map<string, Effect.Effect<void>>()
let look: Effect.Effect<void> = Effect.void
const emits = (name: string) => ({
  emits: { Said: () => Effect.suspend(() => mail.get(name) ?? Effect.void) },
})
export const charts = Layer.mergeAll(
  clerk.toLayer({
    ...emits(clerk.name),
    // Long enough to park the root first, also on a busy computer.
    timers: { Alarm: () => 3000 },
    activities: { Look: () => Effect.suspend(() => look) },
  }),
  desk.toLayer(emits(desk.name)),
  hall.toLayer({
    activities: {
      Watch: () =>
        Effect.suspend(() =>
          repaired
            ? (mail.get(hall.name) ?? Effect.void)
            : Effect.andThen(Deferred.await(trigger), Effect.die("watch failed")),
        ),
    },
    timers: { Check: () => Effect.as(mail.get(hall.name) ?? Effect.void, 60_000) },
  }),
)

/** A hall with a desk, and a clerk at the desk. */
export const office = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const root: Machine = { chartName: hall.name, instanceId: "account-567" }
  const childOf = (parent: Machine, chartName: string) =>
    Effect.gen(function* () {
      const frame = yield* engine.snapshot(parent.chartName, parent.instanceId)
      const child = { chartName, instanceId: Identity.child(frame.children[0]!) }
      yield* engine
        .snapshot(child.chartName, child.instanceId)
        .pipe(Effect.retry({ while: (e) => e._tag === "InstanceNotStarted" }))
      return child
    })
  trigger = Deferred.makeUnsafe<void>()
  repaired = false
  mail.clear()
  yield* engine.start(root.chartName, root.instanceId)
  const parent = yield* childOf(root, desk.name)
  const child = yield* childOf(parent, clerk.name)

  const say = (target: Machine) => engine.send(target.chartName, target.instanceId, Say.make({}))
  const park = (target: Machine) =>
    Effect.gen(function* () {
      expect(target).toEqual(root)
      yield* Deferred.succeed(trigger, undefined)
      const [incident] = yield* until(ops.listParked(target.chartName), (all) => all.length > 0)
      repaired = true
      return incident!
    })
  const refused = <A, E>(call: Effect.Effect<A, E>, { target, incidentId }: Engine.Incident) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(call)
      expect(error).toEqual(new Engine.InstanceParked({ ...target, incidentId }))
    })
  let requests = 0
  const request = ({ target, incidentId }: Engine.Incident) => ({
    target,
    expectedIncidentId: incidentId,
    requestId: `request-${++requests}`,
  })
  const redrive = (incident: Engine.Incident) => ops.redriveParked(request(incident))
  const ended = ({ target, requestId }: Engine.Disposition) =>
    Effect.gen(function* () {
      const answer = yield* until(ops.disposition(target, requestId), (d) => d?.outcome !== "Queued")
      expect(answer).toMatchObject({ outcome: "ReplayCommitted" })
    })
  /** The clerk arms a timer and looks something up. */
  const begin = (target: Machine) => engine.send(target.chartName, target.instanceId, Begin.make({}))
  const state = (target: Machine) =>
    Effect.map(engine.snapshot(target.chartName, target.instanceId), (frame) => {
      const { rang, looked } = Option.getOrThrow(frame.at(Clerk))
      return { seq: frame.seq, rang, looked }
    })
  return { engine, ops, root, parent, child, say, begin, state, park, refused, request, redrive, ended }
})
type Host<E> = Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>

/** Below a parked root, a machine takes no step in any engine. What was due goes on once the root is free. */
export function parkedRoot<E>(layer: Host<E>) {
  return Effect.gen(function* () {
    const { engine, root, parent, child, say, begin, state, park, refused, redrive, ended } = yield* office
    const done = ({ rang, looked }: { rang: number; looked: number }) => rang === 1 && looked === 1
    const looking = yield* Deferred.make<void>()
    const found = yield* Deferred.make<void>()
    look = Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(found))
    yield* begin(child)
    yield* Deferred.await(looking)
    const incident = yield* park(root)
    const before = yield* state(child)
    expect(before).toMatchObject({ rang: 0, looked: 0 })
    yield* refused(say(parent), incident)
    yield* refused(say(child), incident)

    // Nothing holds this clerk up. It begins the same work later, so once it is done, the other one's is due too.
    const free: Machine = { chartName: clerk.name, instanceId: "free" }
    yield* engine.start(free.chartName, free.instanceId)
    yield* begin(free)
    yield* Deferred.succeed(found, undefined)
    yield* until(state(free), done)
    expect(yield* state(child)).toEqual(before)

    yield* ended(yield* redrive(incident))
    yield* until(state(child), done)
    expect(yield* say(child)).toMatchObject({ outcome: "Handled" })
  }).pipe(Effect.provide(layer), Effect.timeout("20 seconds"))
}

/** A redriven handler can wait for a step of a machine below, which waits for the redrive. An operator can still leave. */
export function stuckRedrive<E>(layer: Host<E>) {
  return Effect.gen(function* () {
    const { engine, ops, root, child, begin, state, park, request } = yield* office
    const looking = yield* Deferred.make<void>()
    const found = yield* Deferred.make<void>()
    look = Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(found))
    yield* begin(child)
    yield* Deferred.await(looking)
    const incident = yield* park(root)
    const ringing = yield* Deferred.make<void>()
    const heard = until(state(child), ({ looked }) => looked === 1)
    mail.set(
      hall.name,
      Deferred.succeed(ringing, undefined).pipe(
        Effect.andThen(Deferred.succeed(found, undefined)),
        Effect.andThen(heard),
        Effect.orDie,
      ),
    )
    const stuck = request(incident)
    // The memory engine answers only once the handler has.
    const asked = yield* Effect.forkChild(ops.redriveParked(stuck))
    yield* Deferred.await(ringing)
    expect(yield* ops.interruptParked(request(incident))).toMatchObject({
      outcome: "Interrupted",
      pending: [],
    })
    expect(yield* ops.disposition(root, stuck.requestId)).toMatchObject({
      outcome: "Superseded",
      pending: [],
    })
    yield* Fiber.join(asked)
    expect(yield* ops.listParked(hall.name)).toEqual([])
    const status = (target: Machine) =>
      Effect.map(engine.snapshot(target.chartName, target.instanceId), ({ _tag }) => _tag)
    expect(yield* status(root)).toBe("Interrupted")
    yield* until(status(child), (tag) => tag !== "Running")
  }).pipe(Effect.provide(layer), Effect.timeout("10 seconds"))
}

/** The root is the only operator target even if a child also owes a failed notification. */
export function parkedParent<E>(layer: Host<E>) {
  return Effect.gen(function* () {
    const { ops, root, parent, child, say, park, refused, redrive, ended } = yield* office
    const sent = yield* Deferred.make<void>()
    mail.set(parent.chartName, Effect.andThen(Deferred.succeed(sent, undefined), Effect.die("offline")))
    yield* say(parent)
    yield* Deferred.await(sent)
    expect(yield* say(child)).toMatchObject({ outcome: "Handled" })
    const above = yield* park(root)
    for (const who of [parent, child]) {
      expect(yield* ops.listParked(who.chartName)).toEqual([])
      yield* refused(say(who), above)
    }
    mail.delete(parent.chartName)
    yield* ended(yield* redrive(above))
    expect(yield* say(child)).toMatchObject({ outcome: "Handled" })
  }).pipe(Effect.provide(layer), Effect.timeout("10 seconds"))
}

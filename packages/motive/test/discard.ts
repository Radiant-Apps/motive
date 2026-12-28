// What a send with `{ discard: true }` waits for, and what becomes of its event.
import { expect } from "@effect/vitest"
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  PrimaryKey,
  References,
  Schema,
  Scope,
} from "effect"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, Identity, type Snapshot } from "@radiantops/motive/driver"

const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
const Hold = Schema.TaggedStruct("Hold", {})
const Begin = Schema.TaggedStruct("Begin", {})
const Pass = Schema.TaggedStruct("Pass", { n: Schema.Int })
const Lock = Schema.TaggedStruct("Lock", {})
const Look = Schema.TaggedStruct("Look", {})
const Found = Schema.TaggedStruct("Found", { n: Schema.Int })
/** Its key is part of its data. */
class Pay extends Schema.TaggedClass<Pay, { readonly brand: unique symbol }>()("Pay", {
  account: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.account
  }
}
const Soon = Timer.relative("Soon")
/** The handler that gives this timer its duration keeps a step busy. */
const Slow = Timer.relative("Slow")
const Limit = Timer.relative("Limit")
const Errand = Activity.make("Errand", { input: Schema.Struct({}), success: Schema.Void })
const Scan = Activity.make("Scan", { input: Schema.Struct({}), success: Schema.Void })
const notes = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk", { notes }) {
  static states = States.make(() => [Free, Held])
  static rules = clerkRules(this, ({ on }) => [
    on(Note).update(Clerk, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
class Free extends State.Atomic<Free>()("Free") {
  static rules = clerkRules(this, ({ on }) => [on(Hold, Held)])
}
class Held extends State.Atomic<Held>()("Held") {
  static rules = clerkRules(this, ({ arm, on }) => [arm(Slow), on(Slow.Done)])
}
const clerk = Statechart.make(Clerk, { accepts: [Note, Hold] })
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", { notes }) {
  static states = States.make(() => [Idle, Waiting, Busy])
  static rules = deskRules(this, ({ invoke, on, spawn }) => [
    spawn(clerk),
    on(clerk.Defect),
    invoke(Errand, () => ({})),
    on([Errand.Done, Errand.Error]),
    on(Note).update(Desk, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
    on(Pass).send(clerk.events.Note, ({ event }) => ({ n: event.n })),
    on(Lock).send(clerk.events.Hold),
    on(Pay),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = deskRules(this, ({ on }) => [on(Hold, Busy), on(Begin, Waiting)])
}
/** The next step belongs to the machine's own timer, so the machine parks if it fails. */
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = deskRules(this, ({ arm, on }) => [arm(Soon), on(Soon.Done, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ arm, on }) => [arm(Slow), on(Slow.Done)])
}
const desk = Statechart.make(Desk, { accepts: [Note, Hold, Begin, Pass, Lock, Pay] })
const scoutRules = Rules.of<typeof Scout>()
class Scout extends State.Compound<Scout>()("Scout") {
  static states = States.make(() => [Away, Home])
}
class Away extends State.Atomic<Away>()("Away") {
  static rules = scoutRules(this, ({ invoke, on }) => [
    invoke(Scan, () => ({})),
    on([Scan.Done, Scan.Error], Home),
  ])
}
class Home extends State.Done<Home>()("Home") {}
const scout = Statechart.make(Scout)
const searchRules = Rules.of<typeof Search>()
class Search extends State.Compound<Search>()("Search", { notes }) {
  static states = States.make(() => [Ready, Looking, Over])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = searchRules(this, ({ on }) => [on(Look, Looking)])
}
/** Three things can end this state. After that, nobody listens to `Found` any more. */
class Looking extends State.Atomic<Looking>()("Looking") {
  static rules = searchRules(this, ({ arm, invoke, on, spawn }) => [
    arm(Limit),
    invoke(Scan, () => ({})),
    spawn(scout),
    on(Found).update(Search, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
    on(Limit.Done, Over),
    on([Scan.Done, Scan.Error], Over),
    on([scout.Done, scout.Defect], Over),
  ])
}
class Over extends State.Atomic<Over>()("Over") {}
const search = Statechart.make(Search, { accepts: [Look, Found] })

type Machine = Engine.Incident["target"]
type Work = Map<string, Effect.Effect<void>>
/** What each machine does in a step that is busy, and in its Activity. */
const steps: Work = new Map()
const errands: Work = new Map()
const run = (work: Work, { meta }: { readonly meta: { readonly instanceId: string } }) =>
  Effect.suspend(() => work.get(meta.instanceId) ?? Effect.void)
const slow = (args: Parameters<typeof run>[1]) => Effect.as(run(steps, args), "1 hour" as const)
/** What the machine, its Activity and its child do while it looks for something. */
const looks = { limit: Effect.succeed(0), scan: Effect.void, scout: Effect.void }
export const charts = Layer.mergeAll(
  scout.toLayer({ activities: { Scan: () => Effect.suspend(() => looks.scout) } }),
  search.toLayer({
    timers: { Limit: () => Effect.suspend(() => looks.limit) },
    activities: { Scan: () => Effect.suspend(() => looks.scan) },
  }),
  clerk.toLayer({ timers: { Slow: slow } }),
  desk.toLayer({
    timers: { Slow: slow, Soon: () => 0 },
    activities: { Errand: (args) => run(errands, args) },
  }),
)
/** Let the engine get to where it has to wait. */
const meanwhile = Effect.sleep("20 millis")
type Host<E> = Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>
const broken = Logger.make(({ message }) => {
  if (String(message).includes("Dropped an accepted command")) throw new Error("The log is full")
})

const office = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  steps.clear()
  errands.clear()
  const at = (instanceId: string): Machine => ({ chartName: desk.name, instanceId })
  const note = (n: number) => Note.make({ n })
  /** It has to return while the machine is busy, so do not wait for ever. */
  const post = (who: Machine, n: number) =>
    engine
      .send(who.chartName, who.instanceId, note(n), { discard: true })
      .pipe(Effect.timeoutOption("5 seconds"), Effect.map(Option.isSome))
  const send = (who: Machine, event: unknown) => engine.send(who.chartName, who.instanceId, event)
  const read = (who: Machine) =>
    Effect.map(
      engine.snapshot(who.chartName, who.instanceId),
      ({ states }) => (states[0] as { readonly notes: readonly number[] }).notes,
    )
  /** Events that nobody waits for are applied a moment later. */
  const noted = (who: Machine, count: number) =>
    Effect.gen(function* () {
      while (true) {
        const found = yield* read(who)
        if (found.length >= count) return found
        yield* Effect.sleep("5 millis")
      }
    })
  /** Keep the next busy step of this machine open. It then does `last`. */
  const hold = (
    who: Machine,
    first: Effect.Effect<unknown> = Effect.void,
    last: Effect.Effect<void> = Effect.void,
  ) => {
    const begun = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    steps.set(
      who.instanceId,
      first.pipe(
        Effect.andThen(Deferred.succeed(begun, undefined)),
        Effect.andThen(Deferred.await(go)),
        Effect.andThen(last),
      ),
    )
    return { begun: Deferred.await(begun), end: Deferred.succeed(go, undefined) }
  }
  const childOf = (parent: Machine) =>
    Effect.gen(function* () {
      const frame: Snapshot.Frame = yield* engine.snapshot(parent.chartName, parent.instanceId)
      const child: Machine = { chartName: clerk.name, instanceId: Identity.child(frame.children[0]!) }
      yield* engine
        .snapshot(child.chartName, child.instanceId)
        .pipe(Effect.retry({ while: (e) => e._tag === "InstanceNotStarted" }))
      return child
    })
  const incident = (who: Machine) =>
    Effect.gen(function* () {
      while (true) {
        const all = yield* ops.listParked(who.chartName)
        const found = all.find(({ target }) => target.instanceId === who.instanceId)
        if (found) return found
        yield* Effect.sleep("5 millis")
      }
    })
  const redrive = ({ target, incidentId }: Engine.Incident) =>
    ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "redrive-" + target.instanceId })
  return { engine, ops, at, note, post, send, read, noted, hold, childOf, incident, redrive }
})
const host = <A, E, R, E2>(body: Effect.Effect<A, E, R>, layer: Host<E2>) =>
  body.pipe(Effect.provide(layer), Effect.timeout("10 seconds"))

/** One step of the machine is busy until the test ends it. Every send comes back before that. */
export const busy = <E>(layer: Host<E>) =>
  host(
    Effect.gen(function* () {
      const { engine, at, note, post, send, read, noted, hold } = yield* office
      const [one, two] = [at("one"), at("two")]
      const back: string[] = []
      const posts = (from: string, n: number) =>
        Effect.gen(function* () {
          for (const who of [one, two])
            if (yield* Effect.orDie(post(who, n))) back.push(from + " to " + who.instanceId)
        })
      const [arrived, leave, left] = [1, 2, 3].map(() => Deferred.makeUnsafe<void>())
      errands.set(
        "one",
        Deferred.succeed(arrived!, undefined).pipe(
          Effect.andThen(Deferred.await(leave!)),
          Effect.andThen(posts("Activity", 3)),
          Effect.andThen(Deferred.succeed(left!, undefined)),
        ),
      )
      for (const who of [one, two]) yield* engine.start(who.chartName, who.instanceId)
      yield* Deferred.await(arrived!)
      const second = hold(two)
      const holding = [yield* Effect.forkChild(send(two, Hold.make({})))]
      yield* second.begun
      // A handler that runs inside the step sends too.
      const first = hold(one, posts("step", 1))
      holding.push(yield* Effect.forkChild(send(one, Hold.make({}))))
      yield* first.begun
      yield* posts("outside", 2)
      yield* Deferred.succeed(leave!, undefined)
      yield* Deferred.await(left!)
      const last = yield* Effect.forkChild(send(one, note(4)))
      yield* meanwhile
      expect(last.pollUnsafe()).toBeUndefined()
      expect(back).toEqual(
        ["step", "outside", "Activity"].flatMap((from) => [from + " to one", from + " to two"]),
      )
      yield* first.end
      yield* second.end
      for (const fiber of holding) expect(yield* Fiber.join(fiber)).toMatchObject({ outcome: "Handled" })
      // A send that waits for its answer does not pass the events before it. On Cluster, what a
      // step sends is saved with that step, so the first event can come after the others.
      expect(yield* Fiber.join(last)).toMatchObject({ outcome: "Handled" })
      expect((yield* read(one)).filter((n) => n > 1)).toEqual([2, 3, 4])
      expect([...(yield* noted(one, 4))].filter((n) => n === 1)).toEqual([1])
      const heard = yield* noted(two, 3)
      expect(heard.filter((n) => n > 1)).toEqual([2, 3])
      expect(heard).toHaveLength(3)
      // An interrupt does not pass them either.
      yield* post(two, 5)
      yield* engine.interrupt(two.chartName, two.instanceId)
      expect(yield* read(two)).toEqual([...heard, 5])
    }),
    layer,
  )

/** The machine parks after it has taken events. It refuses new ones until somebody redrives it. */
export const parks = <E>(layer: Host<E>) =>
  host(
    Effect.gen(function* () {
      const { engine, at, note, post, send, read, hold, incident, redrive } = yield* office
      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const failing = hold(one, Effect.void, Effect.die(new Error("No duration")))
      yield* send(one, Begin.make({}))
      yield* failing.begun
      for (const n of [1, 2]) expect(yield* post(one, n)).toBe(true)
      const waiting = yield* Effect.forkChild(Effect.flip(send(one, note(9))))
      yield* meanwhile
      yield* failing.end
      const parked = yield* incident(one)
      expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "InstanceParked" })
      expect(yield* Effect.flip(post(one, 3))).toEqual(
        new Engine.InstanceParked({ ...one, incidentId: parked.incidentId }),
      )
      const again = hold(one)
      const answer = yield* Effect.forkChild(redrive(parked))
      yield* again.begun
      expect(yield* post(one, 4)).toBe(true)
      yield* again.end
      yield* Fiber.join(answer)
      const { snapshot } = engine
      yield* snapshot(one.chartName, one.instanceId).pipe(
        Effect.retry({ while: (e) => e._tag === "InstanceParked" }),
      )
      expect(yield* send(one, note(5))).toMatchObject({ outcome: "Handled" })
      expect(yield* read(one)).toEqual([1, 2, 4, 5])
    }),
    layer,
  )

/** The same for a machine below the one that parks. On Cluster, a parent and its child never take a step at
 * the same time, so there the step of the parent alone keeps the child from taking its events. */
export const below = <E>(layer: Host<E>, together = true) =>
  host(
    Effect.gen(function* () {
      const { engine, at, note, post, send, noted, hold, childOf, incident, redrive } = yield* office
      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const child = yield* childOf(one)
      const slowly = hold(child)
      const holding = yield* Effect.forkChild(
        Effect.exit(together ? Effect.asVoid(send(child, Hold.make({}))) : Effect.void),
      )
      if (together) yield* slowly.begun
      const failing = hold(one, Effect.void, Effect.die(new Error("No duration")))
      yield* send(one, Begin.make({}))
      yield* failing.begun
      for (const n of [1, 2]) expect(yield* post(child, n)).toBe(true)
      yield* meanwhile
      yield* failing.end
      const parked = yield* incident(one)
      expect(yield* Effect.flip(post(child, 3))).toMatchObject({
        _tag: "InstanceParked",
        incidentId: parked.incidentId,
      })
      yield* slowly.end
      yield* Fiber.join(holding)
      const again = hold(one)
      const answer = yield* Effect.forkChild(redrive(parked))
      yield* again.begun
      expect(yield* post(child, 4)).toBe(true)
      yield* again.end
      yield* Fiber.join(answer)
      expect(yield* noted(child, 3)).toEqual([1, 2, 4])
      expect(yield* send(child, note(5))).toMatchObject({ outcome: "Handled" })
      expect(yield* noted(child, 4)).toEqual([1, 2, 4, 5])
    }),
    layer,
  )

/** What the parent sends to its child fails, and the child has taken an event by then. That event waits for the
 * parent, so the redrive goes past it. This is for memory. In the other engines, such a child ends, and its
 * parent gets the Defect. */
export const redriven = <E>(layer: Host<E>) =>
  host(
    Effect.gen(function* () {
      const { engine, at, note, post, send, noted, hold, childOf, incident, redrive } = yield* office
      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const child = yield* childOf(one)
      const failing = hold(child, Effect.void, Effect.die(new Error("No duration")))
      const passing = yield* Effect.forkChild(send(one, Lock.make({})))
      yield* failing.begun
      expect(yield* post(child, 1)).toBe(true)
      yield* failing.end
      yield* Fiber.join(passing)
      const parked = yield* incident(one)
      const again = hold(child)
      const answer = yield* Effect.forkChild(redrive(parked))
      yield* again.begun
      yield* again.end
      yield* Fiber.join(answer)
      expect(yield* noted(child, 1)).toEqual([1])
      expect(yield* send(child, note(2))).toMatchObject({ outcome: "Handled" })
      expect(yield* noted(child, 2)).toEqual([1, 2])
    }),
    layer,
  )

/** An event that a child has taken fails, and another one is behind it. The child ends, and its parent gets the
 * Defect. This is for memory. The other engines drop the event, and the child goes on. */
export const childFails = <E>(layer: Host<E>) =>
  host(
    Effect.gen(function* () {
      const { engine, ops, at, note, post, send, hold, childOf } = yield* office
      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const child = yield* childOf(one)
      const step = hold(child, Effect.void, Effect.die(new Error("No duration")))
      yield* engine.send(child.chartName, child.instanceId, Hold.make({}), { discard: true })
      yield* step.begun
      expect(yield* post(child, 1)).toBe(true)
      yield* step.end
      const ended = engine
        .snapshot(child.chartName, child.instanceId)
        .pipe(
          Effect.tap(Effect.sleep("5 millis")),
          Effect.repeat({ until: ({ _tag }) => _tag !== "Running" }),
        )
      expect(yield* ended).toMatchObject({ _tag: "Escalated" })
      expect(yield* ops.listParked(one.chartName)).toEqual([])
      expect(yield* send(one, note(2))).toMatchObject({ outcome: "Handled" })
    }),
    layer,
  )

/** A step can interrupt itself, and would do so again each time. So a durable engine drops its event and goes on.
 * The memory engine parks the machine, as for any other failure of a rule. */
export const gone = <E>(layer: Host<E>) => {
  const told: unknown[] = []
  const logger = Logger.make(({ message, fiber }) => {
    const [text, why] = [message].flat()
    if (String(text).startsWith("Dropped"))
      told.push({ text, why, ...fiber.getRef(References.CurrentLogAnnotations) })
  })
  return host(
    Effect.gen(function* () {
      const { engine, ops, at, post, noted, hold } = yield* office
      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const step = hold(one, Effect.void, Effect.interrupt)
      yield* engine.send(one.chartName, one.instanceId, Hold.make({}), { discard: true })
      yield* step.begun
      yield* post(one, 1)
      yield* step.end
      expect(yield* noted(one, 1)).toEqual([1])
      expect(told).toMatchObject([{ text: "Dropped an accepted command", why: "Interrupted", ...one }])
      expect(yield* ops.listParked(one.chartName)).toEqual([])
    }),
    layer.pipe(Layer.provideMerge(Logger.layer([logger]))),
  )
}

/** An interrupt says once which events it has dropped, but not what is in them. A key can be from the data. */
export const interrupted = <E>(layer: Host<E>) => {
  const told: unknown[] = []
  const logger = Logger.make(({ logLevel, message, fiber }) => {
    const [text] = [message].flat()
    if (String(text).startsWith("Dropped"))
      told.push([logLevel, text, fiber.getRef(References.CurrentLogAnnotations)])
  })
  return host(
    Effect.gen(function* () {
      const { engine, ops, at, note, send, hold, incident } = yield* office
      const one = at("one")
      const post = (event: unknown, messageId?: string) =>
        engine.send(one.chartName, one.instanceId, event, {
          discard: true,
          ...(messageId !== undefined && { messageId }),
        })
      yield* engine.start(one.chartName, one.instanceId)
      const failing = hold(one, Effect.void, Effect.die(new Error("No duration")))
      yield* send(one, Begin.make({}))
      yield* failing.begun
      yield* post(note(1), "first")
      yield* post({ _tag: "Pay", account: "private" })
      yield* post({ _tag: "Pay", account: "secret" }, "secret")
      for (let n = 0; n < 20; n++) yield* post(note(n))
      yield* failing.end
      const { target, incidentId } = yield* incident(one)
      yield* ops.interruptParked({ target, expectedIncidentId: incidentId, requestId: "end" })
      while (!told.length) yield* Effect.sleep("5 millis")
      yield* engine.interrupt(one.chartName, one.instanceId)
      yield* meanwhile
      const events = ["Note", "Pay", "Pay", ...Array.from({ length: 17 }, () => "Note")].map((event) => ({
        event,
      }))
      expect(told).toEqual([
        ["Warn", "Dropped accepted events with their interrupted machine", { ...one, count: 23, events }],
      ])
    }),
    layer.pipe(Layer.provideMerge(Logger.layer([logger]))),
  )
}

/** Something waits for an event that its machine has taken, and the engine closes. Nobody takes that event any
 * more. This is for memory, where the event is gone with the engine. */
export const closes = <E>(
  layer: Host<E>,
  waiting: "the cleanup of a handler" | "a message of the parent",
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    yield* Effect.gen(function* () {
      const { engine, at, note, send, hold, childOf } = yield* office
      const [one, two] = [at("one"), at("two")]
      const working = yield* Deferred.make<void>()
      errands.set(
        "two",
        Effect.andThen(Deferred.succeed(working, undefined), Effect.never).pipe(
          Effect.onInterrupt(() => Effect.exit(send(one, note(1)))),
        ),
      )
      yield* engine.start(one.chartName, one.instanceId)
      const parent = waiting === "a message of the parent"
      const who = parent ? yield* childOf(one) : one
      const step = hold(who)
      yield* engine.send(who.chartName, who.instanceId, Hold.make({}), { discard: true })
      yield* step.begun
      if (parent) yield* send(one, Pass.make({ n: 1 }))
      else {
        yield* engine.start(two.chartName, two.instanceId)
        yield* Deferred.await(working)
      }
      yield* meanwhile
    }).pipe(Effect.provide(context))
    yield* Fiber.await(yield* Effect.forkDetach(Scope.close(scope, Exit.void)))
  }).pipe(Effect.timeout("3 seconds"))

/** Every other command comes after the events that were taken before it, also if a logger throws. */
export const inTurn = <E>(layer: Host<E>) =>
  host(
    Effect.gen(function* () {
      const { engine, at, note, post, send, read, noted, hold, childOf } = yield* office
      // An event starts this machine. So the start finds it running.
      const fresh = at("fresh")
      expect(yield* post(fresh, 1)).toBe(true)
      expect(yield* engine.start(fresh.chartName, fresh.instanceId)).toMatchObject({
        outcome: "AlreadyStarted",
      })
      expect(yield* read(fresh)).toEqual([1])
      const ended = at("ended")
      expect(yield* post(ended, 1)).toBe(true)
      yield* engine.interrupt(ended.chartName, ended.instanceId)
      expect(yield* read(ended)).toEqual([1])

      const one = at("one")
      yield* engine.start(one.chartName, one.instanceId)
      const child = yield* childOf(one)
      const step = hold(child)
      const holding = yield* Effect.forkChild(send(child, Hold.make({})))
      yield* step.begun
      for (const n of [1, 2, 3]) expect(yield* post(child, n)).toBe(true)
      // The parent's rule sends to the child, too.
      const passing = yield* Effect.forkChild(send(one, Pass.make({ n: 4 })))
      yield* meanwhile
      yield* step.end
      yield* Fiber.join(holding)
      yield* Fiber.join(passing)
      expect(yield* noted(child, 4)).toEqual([1, 2, 3, 4])

      // The log says that the second event is lost, and throws. The third one is applied all the same.
      const busyStep = hold(one)
      const busyOne = yield* Effect.forkChild(send(one, Hold.make({})))
      yield* busyStep.begun
      for (const [n, messageId] of [
        [5, "first"],
        [6, "first"],
        [7, "third"],
      ] as const)
        yield* engine.send(one.chartName, one.instanceId, note(n), { discard: true, messageId })
      yield* busyStep.end
      yield* Fiber.join(busyOne)
      expect(yield* send(one, note(8))).toMatchObject({ outcome: "Handled" })
      expect(yield* read(one)).toEqual([5, 7, 8])
    }),
    layer.pipe(Layer.provideMerge(Logger.layer([broken]))),
  )

/** What ends a state comes after the events that the machine had taken by then. */
export const ends = <E>(layer: Host<E>, by: "an Activity" | "a child" | "a timer") =>
  host(
    Effect.gen(function* () {
      const { engine, send, read } = yield* office
      const one = { chartName: search.name, instanceId: "one" }
      const all = Array.from({ length: 20 }, (_, n) => n)
      // In memory an event runs in the context of its sender. With this one, the mailbox is free for a
      // moment between two events.
      const tell = Effect.forEach(
        all,
        (n) => engine.send(one.chartName, one.instanceId, Found.make({ n }), { discard: true }),
        { discard: true },
      ).pipe(Effect.orDie, Effect.provideService(References.MaxOpsBeforeYield, 1))
      const [asked, told] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
      looks.scan = by === "an Activity" ? tell : Effect.never
      looks.scout = by === "a child" ? tell : Effect.never
      // The step that starts the timer asks for its duration. So the machine is still busy, and the
      // timer is due as soon as that step is over.
      looks.limit =
        by === "a timer"
          ? Deferred.succeed(asked, undefined).pipe(Effect.andThen(Deferred.await(told)), Effect.as(0))
          : Effect.succeed(3_600_000)
      yield* engine.start(one.chartName, one.instanceId)
      const looking = yield* Effect.forkChild(send(one, Look.make({})))
      if (by === "a timer") {
        yield* Deferred.await(asked)
        yield* tell
        yield* Deferred.succeed(told, undefined)
      }
      yield* Fiber.join(looking)
      const isOver = Effect.map(engine.snapshot(one.chartName, one.instanceId), ({ states }) =>
        states.some((state) => state instanceof Over),
      )
      while (!(yield* isOver)) yield* Effect.sleep("5 millis")
      expect(yield* read(one)).toEqual(all)
    }),
    layer,
  )

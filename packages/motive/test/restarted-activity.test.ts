import { decision } from "./decision-fault.js"
// Parking stops the Activities of a machine. A redrive has to start them again, and that can fail too.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope } from "effect"
import {
  Activity,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"

const Close = Schema.TaggedStruct("Close", {})
const Later = Timer.relative("Later")
const Desk = Resource.make("Desk", { key: Schema.String, resource: Schema.String })
const input = Schema.Struct({ desk: Desk.Input })
const Copy = Activity.make("Copy", { input, success: Schema.Void })
const File = Activity.make("File", { input, success: Schema.Void })
let desks = () => 2
const officeRules = Rules.of<typeof Office>()
class Office extends State.Compound<Office>()("Office") {
  static states = States.make(() => [Day, Night])
  static rules = officeRules(this, ({ provide, invoke, on }) => [
    provide(Desk, { capacity: () => desks() }),
    invoke(Copy, () => ({ desk: Desk.acquire("one") })),
    invoke(File, () => ({ desk: Desk.acquire("two") })),
    on([Copy.Done, Copy.Error, File.Done, File.Error]),
  ])
}
class Day extends State.Atomic<Day>()("Day") {
  static rules = officeRules(this, ({ on }) => [on(Close, Night)])
}
class Night extends State.Atomic<Night>()("Night") {
  static rules = officeRules(this, ({ arm, on }) => [arm(Later), on(Later.Done)])
}
const office = Statechart.make(Office, { accepts: [Close] })
const hooks = Desk.toLayer(
  Desk.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
const offline = Effect.die(new Error("offline"))
const soon = Effect.sleep("20 millis")
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.repeat(read, { until: done, schedule: Schedule.spaced("1 millis") })

/** An office that parks once `fail` is called, and does no more than say so. */
const open = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps

  const closing = yield* Deferred.make<void>()
  const closed = yield* Deferred.make<void>()
  const starts = { Copy: 0, File: 0 }
  const work = (name: keyof typeof starts) => () =>
    Effect.suspend(() => {
      starts[name]++
      return Effect.never
    })
  let opened = offline as Effect.Effect<void>
  desks = () => 2
  yield* office
    .register({
      activities: { Copy: work("Copy"), File: work("File") },

      timers: {
        Later: () =>
          Effect.as(
            Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(closed)),
            3_600_000,
          ),
      },
    })
    .pipe(Effect.provide(hooks))
  yield* engine.start(office.name, "one")
  const started = (times: number) =>
    until(Effect.succeed(starts), ({ Copy, File }) => Copy === times && File === times)
  yield* started(1)
  const incident = Effect.map(
    until(ops.listParked(office.name), (all) => all.length > 0),
    ([it]) => ({ target: it!.target, expectedIncidentId: it!.incidentId, duties: it!.duties }),
  )
  return {
    engine,
    ops,
    starts,
    started,
    incident,
    /** Park the machine, and then repair what had failed. */
    fail: Effect.gen(function* () {
      yield* decision(office.name, () => opened)
      const it = yield* incident
      opened = Effect.void
      return it
    }),
    /** Begin a step that keeps the machine's mailbox until `closed`. */
    close: Effect.andThen(
      engine.send(office.name, "one", Close.make({}), { discard: true }),
      Deferred.await(closing),
    ),
    closed: Deferred.succeed(closed, undefined),
  }
})
const memory = <A, E>(
  body: Effect.Effect<A, E, Engine.StatechartEngine | Engine.StatechartOps>,
): Effect.Effect<A, E | { readonly _tag: string }> =>
  body.pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds"))

for (const [which, works] of [
  ["none of them", 0],
  ["only the first one", 1],
] as const)
  it.live(`an Activity that cannot start again after a redrive is not lost, if ${which} can`, () =>
    memory(
      Effect.gen(function* () {
        const { engine, ops, starts, started, incident, fail } = yield* open
        const first = yield* fail
        let steps = 0
        desks = () => {
          if (steps++ >= works) throw new Error("no desks")
          return 2
        }
        expect(yield* ops.redriveParked({ ...first, requestId: "first" })).toMatchObject({
          outcome: "StillParked",
        })
        expect(steps).toBe(works + 1)
        const next = yield* incident
        expect(next.expectedIncidentId).not.toBe(first.expectedIncidentId)
        expect(next.duties).toMatchObject([{ kind: "Progress", state: "Failed", attempts: 1 }])
        // Nothing runs before the incident is over.
        yield* soon
        expect(starts).toEqual({ Copy: 1, File: 1 })
        desks = () => 2
        expect(yield* ops.redriveParked(next)).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
        yield* started(2)
        yield* soon
        expect(starts).toEqual({ Copy: 2, File: 2 })
        expect(yield* engine.snapshot(office.name, "one")).toMatchObject({
          activities: [{ delivery: { delivery: 2 } }, { delivery: { delivery: 2 } }],
        })
      }),
    ),
  )

it.live("an interrupt can replace a redrive that is starting the Activities again", () =>
  memory(
    Effect.gen(function* () {
      const { ops, starts, fail, close, closed } = yield* open
      yield* close
      const incident = yield* fail
      const redrive = yield* Effect.forkChild(ops.redriveParked({ ...incident, requestId: "redrive" }))
      yield* soon
      const interrupt = yield* Effect.forkChild(ops.interruptParked({ ...incident, requestId: "stop" }))
      expect(yield* Fiber.join(redrive)).toMatchObject({ outcome: "Superseded" })
      yield* closed
      expect(yield* Fiber.join(interrupt)).toMatchObject({ outcome: "Interrupted" })
      yield* soon
      expect(starts).toEqual({ Copy: 1, File: 1 })
    }),
  ),
)

it.live("closing the engine ends a redrive that is starting the Activities again", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(Engine.layerMemory, scope)
    const { redrive, starts } = yield* Effect.gen(function* () {
      const { ops, starts, fail, close } = yield* open
      yield* close
      return { starts, redrive: yield* Effect.forkDetach(ops.redriveParked(yield* fail)) }
    }).pipe(Effect.provide(context))
    yield* soon
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.await(redrive)
    expect(starts).toEqual({ Copy: 1, File: 1 })
  }).pipe(Effect.timeout("3 seconds")),
)

const Go = Schema.TaggedStruct("Go", {})
const Posted = Schema.TaggedStruct("Posted", {})
const Old = Timer.relative("Old", { input: Schema.String }).each("Olds")
const Copies = Resource.make("Copies", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Old),
)
const Write = Activity.make("Write", { success: Schema.String })
const Print = Activity.make("Print", { success: Copies.Output })
const Post = Activity.make("Post", { success: Schema.Never, emits: [Posted], sends: [Go] })
const Bell = Timer.relative("Bell")
const pressRules = Rules.of<typeof Press>()
class Press extends State.Compound<Press>()("Press", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Idle, Busy])
  static rules = pressRules(this, ({ provide, invoke, on }) => [
    provide(Copies, { capacity: () => desks() }),
    invoke(Write),
    invoke(Print),
    invoke(Post),
    on(Write.Done, Busy).update(Press, ({ event }) => ({ text: event.value })),
    on([Print.Done, Print.Error]),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = pressRules(this, ({ on }) => [on(Go, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = pressRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const press = Statechart.make(Press, { accepts: [Go] })
type Name = "Write" | "Print" | "Post"

/** A press whose Activities each wait for `go`. A step that enters `Busy` or
 * publishes a copy asks for a time, and so keeps the mailbox until `step`. */
const printing = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const [entered, step] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
  const gates = {
    Write: Deferred.makeUnsafe<void>(),
    Print: Deferred.makeUnsafe<void>(),
    Post: Deferred.makeUnsafe<void>(),
  }
  const runs = { Write: 0, Print: 0, Post: 0 }
  const seen: string[] = []
  const hour = Effect.succeed(3_600_000)
  let opened = offline as Effect.Effect<void>
  let time = hour as Effect.Effect<number>
  let crash = false
  let cleanup = Effect.void as Effect.Effect<unknown>
  const asked = Deferred.succeed(entered, undefined).pipe(
    Effect.andThen(Deferred.await(step)),
    Effect.andThen(Effect.suspend(() => time)),
  )
  desks = () => 2
  const work = (name: Name) =>
    Effect.suspend(() => {
      const run = name + " " + ++runs[name]
      return Effect.andThen(Deferred.await(gates[name]), () => (crash ? offline : Effect.succeed(run)))
    })
  yield* press
    .register({
      activities: {
        Write: () => Effect.onInterrupt(work("Write"), () => Effect.suspend(() => cleanup)),
        Print: () => work("Print"),
        Post: ({ emit, send }) =>
          work("Post").pipe(
            Effect.andThen(emit(Posted.make({}))),
            // Parking cannot stop this one, so the handler learns whether its step fails.
            Effect.andThen(Effect.uninterruptible(send(Go.make({})))),
            Effect.andThen(Effect.never),
          ),
      },
      emits: {
        Posted: () => Effect.sync(() => seen.push("Posted")),
      },
      timers: { Bell: () => asked, Old: () => asked },
    })
    .pipe(
      Effect.provide(
        Copies.toLayer({
          prepare: ({ material }) => Effect.succeed(String(material)),
          abandon: () => Effect.sync(() => seen.push("Abandon")),
          settle: ({ _tag }) => Effect.sync(() => seen.push(_tag)),
        }),
      ),
    )
  yield* engine.start(press.name, "one")
  yield* until(Effect.succeed(runs), ({ Write, Print, Post }) => Write + Print + Post === 3)
  return {
    ops,
    runs,
    seen,
    text: Effect.map(engine.snapshot(press.name, "one"), (it) => Option.getOrThrow(it.at(Press)).text),
    /** Wait until the handlers have run and all of this is seen, and then a little for what must not follow. */
    reach: (times: Readonly<typeof runs>, all: readonly string[]) =>
      Effect.andThen(
        until(
          Effect.succeed(runs),
          ({ Write, Print, Post }) =>
            Write >= times.Write && Print >= times.Print && Post >= times.Post && seen.length >= all.length,
        ),
        soon,
      ),
    go: (name: Name) => Deferred.succeed(gates[name], undefined),
    /** Begin a step, which waits for `step`. */
    begin: Effect.andThen(
      engine.send(press.name, "one", Go.make({}), { discard: true }),
      Deferred.await(entered),
    ),
    entered: Deferred.await(entered),
    step: Effect.andThen(Deferred.succeed(step, undefined), soon),
    /** Let that step fail, or work again. */
    answer: (works: boolean, after: Effect.Effect<void> = Effect.void) => {
      time = Effect.andThen(after, works ? hour : offline)
    },
    /** Let that step go on as soon as a redrive has retried the decision. */
    stepAfterRedrive: () => {
      opened = Effect.asVoid(Deferred.succeed(step, undefined))
    },
    /** Let the handler of each Activity throw. */
    crash: () => {
      crash = true
    },
    /** Let Print return as soon as Write is stopped. */
    chain: () => {
      cleanup = Deferred.succeed(gates.Print, undefined)
    },
    parked: until(ops.listParked(press.name), (all) => all.length > 0),
    fail: Effect.gen(function* () {
      yield* decision(press.name, () => opened)
      const [it] = yield* until(ops.listParked(press.name), (all) => all.length > 0)
      opened = Effect.void
      return { target: it!.target, expectedIncidentId: it!.incidentId }
    }),
  }
})
type Gate = Deferred.Deferred<void>

it.live("an Activity that returns because parking stops another one runs again after a redrive", () =>
  memory(
    Effect.gen(function* () {
      const { ops, runs, seen, step, fail, chain } = yield* printing
      yield* step
      chain()
      const incident = yield* fail
      expect(yield* ops.redriveParked(incident)).toMatchObject({ outcome: "ReplayCommitted" })
      yield* until(Effect.succeed(seen), (all) => all.length > 0)
      expect(runs).toEqual({ Write: 2, Print: 2, Post: 2 })
      expect(seen).toEqual(["Publish"])
    }),
  ),
)

for (const [first, early] of [
  ["the redrive", true],
  ["the step before it", false],
] as const)
  it.live(`what an Activity has returned is kept if its machine parks and ${first} comes first`, () =>
    memory(
      Effect.gen(function* () {
        const { ops, runs, seen, text, go, begin, step, fail, reach } = yield* printing
        yield* begin
        // All three wait for their turn now. Only the first two have returned.
        for (const name of ["Write", "Print", "Post"] as const) yield* go(name)
        yield* soon
        const incident = yield* fail
        if (!early) yield* step
        const redrive = yield* Effect.forkChild(ops.redriveParked(incident))
        yield* soon
        yield* step
        expect(yield* Fiber.join(redrive)).toMatchObject({ outcome: "ReplayCommitted" })
        yield* reach({ Write: 1, Print: 1, Post: 2 }, ["Posted", "Publish"])
        expect(runs).toEqual({ Write: 1, Print: 1, Post: 2 })
        expect(yield* text).toBe("Write 1")
        expect(seen.toSorted()).toEqual(["Posted", "Publish"])
      }),
    ),
  )

it.live("what an Activity has returned is kept if a redrive cannot start another one", () =>
  memory(
    Effect.gen(function* () {
      const { ops, runs, seen, text, go, begin, step, fail, reach } = yield* printing
      yield* begin
      yield* go("Write")
      yield* go("Print")
      yield* soon
      const incident = yield* fail
      yield* step
      desks = () => {
        throw new Error("no desks")
      }
      expect(yield* ops.redriveParked({ ...incident, requestId: "first" })).toMatchObject({
        outcome: "StillParked",
      })
      desks = () => 2
      const [next] = yield* ops.listParked(press.name)
      expect(yield* ops.redriveParked({ ...incident, expectedIncidentId: next!.incidentId })).toMatchObject(
        { outcome: "ReplayCommitted" },
      )
      yield* reach({ Write: 1, Print: 1, Post: 2 }, ["Publish"])
      expect(runs).toEqual({ Write: 1, Print: 1, Post: 2 })
      expect(yield* text).toBe("Write 1")
      expect(seen).toEqual(["Publish"])
    }),
  ),
)

for (const [what, name, kind, runs, seen] of [
  ["a result joins the incident and is kept", "Write", "Outcome", { Write: 1, Print: 2, Post: 2 }, []],
  [
    "a Resource that is published joins it and is made again",
    "Print",
    "Publish",
    { Write: 2, Print: 2, Post: 2 },
    ["Abandon", "Publish"],
  ],
  [
    "a report does not join it, because its Activity runs again",
    "Post",
    undefined,
    { Write: 2, Print: 2, Post: 2 },
    ["Posted", "Posted"],
  ],
] as const)
  it.live(`if the step of an Activity fails after the machine has parked, ${what}`, () =>
    memory(
      Effect.gen(function* () {
        const press = yield* printing
        yield* press.go(name)
        yield* press.entered
        const { target } = yield* press.fail
        press.answer(false)
        yield* press.step
        const [incident] = yield* press.parked
        expect(incident!.duties.filter(({ state }) => state === "Failed")).toMatchObject([
          { kind: "Event", source: "Held" },
          ...(kind ? [{ kind, source: "Held" }] : []),
        ])
        press.answer(true)
        expect(
          yield* press.ops.redriveParked({ target, expectedIncidentId: incident!.incidentId }),
        ).toMatchObject({ outcome: "ReplayCommitted" })
        yield* press.reach(runs, seen)
        expect(press.runs).toEqual(runs)
        expect(press.seen).toEqual(seen)
        expect(yield* press.text).toBe(name === "Write" ? "Write 1" : "")
      }),
    ),
  )

// In one of these turns the redrive has seen that nothing else has failed, but not yet asked for this Activity.
for (const turns of [0, 1, 2, 3, 4])
  it.live(
    `a result is kept if its step fails ${turns} turns after a redrive has done the failed work`,
    () =>
      memory(
        Effect.gen(function* () {
          const press = yield* printing
          yield* press.go("Write")
          yield* press.entered
          const incident = yield* press.fail
          press.stepAfterRedrive()
          press.answer(false, Effect.repeat(Effect.yieldNow, { times: turns }))
          expect(yield* press.ops.redriveParked({ ...incident, requestId: "first" })).toMatchObject({
            outcome: "StillParked",
          })
          press.answer(true)
          const [next] = yield* press.parked
          expect(
            yield* press.ops.redriveParked({ ...incident, expectedIncidentId: next!.incidentId }),
          ).toMatchObject({ outcome: "ReplayCommitted" })
          yield* soon
          expect(press.runs.Write).toBe(1)
          expect(yield* press.text).toBe("Write 1")
        }),
      ),
  )

it.live("an Activity that crashes is in the incident once if its machine has no rule for that", () =>
  memory(
    Effect.gen(function* () {
      const { crash, go, parked } = yield* printing
      crash()
      yield* go("Write")
      yield* parked
      yield* soon
      const [incident] = yield* parked
      expect(incident!.duties.filter(({ state }) => state === "Failed")).toMatchObject([
        { kind: "Outcome" },
      ])
    }),
  ),
)

const Call = Activity.make("Call", { success: Schema.Void, error: Schema.String })
const Again = Retry.make("Again")
const phoneRules = Rules.of<typeof Phone>()
class Phone extends State.Compound<Phone>()("Phone", {
  failures: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Silent, Ringing])
  static rules = phoneRules(this, ({ invoke, on }) => [
    invoke(Call).retry(Again),
    on(Call.Error).update(Phone, ({ state }) => ({ failures: state.failures + 1 })),
    on(Call.Done),
  ])
}
class Silent extends State.Atomic<Silent>()("Silent") {
  static rules = phoneRules(this, ({ on }) => [on(Go, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = phoneRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const phone = Statechart.make(Phone, { accepts: [Go] })
for (const first of ["the redrive", "the step before it"])
  it.live(`a failed attempt that waits to be tried again counts once if ${first} comes first`, () =>
    memory(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const [busy, entered, step] = Array.from({ length: 3 }, () => Deferred.makeUnsafe<void>()) as [
          Gate,
          Gate,
          Gate,
        ]
        let runs = 0
        let opened = offline as Effect.Effect<void>
        yield* phone.register({
          activities: {
            Call: () =>
              Effect.suspend(() => {
                runs++
                return Effect.andThen(Deferred.await(busy), Effect.fail("busy"))
              }),
          },

          timers: {
            Bell: () =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(step)),
                Effect.as(3_600_000),
              ),
          },
          retries: { Again: () => ({ times: 1 }) },
        })
        yield* engine.start(phone.name, "one")
        yield* until(
          Effect.sync(() => runs),
          (count) => count === 1,
        )
        yield* engine.send(phone.name, "one", Go.make({}), { discard: true })
        yield* Deferred.await(entered)
        yield* Deferred.succeed(busy, undefined)
        yield* soon
        yield* decision(phone.name, () => opened)
        const [incident] = yield* until(ops.listParked(phone.name), (all) => all.length > 0)
        opened = Effect.void
        if (first === "the step before it") yield* Deferred.succeed(step, undefined)
        yield* soon
        const { target, incidentId } = incident!
        const redrive = yield* Effect.forkChild(
          ops.redriveParked({ target, expectedIncidentId: incidentId }),
        )
        yield* soon
        yield* Deferred.succeed(step, undefined)
        expect(yield* Fiber.join(redrive)).toMatchObject({ outcome: "ReplayCommitted" })
        const failures = Effect.map(
          engine.snapshot(phone.name, "one"),
          (it) => Option.getOrThrow(it.at(Phone)).failures,
        )
        yield* until(failures, (count) => count > 0)
        yield* soon
        // The first attempt and the one that the policy allows.
        expect({ runs, failures: yield* failures }).toEqual({ runs: 2, failures: 1 })
      }),
    ),
  )

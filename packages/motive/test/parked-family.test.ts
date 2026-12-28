import { decision } from "./decision-fault.js"
// In memory a family parks at its root. What was already on its way below it when that happens has to wait too.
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
import { Identity } from "@radiantops/motive/driver"

const Announce = Schema.TaggedStruct("Announce", {})
const Announced = Schema.TaggedStruct("Announced", {})
const Begin = Schema.TaggedStruct("Begin", {})
const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Report = Activity.make("Report", { success: Schema.Void, sends: [Note] })
const Check = Activity.make("Check", { success: Schema.Void })
const Alarm = Timer.relative("Alarm")

const scribeRules = Rules.of<typeof Scribe>()
class Scribe extends State.Compound<Scribe>()("Scribe", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Ready, Busy])
  static rules = scribeRules(this, ({ invoke, on }) => [
    invoke(Report),
    on(Note).update(Scribe, ({ target, event }) => ({ log: target.log + event.text })),
    on(Report.Done).update(Scribe, ({ target }) => ({ log: target.log + "!" })),
    on(Report.Error),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = scribeRules(this, ({ on }) => [on(Begin, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = scribeRules(this, ({ arm, invoke, on }) => [
    arm(Alarm),
    invoke(Check),
    on(Alarm.Done).update(Scribe, ({ target }) => ({ log: target.log + "t" })),
    on(Check.Done).update(Scribe, ({ target }) => ({ log: target.log + "c" })),
    on(Check.Error),
  ])
}
const scribe = Statechart.make(Scribe, { accepts: [Begin] })
const editorRules = Rules.of<typeof Editor>()
class Editor extends State.Atomic<Editor>()("Editor") {
  static rules = editorRules(this, ({ spawn, on }) => [
    spawn(scribe),
    on(scribe.Defect),
    on(Announce).emit(Announced),
    on(Begin).send(scribe.events.Begin),
  ])
}
const editor = Statechart.make(Editor, { accepts: [Announce, Begin] })

type Gate = Deferred.Deferred<void>
const soon = Effect.sleep("20 millis")
const offline = Effect.die(new Error("offline"))
const parked = (name: string, failed = 1) =>
  Effect.flatMap(Engine.StatechartOps, (ops) => ops.listParked(name)).pipe(
    Effect.repeat({
      until: ([incident]) => incident?.duties.filter(({ state }) => state === "Failed").length === failed,
      schedule: Schedule.spaced("1 millis"),
    }),
    Effect.map(([incident]) => incident!),
  )
const request = ({ target, incidentId }: Engine.Incident) => ({ target, expectedIncidentId: incidentId })

/** An editor with a controlled decision failure, and a scribe below. */
const desk = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const does = {
    alarm: Effect.succeed(1) as Effect.Effect<number>,
    announce: Effect.void as Effect.Effect<void>,
  }
  /** A report that whoever has it can send while the scribe's Activity runs. */
  let late!: (discard: boolean) => Effect.Effect<unknown, Engine.MalformedEvent>
  let checks = 0
  const reporting = yield* Deferred.make<void>()
  yield* scribe.register({
    timers: { Alarm: () => Effect.suspend(() => does.alarm) },
    activities: {
      Check: () =>
        Effect.sync(() => {
          checks++
        }),
      Report: ({ send }) =>
        Effect.gen(function* () {
          const note = Note.make({ text: "late" })
          late = (discard) => (discard ? send(note, { discard }) : send(note))
          yield* Deferred.await(reporting)
          yield* send(Note.make({ text: "a" }))
          yield* send(Note.make({ text: "b" }))
        }),
    },
  })
  yield* editor.register()
  yield* engine.start(editor.name, "one")
  const { children } = yield* engine.snapshot(editor.name, "one")
  const id = Identity.child(children[0]!)
  const read = Effect.map(engine.snapshot(scribe.name, id), (frame) => ({
    status: frame._tag,
    log: Option.getOrUndefined(frame.at(Scribe))?.log,
    checks,
  }))
  yield* read.pipe(Effect.retry({ while: ({ _tag }) => _tag === "InstanceNotStarted" }))
  return {
    does,
    read,
    ops: yield* Engine.StatechartOps,
    begin: engine.send(scribe.name, id, Begin.make({})),
    tell: (event: typeof Announce.Type | typeof Begin.Type) =>
      Effect.tap(engine.send(editor.name, "one", event), () =>
        event._tag === "Announce"
          ? Effect.forkChild(decision(editor.name, () => does.announce))
          : Effect.void,
      ),
    report: Deferred.succeed(reporting, undefined),
    late: (discard: boolean) => late(discard),
  }
})

for (const operation of ["redriveParked", "interruptParked"] as const)
  it.live(operation + " / a report that was already waiting for its turn waits for the incident", () =>
    Effect.gen(function* () {
      const { does, read, ops, begin, tell, report } = yield* desk
      const deciding = yield* Deferred.make<void>()
      const decided = yield* Deferred.make<void>()
      does.alarm = Deferred.succeed(deciding, undefined).pipe(
        Effect.andThen(Deferred.await(decided)),
        Effect.as(60_000),
      )
      const step = yield* Effect.forkChild(begin)
      yield* Deferred.await(deciding)
      yield* report
      yield* soon
      does.announce = offline
      yield* tell(Announce.make({}))
      const incident = yield* parked(editor.name)

      // The step that was under way still ends. The report is a step of its own.
      yield* Deferred.succeed(decided, undefined)
      expect(yield* Fiber.join(step)).toMatchObject({ outcome: "Handled" })
      yield* soon
      expect(yield* read).toMatchObject({ status: "Running", log: "" })

      does.announce = Effect.void
      const { outcome } = yield* ops[operation](request(incident))
      yield* soon
      if (operation === "redriveParked") {
        expect(outcome).toBe("ReplayCommitted")
        // The other Activity can finish at any time in between.
        expect((yield* read).log!.replace("c", "")).toBe("ab!")
      } else {
        expect(outcome).toBe("Interrupted")
        expect((yield* read).status).toBe("Cancelled")
      }
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )

it.live("a redrive of one duty starts no work while another one still holds the family up", () =>
  Effect.gen(function* () {
    const { does, read, ops, tell } = yield* desk
    const announcing = yield* Deferred.make<void>()
    const failed = yield* Deferred.make<void>()
    does.announce = Deferred.succeed(announcing, undefined).pipe(
      Effect.andThen(Deferred.await(failed)),
      Effect.andThen(offline),
    )
    does.alarm = offline
    // Both have to be under way before the first one fails, or the second one waits.
    yield* tell(Announce.make({}))
    yield* Deferred.await(announcing)
    yield* tell(Begin.make({}))
    yield* parked(editor.name)
    yield* Deferred.succeed(failed, undefined)
    const incident = yield* parked(editor.name, 2)

    does.alarm = Effect.succeed(1)
    does.announce = Effect.void
    const dutyId = incident.duties.find(({ kind }) => kind === "Send")!.id
    expect(yield* ops.redriveParked({ ...request(incident), dutyId })).toMatchObject({
      outcome: "StillParked",
    })
    yield* soon
    expect(yield* read).toMatchObject({ log: "", checks: 0 })

    expect(yield* ops.redriveParked(request(incident))).toMatchObject({ outcome: "ReplayCommitted" })
    yield* soon
    const after = yield* read
    expect(["ct", "tc"]).toContain(after.log)
    expect(after.checks).toBe(1)
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

for (const discard of [false, true])
  it.live(
    `a report that a redriven handler ${discard ? "discards" : "forks"} is not part of the redrive`,
    () =>
      Effect.gen(function* () {
        const { does, late, read, ops, tell } = yield* desk
        does.announce = offline
        yield* tell(Announce.make({}))
        const incident = request(yield* parked(editor.name))
        does.announce = (discard ? Effect.orDie(late(true)) : Effect.forkDetach(late(false))).pipe(
          Effect.andThen(soon),
          Effect.andThen(offline),
        )
        expect(yield* ops.redriveParked(incident)).toMatchObject({ outcome: "StillParked" })
        yield* soon
        expect(yield* read).toMatchObject({ log: "" })

        does.announce = Effect.void
        const again = request(yield* parked(editor.name))
        expect(yield* ops.redriveParked(again)).toMatchObject({ outcome: "ReplayCommitted" })
        yield* soon
        expect(yield* read).toMatchObject({ log: "late" })
      }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )

const Ring = Schema.TaggedStruct("Ring", {})
class Bell extends State.Atomic<Bell>()("Bell") {
  static rules = Rules.of<typeof Bell>()(this, ({ on }) => [on(Begin).emit(Ring)])
}
const bell = Statechart.make(Bell, { accepts: [Begin] })
const counterRules = Rules.of<typeof Counter>()
class Counter extends State.Compound<Counter>()("Counter") {
  static states = States.make(() => [Closed, Open])
  static rules = counterRules(this, ({ spawn, on }) => [
    spawn(bell),
    on(bell.Defect),
    on(Announce).emit(Announced),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = counterRules(this, ({ on }) => [on(bell.emits.Ring, Open)])
}
class Open extends State.Compound<Open>()("Open", {
  checked: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static states = States.make(() => [Serving])
  static rules = counterRules(this, ({ arm, invoke, on }) => [
    arm(Alarm),
    invoke(Check),
    on(Alarm.Done),
    on(Check.Done).update(Open, () => ({ checked: true })),
    on(Check.Error),
  ])
}
class Serving extends State.Atomic<Serving>()("Serving") {}
const counter = Statechart.make(Counter, { accepts: [Announce] })

for (const [name, first, last] of [
  ["runs once if both failures are redriven at once", undefined, "redriveParked"],
  ["waits for the second failure and then runs once", "redriveParked", "redriveParked"],
  ["never runs if the machine is interrupted", "redriveParked", "interruptParked"],
] as const)
  it.live("an Activity of the parked machine that a redriven step starts " + name, () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const announcing = yield* Deferred.make<void>()
      const failed = yield* Deferred.make<void>()
      const checked = yield* Deferred.make<void>()
      let online = false
      let checks = 0
      yield* bell.register({ emits: { Ring: () => Effect.void } })
      yield* counter.register({
        timers: { Alarm: () => Effect.suspend(() => (online ? Effect.succeed(60_000) : offline)) },
        activities: {
          Check: () =>
            Effect.suspend(() => {
              checks++
              return Deferred.await(checked)
            }),
        },
      })
      yield* engine.start(counter.name, "one")
      const { children } = yield* engine.snapshot(counter.name, "one")
      yield* Effect.forkChild(
        decision(counter.name, () =>
          Effect.suspend(() =>
            online
              ? soon
              : Deferred.succeed(announcing, undefined).pipe(
                  Effect.andThen(Deferred.await(failed)),
                  Effect.andThen(offline),
                ),
          ),
        ),
      )
      yield* Deferred.await(announcing)
      yield* engine.send(bell.name, Identity.child(children[0]!), Begin.make({}))
      yield* parked(counter.name)
      yield* Deferred.succeed(failed, undefined)
      const incident = yield* parked(counter.name, 2)

      online = true
      if (first) {
        const dutyId = incident.duties.find(({ kind }) => kind === "ChildEmit")!.id
        expect(yield* ops[first]({ ...request(incident), dutyId })).toMatchObject({
          outcome: "StillParked",
        })
        yield* soon
        expect(checks).toBe(0)
      }
      yield* ops[last](request(incident))
      yield* soon
      expect(checks).toBe(last === "redriveParked" ? 1 : 0)
      yield* Deferred.succeed(checked, undefined)
      yield* soon
      const frame = yield* engine.snapshot(counter.name, "one")
      if (last === "redriveParked") expect(Option.getOrThrow(frame.at(Open)).checked).toBe(true)
      else expect(frame._tag).toBe("Interrupted")
      expect(checks).toBe(last === "redriveParked" ? 1 : 0)
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )

const depotRules = Rules.of<typeof Depot>()
class Depot extends State.Compound<Depot>()("Depot") {
  static states = States.make(() => [Writing, Checking])
  static rules = depotRules(this, ({ on }) => [on(Announce).emit(Announced)])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = depotRules(this, ({ spawn, on }) => [
    spawn(scribe),
    on(scribe.Defect),
    on(Begin, Checking),
  ])
}
class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = depotRules(this, ({ invoke, on }) => [invoke(Check), on(Check.Done), on(Check.Error)])
}
const depot = Statechart.make(Depot, { accepts: [Announce, Begin] })
it.live("an Activity that has yet to start when the machine parks runs once after a redrive", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const deciding = yield* Deferred.make<void>()
    const decided = yield* Deferred.make<void>()
    const announcing = yield* Deferred.make<void>()
    const failed = yield* Deferred.make<void>()
    let online = false
    let checks = 0
    yield* scribe.register({
      timers: {
        Alarm: () =>
          Deferred.succeed(deciding, undefined).pipe(
            Effect.andThen(Deferred.await(decided)),
            Effect.as(60_000),
          ),
      },
      activities: { Check: () => Effect.never, Report: () => Effect.never },
    })
    yield* depot.register({
      activities: {
        Check: () =>
          Effect.andThen(
            Effect.sync(() => checks++),
            Effect.never,
          ),
      },
    })
    yield* Effect.gen(function* () {
      yield* engine.start(depot.name, "one")
      const { children } = yield* engine.snapshot(depot.name, "one")
      yield* Effect.forkChild(
        decision(depot.name, () =>
          Effect.suspend(() =>
            online
              ? Effect.void
              : Deferred.succeed(announcing, undefined).pipe(
                  Effect.andThen(Deferred.await(failed)),
                  Effect.andThen(offline),
                ),
          ),
        ),
      )
      yield* Deferred.await(announcing)
      yield* Effect.forkChild(engine.send(scribe.name, Identity.child(children[0]!), Begin.make({})))
      yield* Deferred.await(deciding)
      // This step ends the scribe before it starts the check, and the scribe is still busy.
      const step = yield* Effect.forkChild(engine.send(depot.name, "one", Begin.make({})))
      yield* soon
      yield* Deferred.succeed(failed, undefined)
      const incident = yield* parked(depot.name)
      online = true
      const redrive = yield* Effect.forkChild(ops.redriveParked(request(incident)))
      yield* soon
      expect(checks).toBe(0)
      yield* Deferred.succeed(decided, undefined)
      expect(yield* Fiber.join(redrive)).toMatchObject({ outcome: "ReplayCommitted" })
      yield* Fiber.join(step)
      yield* soon
      expect(checks).toBe(1)
    }).pipe(Effect.ensuring(Deferred.succeed(decided, undefined)))
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

const Lock = Resource.make("Lock", { key: Schema.String, resource: Schema.String })
const Local = Lock.slot("Local")
const Shared = Lock.slot("Shared")
const Use = Activity.make("Use", {
  input: Schema.Struct({ slot: Lock.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const bankRules = Rules.of<typeof Bank>()
class Bank extends State.Atomic<Bank>()("Bank") {
  static rules = bankRules(this, ({ provide }) => [provide(Lock, { capacity: 1 })])
}
const bank = Statechart.make(Bank)
const userRules = Rules.of<typeof User>()
class User extends State.Atomic<User>()("User") {
  static rules = userRules(this, ({ invoke, on }) => [
    invoke(Use, () => ({ slot: Lock.acquire("gpu") })).using(Local),
    on(Use.Done),
    on(Use.Error),
  ])
}
const user = Statechart.make(User)
const teamRules = Rules.of<typeof Team>()
class Team extends State.Atomic<Team>()("Team") {
  static rules = teamRules(this, ({ spawn, on }) => [
    spawn(user).bind(user.Local, Shared),
    on(user.Defect),
    on(Announce).emit(Announced),
  ])
}
const team = Statechart.make(Team, { accepts: [Announce] })

for (const operation of ["redriveParked", "interruptParked"] as const)
  it.live(operation + " / an Activity that waited for a slot does not start below a parked machine", () => {
    const log: string[] = []
    const releasing = Deferred.makeUnsafe<void>()
    const released = Deferred.makeUnsafe<void>()
    const hooks = Lock.toLayer(
      Lock.of({
        acquire: () => Effect.succeed("gpu"),
        release: () => Effect.void,
        releaseGrant: () =>
          Effect.andThen(Deferred.succeed(releasing, undefined), Deferred.await(released)),
      }),
    )
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const using = yield* Deferred.make<void>()
      const used = yield* Deferred.make<void>()
      let announce = Effect.void as Effect.Effect<void>
      const pool = bank.resource(Lock)
      yield* bank.register(undefined, { access: [pool.authorize({ input: () => true })] })
      yield* user.register({
        activities: {
          Use: () =>
            Effect.suspend(() => {
              log.push("use")
              return Effect.andThen(Deferred.succeed(using, undefined), Deferred.await(used))
            }),
        },
      })
      yield* team.register({ emits: {} }, { slots: { Shared: pool.instance(Statechart.id("bank")) } })
      yield* engine.start(bank.name, "bank")
      yield* engine.start(team.name, "first")
      yield* Deferred.await(using)
      yield* engine.start(team.name, "second")
      yield* soon

      // The slot goes to the second one, which cannot start before `releaseGrant` ends.
      yield* Deferred.succeed(used, undefined)
      yield* Deferred.await(releasing)
      const { children } = yield* engine.snapshot(team.name, "second")
      yield* engine.snapshot(user.name, Identity.child(children[0]!)).pipe(
        Effect.repeat({
          until: ({ seq }) => seq === 2,
          schedule: Schedule.spaced("1 millis"),
        }),
      )
      yield* soon
      announce = offline
      yield* Effect.forkChild(decision(team.name, () => announce, "second"))
      const incident = yield* parked(team.name)
      yield* Deferred.succeed(released, undefined)
      yield* soon
      expect(log).toEqual(["use"])

      announce = Effect.void
      yield* ops[operation](request(incident))
      yield* soon
      expect(log).toEqual(operation === "redriveParked" ? ["use", "use"] : ["use"])
      const { providers } = yield* engine.resourceLedger(bank.name, "bank")
      expect(providers[0]!.ledger.entries).toEqual([])
    }).pipe(Effect.provide(Layer.provideMerge(hooks, Engine.layerMemory)), Effect.timeout("3 seconds"))
  })

const guestRules = Rules.of<typeof Guest>()
class Guest extends State.Compound<Guest>()("Guest") {
  static states = States.make(() => [Calm, Pressed])
  static rules = guestRules(this, ({ invoke, on }) => [
    invoke(Use, () => ({ slot: Lock.acquire("gpu") })).using(Shared),
    on([Use.Done, Use.Error]),
    on(Announce).emit(Announced),
  ])
}
class Calm extends State.Atomic<Calm>()("Calm") {
  static rules = guestRules(this, ({ on }) => [on(Begin, Pressed)])
}
class Pressed extends State.Atomic<Pressed>()("Pressed") {
  static rules = guestRules(this, ({ arm, on }) => [arm(Alarm), on(Alarm.Done)])
}
const guest = Statechart.make(Guest, { accepts: [Announce, Begin] })

it.live("a releaseGrant that fails while an interrupt waits for its turn is still owed", () => {
  const [using, used, releasing, refused, parking, entered, leave] = Array.from({ length: 7 }, () =>
    Deferred.makeUnsafe<void>(),
  ) as [Gate, Gate, Gate, Gate, Gate, Gate, Gate]
  const reach = (from: Gate, to: Gate) =>
    Effect.andThen(Deferred.succeed(from, undefined), Deferred.await(to))
  const log: string[] = []
  let announce = Effect.andThen(Deferred.await(parking), offline) as Effect.Effect<void>
  const hooks = Lock.toLayer(
    Lock.of({
      acquire: () => Effect.succeed("gpu"),
      release: () => Effect.void,
      releaseGrant: () =>
        Effect.suspend(() =>
          log.push("release") === 2 ? Effect.andThen(reach(releasing, refused), offline) : Effect.void,
        ),
    }),
  )
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const pool = bank.resource(Lock)
    yield* bank.register(undefined, { access: [pool.authorize({ input: () => true })] })
    yield* guest.register(
      {
        activities: {
          Use: () => Effect.suspend(() => (log.push("use") === 1 ? reach(using, used) : Effect.never)),
        },
        emits: {},
        timers: { Alarm: () => Effect.as(reach(entered, leave), 3_600_000) },
      },
      { slots: { Shared: pool.instance(Statechart.id("bank")) } },
    )
    yield* engine.start(bank.name, "bank")
    yield* engine.start(guest.name, "first")
    yield* Deferred.await(using)
    yield* engine.start(guest.name, "second")
    yield* Effect.forkChild(decision(guest.name, () => announce, "first"))
    yield* Deferred.succeed(used, undefined)
    yield* Deferred.await(releasing)
    // A step now keeps the mailbox that the interrupt needs.
    yield* engine.send(guest.name, "first", Begin.make({}), { discard: true })
    yield* Deferred.await(entered)
    yield* Deferred.succeed(parking, undefined)
    const incident = yield* parked(guest.name)
    announce = Effect.void
    const interrupt = yield* Effect.forkChild(ops.interruptParked(request(incident)))
    yield* soon
    yield* Deferred.succeed(refused, undefined)
    expect((yield* parked(guest.name)).duties.map((d) => d.kind)).toEqual(["Event"])
    yield* Deferred.succeed(leave, undefined)
    expect(yield* Fiber.join(interrupt)).toMatchObject({ outcome: "Interrupted" })
    yield* soon
    // The slot is free again, so the second one can start.
    yield* Effect.sleep(250)
    expect(log).toEqual(["use", "release", "release", "use"])
    expect(yield* ops.listParked(guest.name)).toEqual([])
  }).pipe(Effect.provide(Layer.provideMerge(hooks, Engine.layerMemory)), Effect.timeout("3 seconds"))
})

const Stop = Schema.TaggedStruct("Stop", {})
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk") {
  static states = States.make(() => [Working, Gone])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Report),
    on(Report.Done),
    on(Report.Error),
    on(Note),
    on(Stop, Gone),
  ])
}
class Gone extends State.Done<Gone>()("Gone") {}
const clerk = Statechart.make(Clerk, { accepts: [Stop] })
it.live("what a handler left running can report something after its machine has ended", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const started = yield* Deferred.make<void>()
    const ended = yield* Deferred.make<void>()
    const reported = yield* Deferred.make<boolean>()
    yield* clerk.register({
      activities: {
        Report: ({ send }) =>
          Deferred.await(ended).pipe(
            Effect.andThen(Effect.exit(send(Note.make({ text: "late" })))),
            Effect.flatMap((exit) => Deferred.succeed(reported, !Exit.hasDies(exit))),
            Effect.forkDetach,
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Effect.never),
          ),
      },
    })
    yield* engine.start(clerk.name, "one")
    yield* Deferred.await(started)
    yield* engine.send(clerk.name, "one", Stop.make({}))
    yield* soon
    yield* Deferred.succeed(ended, undefined)
    expect(yield* Deferred.await(reported)).toBe(true)
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

let broken = true
/** What a rule or policy gives once its author has repaired it. */
function repaired<A>(value: A) {
  if (broken) throw new Error("author bug")
  return value
}
/** What a rule gives if its author never repairs it. */
function failing<A>(value: A): A {
  if (value) throw new Error("author bug")
  return value
}
const Again = Retry.make("Again")
const runnerRules = Rules.of<typeof Runner>()
class Runner extends State.Compound<Runner>()("Runner") {
  static states = States.make(() => [Running, Home, Lost])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = runnerRules(this, ({ on }) => [
    on(Begin, Home),
    on(Announce, Lost, () => "lost"),
    on(Stop).update(Runner, () => failing({})),
  ])
}
class Home extends State.Done<Home>()("Home") {}
class Lost extends State.Error<Lost>()("Lost", Schema.String) {}
const runner = Statechart.make(Runner, { accepts: [Announce, Begin, Stop] })
const result = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const clubRules = Rules.of<typeof Club>()
class Club extends State.Atomic<Club>()("Club", { result }) {
  static rules = clubRules(this, ({ spawn, on }) => [
    spawn(runner).retry(Again),
    on(runner.Done).update(Club, () => repaired({ result: "won" })),
    on(runner.Error),
    on(Announce).emit(Announced),
  ])
}
const club = Statechart.make(Club, { accepts: [Announce] })

/** A club whose runner has got this event, and what then parked the club. */
const race = (event: typeof Announce.Type | typeof Begin.Type | typeof Stop.Type, failed: number) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    broken = true
    yield* runner.register()
    yield* club.register({
      retries: { Again: () => repaired({ times: 1 }) },
      emits: { Announced: () => Effect.void },
    })
    yield* engine.start(club.name, "one")
    const { children } = yield* engine.snapshot(club.name, "one")
    yield* engine.send(runner.name, Identity.child(children[0]!), event, { discard: true })
    return request(yield* parked(club.name, failed))
  })

// A redrive takes these steps itself. If one of them waited for the incident too, the redrive would never answer.
for (const [step, event, after] of [
  ["for a child that has ended", Begin.make({}), { states: [{ result: "won" }] }],
  ["that starts a failed child again", Announce.make({}), { children: [{ attempt: 2 }] }],
] as const)
  it.live("a redrive takes a step " + step, () =>
    Effect.gen(function* () {
      const incident = yield* race(event, 1)
      broken = false
      const { redriveParked } = yield* Engine.StatechartOps
      expect(yield* redriveParked(incident)).toMatchObject({ outcome: "ReplayCommitted" })
      yield* soon
      expect(yield* (yield* Engine.StatechartEngine).snapshot(club.name, "one")).toMatchObject(after)
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )
it.live("a redrive answers if the machine fails for the same reason again", () =>
  Effect.gen(function* () {
    // The child ends with a defect, and the club has no rule for that.
    const incident = yield* race(Stop.make({}), 2)
    const { redriveParked } = yield* Engine.StatechartOps
    expect(yield* redriveParked(incident)).toMatchObject({ outcome: "StillParked" })
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

for (const operation of ["redriveParked", "interruptParked"] as const)
  it.live(operation + " / a retry policy that answers while the machine is parked still counts", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const asked = yield* Deferred.make<void>()
      const answer = yield* Deferred.make<void>()
      let announce = offline as Effect.Effect<void>
      yield* runner.register()
      yield* club.register({
        retries: {
          Again: () =>
            Effect.as(Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)), {
              times: 1,
            }),
        },
        emits: {},
      })
      yield* engine.start(club.name, "one")
      const { children } = yield* engine.snapshot(club.name, "one")
      yield* engine.send(runner.name, Identity.child(children[0]!), Announce.make({}))
      yield* Deferred.await(asked)
      yield* Effect.forkChild(decision(club.name, () => announce, "one"))
      const incident = request(yield* parked(club.name))
      yield* Deferred.succeed(answer, undefined)
      yield* soon
      announce = Effect.void
      yield* ops[operation](incident)
      yield* soon
      expect(yield* engine.snapshot(club.name, "one")).toMatchObject(
        operation === "redriveParked"
          ? { children: [{ attempt: 2, status: "Running" }] }
          : { _tag: "Interrupted" },
      )
      expect(yield* ops.listParked(club.name)).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )

const coachRules = Rules.of<typeof Coach>()
class Coach extends State.Compound<Coach>()("Coach") {
  static states = States.make(() => [Coaching])
}
class Coaching extends State.Atomic<Coaching>()("Coaching") {
  static rules = coachRules(this, ({ provide, spawn, on, exit }) => [
    provide(Lock, { capacity: () => places() }),
    spawn(runner).retry(Again),
    on(runner.Done).update(Coach, () => failing({})),
    on(runner.Error),
    exit().update(Coach, () => repaired({})),
  ])
}
const coach = Statechart.make(Coach)
let places = () => 1
const locks = Lock.toLayer(
  Lock.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
const leagueRules = Rules.of<typeof League>()
class League extends State.Atomic<League>()("League", { result }) {
  static rules = leagueRules(this, ({ spawn, on }) => [
    spawn(coach),
    on(coach.Defect).update(League, () => ({ result: "no coach" })),
  ])
}
const league = Statechart.make(League)
for (const [event, after] of [
  [Begin.make({}), "a step of its own fails again"],
  [Announce.make({}), "the retry of its child fails"],
] as const)
  it.live("a redrive takes a step that ends the machine between the root and a child when " + after, () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const childOf = (name: string, id: string) =>
        Effect.map(engine.snapshot(name, id), ({ children }) => Identity.child(children[0]!))
      broken = true
      places = () => 1
      yield* runner.register()
      yield* coach
        .register({ retries: { Again: () => repaired({ times: 1 }) } })
        .pipe(Effect.provide(locks))
      yield* league.register()
      yield* engine.start(league.name, "one")
      yield* soon
      const id = yield* childOf(coach.name, yield* childOf(league.name, "one"))
      yield* engine.send(runner.name, id, event)
      const incident = yield* parked(league.name)
      broken = false
      if (event._tag === "Announce") places = () => failing(1)
      expect(yield* ops.redriveParked(request(incident))).toMatchObject({ outcome: "ReplayCommitted" })
      yield* soon
      expect(yield* engine.snapshot(league.name, "one")).toMatchObject({
        states: [{ result: "no coach" }],
      })
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )

const Job = Activity.make("Job", { success: Schema.Void })
const plantRules = Rules.of<typeof Plant>()
class Plant extends State.Compound<Plant>()("Plant") {
  static states = States.make(() => [Quiet, Loud])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = plantRules(this, ({ invoke, on }) => [invoke(Job), on([Job.Done, Begin], Loud)])
}
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = plantRules(this, ({ arm, on }) => [arm(Alarm), on(Alarm.Done)])
}
const plant = Statechart.make(Plant, { accepts: [Begin] })
const firmRules = Rules.of<typeof Firm>()
class Firm extends State.Atomic<Firm>()("Firm") {
  static rules = firmRules(this, ({ spawn, on }) => [
    spawn(plant),
    on(plant.Defect),
    on(Announce).emit(Announced),
  ])
}
const firm = Statechart.make(Firm, { accepts: [Announce] })

// The step fails after the root has parked, so the child's failure waits for an operator.
for (const step of ["the result of an Activity", "an accepted event"] as const)
  it.live(
    `closing the engine does not wait for a child's failed step below a parked root, for ${step}`,
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        const context = yield* Layer.buildWithScope(Engine.layerMemory, scope)
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const entered = yield* Deferred.make<void>()
          const failing = yield* Deferred.make<void>()
          yield* plant.register({
            activities: { Job: () => (step === "an accepted event" ? Effect.never : Effect.void) },
            timers: {
              Alarm: () =>
                Effect.andThen(
                  Deferred.succeed(entered, undefined),
                  Effect.andThen(Deferred.await(failing), offline),
                ),
            },
          })
          yield* firm.register()
          yield* engine.start(firm.name, "one")
          const { children } = yield* engine.snapshot(firm.name, "one")
          const id = Identity.child(children[0]!)
          yield* engine
            .snapshot(plant.name, id)
            .pipe(Effect.retry({ while: ({ _tag }) => _tag === "InstanceNotStarted" }))
          if (step === "an accepted event")
            yield* engine.send(plant.name, id, Begin.make({}), { discard: true })
          yield* Deferred.await(entered)
          yield* Effect.forkChild(decision(firm.name, () => offline, "one"))
          yield* parked(firm.name)
          yield* Deferred.succeed(failing, undefined)
          yield* soon
        }).pipe(Effect.provide(context))
        yield* Fiber.await(yield* Effect.forkDetach(Scope.close(scope, Exit.void)))
      }).pipe(Effect.timeout("3 seconds")),
  )

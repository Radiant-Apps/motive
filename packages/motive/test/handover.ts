import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope } from "effect"
import {
  Activity,
  Migration,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const text = { key: Schema.String, resource: Schema.String }
const Ranks = Resource.ServiceClass.make(["urgent", "normal"])
const Lock = Resource.make("Lock", text)
const Seats = Resource.make("Seats", text)
const Ranked = Resource.make("Ranked", text).classify(Ranks)
const SharedLock = Lock.slot("SharedLock")
const SharedSeats = Seats.slot("SharedSeats")
const SharedRanked = Ranked.slot("SharedRanked")
class Bank extends State.Atomic<Bank>()("Bank") {
  static rules = Rules.of<typeof Bank>()(this, ({ provide }) => [
    provide(Lock, { exclusive: true }),
    provide(Seats, { capacity: 2 }),
    provide(Ranked, { capacity: 2, discipline: Resource.Discipline.strictPriority }),
  ])
}
const bank = Statechart.make(Bank)
const lock = bank.resource(Lock)
const seats = bank.resource(Seats)
const ranked = bank.resource(Ranked)

const Leave = Schema.TaggedStruct("Leave", {})
const Again = Schema.TaggedStruct("Again", {})
const Tell = Schema.TaggedStruct("Tell", {})
const Told = Schema.TaggedStruct("Told", {})
const Broken = Schema.TaggedStruct("Broken", {})
const Limit = Timer.relative("Limit")
const UseLock = Activity.make("UseLock", {
  input: Schema.Struct({ slot: Lock.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const TryLock = Activity.make("TryLock", {
  input: Schema.Struct({ slot: Lock.Input }),
  success: Schema.Void,
})
const UseSeat = Activity.make("UseSeat", {
  input: Schema.Struct({ slot: Seats.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const UseRanked = Activity.make("UseRanked", {
  input: Schema.Struct({ slot: Ranked.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})

class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Idle])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = Rules.of<typeof Job>()(this, ({ arm, invoke, on }) => [
    invoke(UseLock, () => ({ slot: Lock.acquire("gpu") })).using(SharedLock),
    on(UseLock.Done, Idle),
    on(UseLock.Error, Idle),
    arm(Limit),
    on(Limit.Done, Idle),
    on(Leave, Idle),
    on(Again, Working).reenter(),
    on(Tell).emit(Told),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = Rules.of<typeof Job>()(this, ({ on }) => [on(Tell).emit(Told)])
}
export const job = Statechart.make(Job, { accepts: [Leave, Again, Tell] })
/** Moves the first machine to a state that does no work. */
export const retire = {
  instanceId: "first",
  declaration: Migration.make({
    from: job,
    to: job,
    migrationId: "retire",
    rejection: Schema.Never,
    migrate: (s) =>
      job.restore({
        _tag: "Running",
        configuration: [new Job(), new Idle()],
        dispositions: [
          Migration.cancel(Option.getOrThrow(s.activity(UseLock))),
          Migration.cancel(Option.getOrThrow(s.timer(Limit))),
        ],
      }),
  }),
}

/** Uses no Resource. Its first notification never returns by itself. */
class Herald extends State.Atomic<Herald>()("Herald") {
  static rules = Rules.of<typeof Herald>()(this, ({ on }) => [on(Tell).emit(Told), on(Again).emit(Broken)])
}
export const herald = Statechart.make(Herald, { accepts: [Tell, Again] })

const UseBoth = Activity.make("UseBoth", {
  input: Schema.Struct({ slot: Lock.Input.pipe(Resource.wait), seat: Seats.Input }),
  success: Schema.Void,
  error: Schema.Literal("Later"),
})
const Soon = Retry.make("Soon")
/** Waits for the key, and then asks for seats that the pool may not have. */
class Picky extends State.Compound<Picky>()("Picky") {
  static states = States.make(() => [Choosing, Declined])
}
class Choosing extends State.Atomic<Choosing>()("Choosing", { seats: Schema.Int }) {
  static rules = Rules.of<typeof Picky>()(this, ({ invoke, on }) => [
    invoke(UseBoth, ({ state }) => ({
      slot: Lock.acquire("gpu"),
      seat: Seats.acquire("seat", { permits: state.seats }),
    }))
      .using(SharedLock)
      .using(SharedSeats)
      .retry(Soon),
    on(UseBoth.Done),
    on(UseBoth.Error, Declined),
  ])
}
export class Declined extends State.Atomic<Declined>()("Declined") {}
export const picky = Statechart.make(Picky, {
  input: Schema.Int,
  init: ({ input }) => [new Picky(), new Choosing({ seats: input })],
})

const Tries = TryLock.each("Tries")
class Eager extends State.Atomic<Eager>()("Eager") {
  static rules = Rules.of<typeof Eager>()(this, ({ invoke, on }) => [
    invoke(Tries, () => ({ a: { slot: Lock.acquire("gpu") } })).using(SharedLock),
    on(Tries.MemberError),
    on(Again).restart(Tries, () => "a"),
  ])
}
const eager = Statechart.make(Eager, { accepts: [Again] })

const Team = UseLock.each("Team")
class Crew extends State.Atomic<Crew>()("Crew") {
  static rules = Rules.of<typeof Crew>()(this, ({ invoke, on }) => [
    invoke(Team, () => ({ a: { slot: Lock.acquire("gpu") } })).using(SharedLock),
    on(Team.MemberError),
    on(Leave).cancel(Team, () => "a"),
    on(Again).restart(Team, () => "a"),
  ])
}
const crew = Statechart.make(Crew, { accepts: [Leave, Again] })

class Helper extends State.Atomic<Helper>()("Helper") {
  static rules = Rules.of<typeof Helper>()(this, ({ invoke, on }) => [
    invoke(UseLock, () => ({ slot: Lock.acquire("gpu") })),
    on(UseLock.Done),
    on(UseLock.Error),
  ])
}
const helper = Statechart.make(Helper)
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [Delegating, Taking])
  static rules = Rules.of<typeof Parent>()(this, ({ provide }) => [provide(Lock, { exclusive: true })])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = Rules.of<typeof Parent>()(this, ({ on, spawn }) => [spawn(helper), on(Leave, Taking)])
}
class Taking extends State.Atomic<Taking>()("Taking") {
  static rules = Rules.of<typeof Parent>()(this, ({ invoke, on }) => [
    invoke(UseLock, () => ({ slot: Lock.acquire("gpu") })),
    on(UseLock.Done),
    on(UseLock.Error),
  ])
}
const parent = Statechart.make(Parent, { accepts: [Leave] })

class Guest extends State.Compound<Guest>()("Guest") {
  static states = States.make(() => [Seated, Gone])
}
class Seated extends State.Atomic<Seated>()("Seated", { permits: Schema.Int }) {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(UseSeat, ({ state }) => ({
      slot: Seats.acquire("seat", { permits: state.permits }),
    })).using(SharedSeats),
    on(UseSeat.Done, Gone),
    on(UseSeat.Error, Gone),
    on(Leave, Gone),
    on(Again, Seated, ({ state }) => ({ permits: state.permits })).reenter(),
  ])
}
class Gone extends State.Atomic<Gone>()("Gone") {}
const guest = Statechart.make(Guest, {
  accepts: [Leave, Again],
  input: Schema.Int,
  init: ({ input }) => [new Guest(), new Seated({ permits: input })],
})

class Patient extends State.Compound<Patient>()("Patient") {
  static states = States.make(() => [Treated, Discharged])
}
class Treated extends State.Atomic<Treated>()("Treated", {
  rank: Ranks.schema,
  permits: Schema.Int,
}) {
  static rules = Rules.of<typeof Patient>()(this, ({ invoke, on }) => [
    invoke(UseRanked, ({ state }) => ({
      slot: Ranked.acquire("bed", { serviceClass: state.rank, permits: state.permits }),
    })).using(SharedRanked),
    on(UseRanked.Done, Discharged),
    on(UseRanked.Error, Discharged),
    on(Leave, Discharged),
  ])
}
class Discharged extends State.Atomic<Discharged>()("Discharged") {}
const patient = Statechart.make(Patient, {
  accepts: [Leave],
  input: Schema.Struct({ rank: Ranks.schema, permits: Schema.Int }),
  init: ({ input }) => [new Patient(), new Treated(input)],
})

/** Records each use of a resource, numbered in the order it was acquired.
 * A cancelled handler cleans up until the test lets it finish. */
export class Record {
  readonly log: string[] = []
  /** A failed handler parks its machine. Notifications retry independently. */
  failures = 0
  /** End this many attempts with an error that is tried again. */
  delays = 0
  private readonly names = new Map<string, number>()
  private readonly cleanups = new Map<string, Deferred.Deferred<void>>()
  private readonly finishes = new Map<string, Deferred.Deferred<void>>()
  private closed = false
  private get(table: Map<string, Deferred.Deferred<void>>, who: string) {
    let gate = table.get(who)
    if (!gate) table.set(who, (gate = Deferred.makeUnsafe<void>()))
    if (this.closed) Deferred.doneUnsafe(gate, Effect.void)
    return gate
  }
  /** Let every handler clean up, so a failed test can stop its engine. */
  readonly close = Effect.sync(() => {
    this.closed = true
    for (const who of this.cleanups.keys()) this.get(this.cleanups, who)
  })
  /** Let one handler return by itself. */
  finish(who: string) {
    return Deferred.succeed(this.get(this.finishes, who), undefined)
  }
  /** Let one cancelled handler complete its cleanup. */
  clean(who: string) {
    return Deferred.succeed(this.get(this.cleanups, who), undefined)
  }
  until(...lines: readonly string[]) {
    return this.when(lines.join(", "), () => lines.every((line) => this.log.includes(line)))
  }
  when(expected: string, ready: () => boolean) {
    return Effect.gen(function* () {
      while (!ready()) yield* Effect.sleep(5)
    }).pipe(
      Effect.timeoutOrElse({
        duration: "5 seconds",
        orElse: () => Effect.die(new Error("Expected " + expected + " in " + this.log.join(", "))),
      }),
    )
  }
  count(line: string) {
    return this.log.filter((entry) => entry.startsWith(line)).length
  }
  /** Long enough for every engine to start work it should have held back. */
  settle = Effect.sleep(250)
  private acquire = ({ grant }: { readonly grant: Resource.Grant }) =>
    Effect.sync(() => {
      const n = this.names.get(grant.id) ?? this.names.size + 1
      this.names.set(grant.id, n)
      this.log.push("acquire " + n)
      return String(n)
    })
  /** Fail this many calls of releaseGrant. */
  refusals = 0
  /** Whether the runner stops. Then no releaseGrant completes on it any more,
   * except one that comes before its handler has cleaned up, which is a fault. */
  stopping = false
  private releaseGrant = ({ grant }: { readonly grant: Resource.Grant }) =>
    Effect.suspend(() => {
      const n = this.names.get(grant.id)
      if (this.stopping && this.log.includes("leave " + n)) return Effect.never
      if (this.refusals-- > 0) throw new Error("Out of order")
      this.log.push("free " + n)
      return Effect.void
    })
  readonly hooks = {
    acquire: this.acquire,
    release: () => Effect.void,
    releaseGrant: this.releaseGrant,
  }
  readonly fail = Effect.suspend(() =>
    this.failures-- > 0 ? Effect.die(new Error("Out of order")) : Effect.void,
  )
  /** Notifications that arrived. */
  told = 0
  readonly tell = Effect.andThen(
    this.fail,
    Effect.sync(() => {
      this.told++
    }),
  )
  readonly hang = Effect.andThen(
    Effect.sync(() => {
      this.log.push("hang")
    }),
    Effect.never,
  )
  readonly handler = ({ input }: { readonly input: { readonly slot: string } }) =>
    Effect.sync(() => {
      this.log.push("enter " + input.slot)
    }).pipe(
      Effect.andThen(this.fail),
      Effect.andThen(Deferred.await(this.get(this.finishes, input.slot))),
      Effect.onInterrupt(() => Deferred.await(this.get(this.cleanups, input.slot))),
      Effect.ensuring(
        Effect.sync(() => {
          this.log.push("leave " + input.slot)
        }),
      ),
    )
}

export type Hooks = Record["hooks"]
export function install(record: Record, hooks: Hooks = record.hooks, limit = 60_000) {
  const resources = Layer.mergeAll(
    Lock.toLayer(Lock.of(hooks)),
    Seats.toLayer(Seats.of(hooks)),
    Ranked.toLayer(Ranked.of(hooks)),
  )
  const slots = {
    SharedLock: lock.instance(Statechart.id("bank")),
    SharedSeats: seats.instance(Statechart.id("bank")),
    SharedRanked: ranked.instance(Statechart.id("bank")),
  }
  const { handler } = record
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const open = { input: () => true }
      yield* bank
        .register(undefined, {
          access: [lock.authorize(open), seats.authorize(open), ranked.authorize(open)],
        })
        .pipe(Effect.provide(resources))
      yield* job.register(
        {
          activities: { UseLock: handler },
          emits: { Told: () => record.tell },
          timers: { Limit: ({ meta }) => (meta.instanceId === "timed" ? limit : 60_000) },
        },
        { slots: { SharedLock: slots.SharedLock } },
      )
      yield* herald.register({ emits: { Told: () => record.hang, Broken: () => record.tell } })
      yield* eager.register(
        { activities: { TryLock: handler } },
        { slots: { SharedLock: slots.SharedLock } },
      )
      yield* crew.register(
        { activities: { UseLock: handler } },
        { slots: { SharedLock: slots.SharedLock } },
      )
      yield* picky.register(
        {
          activities: {
            UseBoth: (args) =>
              Effect.suspend(() => (record.delays-- > 0 ? Effect.fail("Later" as const) : handler(args))),
          },
          retries: { Soon: () => ({ times: 1, while: (error) => error === "Later" }) },
        },
        { slots: { SharedLock: slots.SharedLock, SharedSeats: slots.SharedSeats } },
      )
      yield* helper.register({ activities: { UseLock: handler } })
      yield* parent.register({ activities: { UseLock: handler } }).pipe(Effect.provide(resources))
      yield* guest.register(
        { activities: { UseSeat: handler } },
        { slots: { SharedSeats: slots.SharedSeats } },
      )
      yield* patient.register(
        { activities: { UseRanked: handler } },
        { slots: { SharedRanked: slots.SharedRanked } },
      )
    }),
  )
}
type Services = Engine.StatechartEngine | Engine.StatechartOps
export type Charts = ReturnType<typeof install>
export const open = Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(bank.name, "bank"))
const parked = (ops: Engine.Ops, chart: string = job.name) =>
  Effect.gen(function* () {
    while (true) {
      const [incident] = yield* ops.listParked(chart)
      if (incident) return { target: incident.target, expectedIncidentId: incident.incidentId }
      yield* Effect.sleep(5)
    }
  })
/** A failed delivery retries while another destination hangs. */
export const hung = (record: Record) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* engine.start(herald.name, "herald")
    yield* engine.send(herald.name, "herald", { _tag: "Tell" })
    yield* record.until("hang")
    record.failures = 1
    yield* engine.send(herald.name, "herald", { _tag: "Again" })
    yield* record.when("one retry", () => record.told === 1)
    expect(yield* ops.listParked(herald.name)).toEqual([])
    yield* record.settle
  })
/** Run a test against its own engine, and check that the engine closes. */
export function closes<A, E, E2, S, R>(host: Layer.Layer<S, E, R>, body: Effect.Effect<A, E2, S>) {
  return Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(host, scope)
    const result = yield* Effect.exit(Effect.provide(body, context))
    const closing = yield* Effect.forkDetach(Scope.close(scope, Exit.void))
    const closed = yield* Fiber.await(closing).pipe(Effect.timeoutOption("5 seconds"))
    yield* result
    expect(Option.isSome(closed)).toBe(true)
  })
}

export function handover<E, R = never, Refused = never>(
  host: (test: string, charts: Charts) => Layer.Layer<Services | R, E>,
  options: {
    /** Whether an operator can stop a handler that their redrive is still
     * running. The memory engine keeps the failed result instead of calling the
     * handler again, and the browser engine finishes the redrive first. */
    readonly retries?: boolean
    /** Applies `retire`. The memory engine has no migrations. */
    readonly migrate?: Effect.Effect<{ readonly _tag: string }, Refused, R>
  } = {},
) {
  function scenario(
    title: string,
    body: (
      record: Record,
      engine: Engine.Driver,
      ops: Engine.Ops,
    ) => Effect.Effect<void, Engine.Fault | Refused, R>,
    { limit, hooks }: { readonly limit?: number; readonly hooks?: (record: Record) => Hooks } = {},
  ) {
    it.live(
      title,
      () =>
        Effect.suspend(() => {
          const record = new Record()
          return Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const ops = yield* Engine.StatechartOps
            yield* open
            yield* body(record, engine, ops)
          }).pipe(
            Effect.ensuring(record.close),
            Effect.provide(host(title, install(record, hooks?.(record), limit))),
          )
        }),
      20_000,
    )
  }
  const title = "the engine closes while a notification that hangs is due again"
  it.live(
    title,
    () =>
      Effect.suspend(() => {
        const record = new Record()
        return closes(host(title, install(record)), hung(record))
      }),
    20_000,
  )
  const send = (engine: Engine.Driver, chart: { readonly name: string }, id: string, tag = "Leave") =>
    engine.send(chart.name, id, { _tag: tag })
  /** The first holder is still cleaning up, so nobody else may have started. */
  const held = (record: Record, before: readonly string[] = ["acquire 1", "enter 1"]) =>
    Effect.gen(function* () {
      yield* record.settle
      expect(record.log).toEqual(before)
      yield* record.clean("1")
      yield* record.until("enter 2")
      expect(record.log).toEqual([...before, "leave 1", "free 1", "acquire 2", "enter 2"])
      yield* record.clean("2")
    })
  const slowly = (record: Record): Hooks => ({
    ...record.hooks,
    releaseGrant: (args) => Effect.andThen(Effect.sleep(200), record.hooks.releaseGrant(args)),
  })
  const idle = (engine: Engine.Driver, id: string) =>
    Effect.map(engine.snapshot(job.name, id), (s) => Option.isSome(s.at(Idle)))
  /** The machine may still be resolving its incident, or already have resumed. */
  const stop = (engine: Engine.Driver, ops: Engine.Ops, incident: Engine.ParkRequest) =>
    ops.interruptParked({ ...incident, requestId: "stop" }).pipe(
      Effect.catch(() => engine.interrupt(incident.target.chartName, incident.target.instanceId)),
      Effect.retry({ times: 100, schedule: Schedule.spaced(10) }),
    )

  scenario("a transition hands an exclusive key to the machine that waits for it", (record, engine) =>
    Effect.gen(function* () {
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      yield* send(engine, job, "first")
      // The cancelled machine moves on without waiting for its handler.
      expect(yield* idle(engine, "first")).toBe(true)
      yield* held(record)
    }),
  )
  scenario("a machine that asks after the cancellation waits too", (record, engine) =>
    Effect.gen(function* () {
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* send(engine, job, "first")
      yield* engine.start(job.name, "second")
      yield* held(record)
    }),
  )
  for (const chart of [job, crew, eager])
    scenario("a restarted " + chart.name + " waits for the handler it replaces", (record, engine) =>
      Effect.gen(function* () {
        yield* engine.start(chart.name, "first")
        yield* record.until("enter 1")
        yield* send(engine, chart, "first", "Again")
        yield* held(record)
      }),
    )
  scenario("cancelling a family member hands over its key", (record, engine) =>
    Effect.gen(function* () {
      yield* engine.start(crew.name, "crew")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      yield* send(engine, crew, "crew")
      yield* held(record)
    }),
  )
  scenario(
    "a timeout hands over the key",
    (record, engine) =>
      Effect.gen(function* () {
        yield* engine.start(job.name, "timed")
        yield* record.until("enter 1")
        yield* engine.start(job.name, "second")
        while (!(yield* idle(engine, "timed"))) yield* Effect.sleep(5)
        yield* held(record)
      }),
    { limit: 400 },
  )
  scenario("interrupting a machine hands over the key", (record, engine) =>
    Effect.gen(function* () {
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      expect((yield* engine.interrupt(job.name, "first"))._tag).toBe("Interrupted")
      yield* held(record)
    }),
  )
  if (options.retries)
    scenario("stopping a retry that an operator started hands over the key", (record, engine, ops) =>
      Effect.gen(function* () {
        record.failures = 1
        yield* engine.start(job.name, "first")
        const incident = yield* parked(ops)
        const before = ["acquire 1", "enter 1", "leave 1", "acquire 1", "enter 1"]
        yield* ops.redriveParked({ ...incident, requestId: "retry" })
        while (record.log.length < before.length) yield* Effect.sleep(5)
        yield* engine.start(job.name, "second")
        yield* stop(engine, ops, incident)
        yield* held(record, before)
      }),
    )
  scenario("an outbound retry leaves the original holder running", (record, engine, ops) =>
    Effect.gen(function* () {
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      record.failures = 1
      yield* send(engine, job, "first", "Tell")
      yield* record.when("delivery after failure", () => record.told === 1)
      expect(yield* ops.listParked(job.name)).toEqual([])
      expect(record.log).toEqual(["acquire 1", "enter 1"])
      yield* engine.interrupt(job.name, "first")
      yield* held(record)
    }),
  )
  scenario("a notification retry does not keep a key that is being released", (record, engine, ops) =>
    Effect.gen(function* () {
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      yield* send(engine, job, "first")
      yield* record.settle
      record.failures = 1
      yield* send(engine, job, "first", "Tell")
      yield* held(record)
      yield* record.when("notification", () => record.told === 1)
      expect(yield* ops.listParked(job.name)).toEqual([])
      expect(record.told).toBe(1)
      expect(record.count("free 1")).toBe(1)
    }),
  )
  scenario("a failed releaseGrant and a failed notification both retry", (record, engine, ops) =>
    Effect.gen(function* () {
      record.refusals = 1
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      yield* engine.start(job.name, "second")
      yield* send(engine, job, "first")
      yield* record.settle
      record.failures = 1
      yield* send(engine, job, "first", "Tell")
      yield* record.when("a failed notification", () => record.failures < 1)
      yield* record.clean("1")
      yield* record.when("a refused releaseGrant", () => record.refusals < 1)
      expect(yield* ops.listParked(job.name)).toEqual([])
      yield* record.when("notification", () => record.told === 1)
      yield* record.until("enter 2")
      expect(record.log.slice(3)).toEqual(["free 1", "acquire 2", "enter 2"])
      expect(record.told).toBe(1)
      yield* record.clean("2")
    }),
  )
  const { migrate } = options
  if (migrate)
    scenario(
      "a migration that cancels the work hands over the key",
      (record, engine) =>
        Effect.gen(function* () {
          yield* engine.start(job.name, "first")
          yield* record.until("enter 1")
          yield* engine.start(job.name, "second")
          const moving = yield* Effect.forkChild(migrate)
          yield* held(record)
          expect((yield* Fiber.join(moving))._tag).toBe("Migrated")
          expect(yield* idle(engine, "first")).toBe(true)
        }),
      { hooks: slowly },
    )
  scenario("a parent that stops a child takes over its key", (record, engine) =>
    Effect.gen(function* () {
      yield* engine.start(parent.name, "parent")
      yield* record.until("enter 1")
      yield* send(engine, parent, "parent")
      const frame = yield* engine.snapshot(parent.name, "parent")
      expect(Option.isSome(frame.at(Taking))).toBe(true)
      yield* held(record)
    }),
  )
  scenario("a counted capacity is not exceeded, and other seats stay in use", (record, engine) =>
    Effect.gen(function* () {
      const seat = (id: string, permits: number) =>
        engine.start(guest.name, id, { _tag: "Input", input: permits })
      yield* seat("a", 1)
      yield* record.until("enter 1")
      yield* seat("b", 1)
      yield* record.until("enter 2")
      yield* send(engine, guest, "a")
      yield* seat("c", 1)
      yield* record.settle
      expect(record.log).not.toContain("acquire 3")
      // The other seat changes hands while the first is still being cleaned.
      yield* send(engine, guest, "b")
      yield* record.clean("2")
      yield* record.until("enter 3")
      expect(record.log.slice(4)).toEqual(["leave 2", "free 2", "acquire 3", "enter 3"])
      yield* seat("d", 1)
      yield* record.settle
      expect(record.log).not.toContain("acquire 4")
      yield* record.clean("1")
      yield* record.until("enter 4")
      expect(record.log.slice(8)).toEqual(["leave 1", "free 1", "acquire 4", "enter 4"])
      yield* record.clean("3")
      yield* record.clean("4")
    }),
  )
  scenario("work that is replaced before it starts takes no seat", (record, engine) =>
    Effect.gen(function* () {
      const seat = (id: string) => engine.start(guest.name, id, { _tag: "Input", input: 1 })
      yield* seat("typing")
      yield* record.until("enter 1")
      // An engine may start some of these beside the first. They clean up at once.
      for (const who of ["2", "3", "4"]) yield* record.clean(who)
      for (let i = 0; i < 3; i++) yield* send(engine, guest, "typing", "Again")
      yield* send(engine, guest, "typing")
      yield* record.settle
      const before = record.count("enter")
      yield* seat("other")
      yield* record.when("another enter", () => record.count("enter") > before)
      expect(record.log).not.toContain("leave 1")
    }),
  )
  scenario("a pool with priorities is not exceeded by a late grant", (record, engine) =>
    Effect.gen(function* () {
      const treat = (id: string, rank: string, permits: number) =>
        engine.start(patient.name, id, { _tag: "Input", input: { rank, permits } })
      yield* treat("a", "urgent", 2)
      yield* record.until("enter 1")
      yield* treat("low", "normal", 1)
      yield* treat("high-1", "urgent", 1)
      yield* treat("high-2", "urgent", 1)
      yield* send(engine, patient, "a")
      yield* record.clean("1")
      yield* record.until("enter 2", "enter 3")
      // The low request arrived first and is granted last, while a cancelled
      // holder still uses its bed.
      yield* send(engine, patient, "high-1")
      yield* record.settle
      expect(record.log).not.toContain("acquire 4")
      yield* record.clean("2")
      yield* record.clean("3")
      yield* record.until("enter 4")
      expect(record.log.indexOf("acquire 4")).toBeGreaterThan(
        Math.min(...["free 2", "free 3"].map((l) => record.log.indexOf(l)).filter((i) => i >= 0)),
      )
      yield* record.clean("4")
    }),
  )
  scenario(
    "a finished handler's releaseGrant completes before the next acquire",
    (record, engine) =>
      Effect.gen(function* () {
        yield* engine.start(job.name, "first")
        yield* record.until("enter 1")
        yield* engine.start(job.name, "second")
        yield* record.finish("1")
        yield* record.until("enter 2")
        expect(record.log).toEqual(["acquire 1", "enter 1", "leave 1", "free 1", "acquire 2", "enter 2"])
        yield* record.clean("2")
      }),
    { hooks: slowly },
  )
}

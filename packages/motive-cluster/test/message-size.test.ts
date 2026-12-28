// The PostgreSQL client closes a connection that brings a row above its limit. One
// saved value like that used to stop every machine of a server.
import { expect, it, vi } from "vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { ClusterSchema, Entity, EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { SqlError } from "effect/sql"
import { Activity, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import {
  MessageSize,
  StatechartStorage,
  driver as storageDriver,
} from "@radiantops/motive-storage/internal"
import { pgConfig, postgres } from "../../motive-storage/test/backend.js"
import * as Expiry from "../src/Expiry.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { storageFailure } from "../src/Runtime.js"
import * as Worker from "../src/Worker.js"

const operation = "PostgresMessageExceedsMaxMessageSize"
const refused = { _tag: "StorageError", operation, phase: "BeforeCommit" }
const low = 65536
const high = low * 8
/** Fits a server with the high limit only. */
const large = () => "private-content".repeat(6000)
const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Say = Schema.TaggedStruct("Say", {})
const End = Schema.TaggedStruct("End", {})
const Repeat = Schema.TaggedStruct("Repeat", {})
const Out = Schema.TaggedStruct("Out", { text: Schema.String })
const Fetch = Activity.make("Fetch", { success: Schema.String, error: Schema.String, sends: [Note] })

const pageRules = Rules.of<typeof Page>()
class Page extends State.Compound<Page>()("Page", { size: count, notes: count }) {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = pageRules(this, ({ on }) => [
    on(Note).update(Page, ({ target, event }) => ({ size: event.text.length, notes: target.notes + 1 })),
    on(Say).emit(Out, () => ({ text: large() })),
    // Each fits a row of its own, but the answer to another server has all of them.
    on(Repeat)
      .emit(Out, () => ({ text: large().slice(0, 30_000) }))
      .emit(Out, () => ({ text: large().slice(0, 30_000) }))
      .update(Page, ({ target }) => ({ notes: target.notes + 1 })),
    on(End, Closed, () => ({ text: large() })),
  ])
}
class Closed extends State.Done<Closed>()("Closed", Schema.Struct({ text: Schema.String })) {}
const page = Statechart.make(Page, { accepts: [Note, Say, Repeat, End] })

const jobRules = Rules.of<typeof Job>()
class Job extends State.Atomic<Job>()("Job", { size: count }) {
  static rules = jobRules(this, ({ invoke, on }) => [
    invoke(Fetch),
    on(Fetch.Done).update(Job, ({ event }) => ({ size: event.value.length })),
    on(Fetch.Error).update(Job, () => ({ size: -1 })),
    on(Note).update(Job, ({ event }) => ({ size: event.text.length })),
  ])
}
const job = Statechart.make(Job)

class Form extends State.Atomic<Form>()("Form", { size: count }) {}
const form = Statechart.make(Form, {
  input: Schema.String,
  init: ({ input }) => [new Form({ size: input.length })],
})

const bossRules = Rules.of<typeof Boss>()
class Boss extends State.Compound<Boss>()("Boss", { heard: text }) {
  static states = States.make(() => [Leading, Filling])
}
class Leading extends State.Atomic<Leading>()("Leading") {
  static rules = bossRules(this, ({ spawn, on }) => [
    spawn(page),
    on(page.emits.Out).update(Boss, () => ({ heard: "emit" })),
    on(page.Done).update(Boss, () => ({ heard: "result" })),
    on(Note).send(page.events.Note, () => ({ text: large() })),
    on(Say).send(page.events.Say),
    on(End).send(page.events.End),
    on(Repeat, Filling),
  ])
}
class Filling extends State.Atomic<Filling>()("Filling") {
  static rules = bossRules(this, ({ spawn }) => [spawn(form, () => large())])
}
const boss = Statechart.make(Boss, { accepts: [Note, Say, End, Repeat] })

const Seat = Activity.make("Seat", { input: Schema.Void, success: Schema.Void })
const Seats = Seat.each("Seats")
const hallRules = Rules.of<typeof Hall>()
class Hall extends State.Atomic<Hall>()("Hall", { size: count }) {
  static rules = hallRules(this, ({ invoke, on }) => [
    invoke(
      Seats,
      Query.gen(function* () {
        const { size } = yield* Hall
        return Object.fromEntries(Array.from({ length: size }, (_, i) => ["seat-" + i, undefined]))
      }),
    ),
    on(Seats.MemberDone),
    on(Repeat).update(Hall, () => ({ size: 400 })),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Repeat] })

const Pay = Activity.make("Pay", { success: Schema.Void })
const tillRules = Rules.of<typeof Till>()
class Till extends State.Compound<Till>()("Till", {}) {
  static states = States.make(() => [Paying, Paid])
}
class Paying extends State.Atomic<Paying>()("Paying") {
  static rules = tillRules(this, ({ invoke, on }) => [invoke(Pay), on(Pay.Done, Paid)])
}
class Paid extends State.Done<Paid>()("Paid") {}
const till = Statechart.make(Till)
// Many small fields stay in the one row of the state.
const fields = Array.from({ length: 200 }, (_, i) => "field" + i)
const field = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("x".repeat(400))))
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Atomic<Shop>()("Shop", {
  sold: count,
  ...Object.fromEntries(fields.map((name) => [name, field])),
}) {
  static rules = shopRules(this, ({ spawn, on }) => [
    spawn(till),
    on(till.Done).update(Shop, ({ state }) => ({ sold: state.sold + 1 })),
  ])
}
const shop = Statechart.make(Shop)

const Ask = Activity.make("Ask", { success: Schema.Void, sends: [Say] })
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Ask),
    on(Ask.Done),
    on(Say).emit(Out, () => ({ text: "" })),
  ])
}
const clerk = Statechart.make(Clerk)
const officeRules = Rules.of<typeof Office>()
class Office extends State.Atomic<Office>()(
  "Office",
  Object.fromEntries(fields.map((name) => [name, field])),
) {
  static rules = officeRules(this, ({ spawn, on }) => [spawn(clerk), on(clerk.emits.Out)])
}
const office = Statechart.make(Office)

const Early = Timer.relative("Early")
const Late = Timer.relative("Late")
const clockRules = Rules.of<typeof Bells>()
class Bells extends State.Atomic<Bells>()("Bells", {
  rung: count,
  ...Object.fromEntries(fields.map((name) => [name, field])),
}) {
  static rules = clockRules(this, ({ arm, on }) => [
    arm(Early),
    arm(Late),
    on(Early.Done).update(Bells, ({ state }) => ({ rung: state.rung + 1 })),
    on(Late.Done).update(Bells, ({ state }) => ({ rung: state.rung + 1 })),
  ])
}
const bells = Statechart.make(Bells)

const execute = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(body))
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("15 seconds"),
  )
interface Told {
  readonly out: string[]
  runs: number
}
interface Entry {
  readonly level: "Warn" | "Error"
  readonly message: unknown
  readonly annotations: Readonly<Record<string, unknown>>
}
const recording = (logs: string[], entries?: Entry[]) =>
  Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      if (logLevel !== "Warn" && logLevel !== "Error") return
      const annotations = fiber.getRef(References.CurrentLogAnnotations)
      entries?.push({ level: logLevel, message, annotations })
      const { events } = annotations
      logs.push(String(message) + (Array.isArray(events) ? ": " + events.join(",") : ""))
    }),
  ])
/** One server of an application. With a port it shares the machines with others. */
const server = (
  prefix: string,
  maxMessageSize: number,
  options: {
    readonly port?: number
    readonly told?: Told
    /** A call logs where its caller does. */
    readonly logs?: string[]
    readonly run?: (args: {
      readonly send: (event: typeof Note.Type) => Effect.Effect<unknown, Engine.Fault>
    }) => Effect.Effect<string, string>
    readonly pay?: Effect.Effect<void>
    /** It gets a message to send, without its refusal. */
    readonly ask?: (message: Effect.Effect<void>) => Effect.Effect<void>
    /** What the handler of an emit does after it has the event. */
    readonly hear?: Effect.Effect<void>
  } = {},
) =>
  Effect.gen(function* () {
    const {
      port,
      logs = [],
      told = { out: [], runs: 0 },
      run = () => Effect.succeed("ok"),
      hear = Effect.void,
      pay = Effect.void,
      ask = () => Effect.never,
    } = options
    const entries: Entry[] = []
    const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
    const context = yield* layerSingle({
      clusterPrefix: prefix + "_c",
      recoveryIntervalMillis: 50,
      ...(port !== undefined && {
        runnerStorage: "sql" as const,
        shardingConfig: {
          runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
          refreshAssignmentsInterval: "100 millis",
          entityTerminationTimeout: "500 millis",
        },
      }),
    }).pipe(
      Layer.provideMerge(
        StatechartStorage.layerPostgres({ ...pgConfig(), maxConnections: 8, maxMessageSize }, { prefix }),
      ),
      Layer.provideMerge(recording(logs, entries)),
      Layer.buildWithScope(scope),
    )
    yield* Effect.gen(function* () {
      const emits = {
        Out: ({ event }: { readonly event: typeof Out.Type }) =>
          Effect.andThen(
            hear,
            Effect.sync(() => {
              told.out.push(event.text)
            }),
          ),
      }
      yield* page.register({ emits })
      yield* form.register()
      yield* boss.register()
      yield* shop.register()
      yield* till.register({ activities: { Pay: () => pay } })
      yield* clerk.register({
        activities: {
          Ask: ({ send }) => Effect.suspend(() => ask(Effect.ignoreCause(send(Say.make({}))))),
        },
      })
      yield* office.register()
      yield* bells.register({ timers: { Early: () => 2000, Late: () => 60_000 } })
      yield* hall.register({ activities: { Seat: () => Effect.never } })
      yield* job.register({
        activities: {
          Fetch: ({ send }) =>
            Effect.suspend(() => {
              told.runs++
              return run({ send: (event) => send(event).pipe(Effect.orDie) })
            }),
        },
      })
    }).pipe(Effect.provideContext(context))
    const sharding = Context.get(context, Sharding.Sharding)
    const store = storageDriver(Context.get(context, StatechartStorage).db)
    const engine = Context.get(context, Engine.StatechartEngine)
    return {
      told,
      logs,
      entries,
      wake: Context.get(context, Mailbox).wake,
      store,
      sharding,
      engine,
      ops: Context.get(context, Engine.StatechartOps),
      /** Nobody has waited for a machine that has a value too large. */
      healthy: (id: string) =>
        engine.start(page.name, "healthy-" + id).pipe(Effect.timeout("5 seconds"), Effect.asVoid),
      holds: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
      close: Scope.close(scope, Exit.void),
    }
  })
const ids = Array.from({ length: 200 }, (_, i) => "m" + i)
const notes = (at: Effect.Success<ReturnType<typeof server>>, id: string) =>
  Effect.map(at.engine.snapshot(page.name, id), (frame) => Option.getOrThrow(frame.at(Page)))
/** The log names the place, the value and both sizes, but never the value. */
const names = (logs: readonly string[], ...parts: readonly string[]) => {
  const found = logs.filter(
    (line) => /takes \d{5,} bytes/.test(line) && parts.every((p) => line.includes(p)),
  )
  expect(found).toHaveLength(1)
  expect(found[0]).toContain(String(low - 8192))
  expect(logs.join("\n")).not.toContain("private-content")
}

it("names a saved value for the log, but never what the application has saved", () => {
  const message = (command: object) => JSON.stringify({ id: "1", body: JSON.stringify(command) })
  const value = { address: "12 Main Street", kind: "Secret", packet: { _tag: "Secret" } }
  const exit = { _tag: "Success", value }
  const header = (tag: string) => ({ mountId: "Fetch", packet: { ref: "[]", _tag: tag } })
  const names = [
    message({ kind: "Start", input: { _tag: "Input", input: value } }),
    message({ kind: "Send", raw: { _tag: "Note", ...value } }),
    message({ kind: "Send", raw: { ...value, _tag: "Note" } }),
    message({ kind: "Packet", message: { header: header("Finish"), exit } }),
    message({ kind: "Packet", message: { header: header("Finish"), journal: value } }),
    message({ kind: "Packet", message: { header: header("Send"), address: "Note", event: value } }),
    JSON.stringify({ kind: "Emit", address: "Out", event: value }),
    JSON.stringify({ kind: "Deliver", target: {}, message: { header: header("ChildOutcome"), exit } }),
    // The key of a family or a Resource belongs to the application too.
    JSON.stringify({ kind: "Deliver", message: { header: { key: JSON.stringify(value) }, exit } }),
    message({
      kind: "Packet",
      message: { header: { ...header("Finish"), key: JSON.stringify(value) }, exit },
    }),
    message({ kind: "Packet", message: { header: { packet: { ref: "x".repeat(4000), ...value } }, exit } }),
    JSON.stringify({ kind: "Expiry", provider: "Pool", key: value, generation: "1" }),
    JSON.stringify({ kind: "Settlement", operation: { key: { ...value, event: value } } }),
  ].map(MessageSize.describe)
  expect(names).toEqual([
    "Start",
    'Send "Note"',
    "Send",
    "Activity result",
    "Activity result",
    'Send "Note"',
    'Emit "Out"',
    "result",
    "Deliver",
    "Activity result",
    "Packet",
    "Expiry",
    "Settlement",
  ])
})

it.runIf(postgres)("refuses an event, and an input, that no server could read back", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const one = yield* server("ms_call", low, { logs })
    const { engine, store } = one
    yield* engine.start(page.name, "one")
    const send = engine.send(page.name, "one", Note.make({ text: large() }))
    expect(yield* Effect.flip(send)).toMatchObject(refused)
    names(one.logs, operation, '["Page","one"]', 'Send "Note"')
    expect(
      yield* Effect.flip(engine.send(page.name, "one", Note.make({ text: large() }), { discard: true })),
    ).toMatchObject(refused)
    expect(
      yield* Effect.flip(engine.start(form.name, "one", { _tag: "Input", input: large() })),
    ).toMatchObject(refused)
    names(one.logs, '["Form","one"]', "Start")
    expect(yield* store.head({ chartName: form.name, instanceId: "one" })).toBeUndefined()
    yield* one.healthy("a")
    expect((yield* engine.send(page.name, "one", Note.make({ text: "abc" }))).outcome).toBe("Handled")
    expect(yield* notes(one, "one")).toMatchObject({ size: 3, notes: 1 })
    yield* one.close
    yield* (yield* server("ms_call", low)).healthy("b")
  }).pipe(Effect.provide(recording(logs)), execute)
})

it.runIf(postgres)("refuses a step that emits, sends or starts something too large", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const one = yield* server("ms_step", low, { logs })
    const { engine, store } = one
    yield* engine.start(page.name, "one")
    yield* engine.start(boss.name, "one")
    expect(yield* Effect.flip(engine.send(page.name, "one", Say.make({})))).toMatchObject(refused)
    names(one.logs, '["Page","one"]', 'Emit "Out"')
    expect(yield* Effect.flip(engine.send(boss.name, "one", Note.make({ text: "" })))).toMatchObject(
      refused,
    )
    names(one.logs, '["Boss","one"]', 'Send "Note"')
    expect(yield* Effect.flip(engine.send(boss.name, "one", Repeat.make({})))).toMatchObject(refused)
    names(one.logs, '["Boss","one"]', 'input of "Form"')
    for (const { name } of [page, boss])
      expect(yield* store.head({ chartName: name, instanceId: "one" })).toMatchObject({
        seq: 1,
        status: "running",
      })
    yield* one.healthy("a")
  }).pipe(Effect.provide(recording(logs)), execute)
})

for (const [what, event] of [
  ["an emit", Say.make({})],
  ["a result", End.make({})],
] as const)
  it.runIf(postgres)(`parks the parent whose message made a child leave ${what} too large`, () =>
    Effect.gen(function* () {
      const prefix = "ms_" + event._tag.toLowerCase()
      const one = yield* server(prefix, low)
      yield* one.engine.start(boss.name, "one")
      yield* one.engine.send(boss.name, "one", event)
      const [parked] = yield* until(one.ops.listParked(boss.name), (list) => list.length > 0)
      expect(parked).toMatchObject({ cause: [{ kind: "Fail", operation }], duties: [{ kind: "Send" }] })
      yield* one.healthy("a")
      yield* one.close
      const two = yield* server(prefix, high)
      const { target, incidentId } = parked!
      yield* two.ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "again" })
      const heard = { Say: "emit", End: "result" }[event._tag]
      yield* until(
        Effect.option(two.engine.snapshot(boss.name, "one")),
        (frame) => Option.isSome(frame) && Option.getOrThrow(frame.value.at(Boss)).heard === heard,
      )
    }).pipe(execute),
  )

for (const [what, run, size, item] of [
  ["a result", () => Effect.succeed(large()), 90_000, "Activity result"],
  ["an error", () => Effect.fail(large()), -1, "Activity result"],
  [
    "a message",
    ({ send }) => Effect.as(Effect.orDie(send(Note.make({ text: large() }))), "ok"),
    2,
    'Send "Note"',
  ],
  // The handler does not notice, so the machine gets a result without the message.
  [
    "a message that its handler ignores",
    ({ send }) => Effect.as(Effect.ignoreCause(send(Note.make({ text: large() }))), "ok"),
    2,
    'Send "Note"',
  ],
] as const satisfies readonly (readonly [
  string,
  NonNullable<NonNullable<Parameters<typeof server>[2]>["run"]>,
  number,
  string,
])[])
  it.runIf(postgres)(`parks once for ${what} of an Activity, until the limit is higher`, () => {
    const logs: string[] = []
    return Effect.gen(function* () {
      const prefix = "ms_work" + size.toString().replace("-", "m") + what.length
      const told: Told = { out: [], runs: 0 }
      const one = yield* server(prefix, low, { run, told, logs })
      yield* one.engine.start(job.name, "one")
      const [parked] = yield* until(one.ops.listParked(job.name), (list) => list.length > 0)
      expect(parked).toMatchObject({ cause: [{ kind: "Fail", operation }], duties: [{ kind: "Activity" }] })
      names(one.logs, operation, '["Job","one"]', item)
      yield* one.healthy("a")
      yield* Effect.sleep(300)
      expect(told.runs).toBe(1)
      const { target, incidentId } = parked!
      yield* one.close
      const two = yield* server(prefix, high, { run, told })
      yield* two.ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "again" })
      yield* until(two.ops.disposition(target, "again"), (d) => d?.outcome === "ReplayCommitted")
      const frame = yield* two.engine.snapshot(job.name, "one")
      expect(Option.getOrThrow(frame.at(Job)).size).toBe(size)
      expect(told.runs).toBe(2)
      expect(yield* two.store.duties.list(target)).toEqual([])
    }).pipe(Effect.provide(recording(logs)), execute)
  })

it.runIf(postgres)("tells a caller on another server that its answer is too large", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_reply", low, { port: 41301 })
    const two = yield* server("ms_reply", low, { port: 41302 })
    const mine = yield* until(
      Effect.sync(() => ids.filter(one.holds)),
      (held) => held.length > 1 && ids.some(two.holds),
    )
    const [id = "", other = ""] = mine
    yield* two.engine.start(page.name, id)
    yield* two.engine.start(page.name, other)
    // A caller on the machine's own server does not read the saved answer.
    expect((yield* one.engine.send(page.name, id, Repeat.make({}))).outcome).toBe("Handled")
    const lost = yield* Effect.forkChild(Effect.flip(two.engine.send(page.name, id, Repeat.make({}))), {
      startImmediately: true,
    })
    expect((yield* two.engine.send(page.name, other, Note.make({ text: "a" }))).outcome).toBe("Handled")
    // The step is saved, so nobody may send the event again.
    expect(yield* Fiber.join(lost)).toMatchObject({
      _tag: "StorageError",
      operation: "ReplyUnavailable",
      phase: "AfterCommit",
    })
    expect(yield* notes(two, id)).toMatchObject({ notes: 2 })
    names(one.logs, 'answer to Send "Repeat"', JSON.stringify([page.name, id]))
  }).pipe(execute),
)

it.runIf(postgres)("answers a caller on the same server, however much the step has started", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_local", low)
    yield* one.engine.start(hall.name, "one")
    expect((yield* one.engine.send(hall.name, "one", Repeat.make({}))).outcome).toBe("Handled")
  }).pipe(execute),
)

it.runIf(postgres)("waits with work that the server of its recipient cannot read", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_other", low, { port: 41305 })
    const logs: string[] = []
    const two = yield* server("ms_other", high, { port: 41306, logs })
    yield* until(Effect.succeed(ids), (all) => all.some(one.holds) && all.some(two.holds))
    const result = Effect.gen(function* () {
      for (const id of ids.filter(one.holds)) {
        yield* one.engine.start(boss.name, id)
        const [child] = (yield* one.engine.snapshot(boss.name, id)).children
        if (two.holds(Identity.child(child!))) return { id, target: Identity.child(child!) }
      }
      return yield* Effect.die(new Error("No child on the other server"))
    })
    const { id, target } = yield* result
    yield* one.engine.send(boss.name, id, End.make({}))
    yield* until(Effect.succeed(logs), (all) => all.some((line) => line.includes("Cannot read")))
    yield* Effect.sleep("2 seconds")
    expect(logs.filter((line) => line.includes("Cannot read"))).toEqual([
      expect.stringContaining(`ChildOutcome for ${JSON.stringify([boss.name, id])}`),
    ])
    const [owed] = yield* two.store.duties.listed({ chartName: page.name, instanceId: target })
    expect(owed!.attempts).toBeLessThan(8)
    yield* one.close
    yield* until(
      Effect.option(two.engine.snapshot(boss.name, id)),
      (frame) => Option.isSome(frame) && Option.getOrThrow(frame.value.at(Boss)).heard === "result",
    )
  }).pipe(execute),
)

it.runIf(postgres)(
  "runs an Activity once if its machine cannot end, because its parent cannot be read",
  () =>
    Effect.gen(function* () {
      const first = yield* server("ms_paid", low * 8, { pay: Effect.never })
      yield* first.engine.start(shop.name, "one")
      const [child] = (yield* first.engine.snapshot(shop.name, "one")).children
      const its = { chartName: till.name, instanceId: Identity.child(child!) }
      yield* until(first.store.head(its), (row) => row?.status === "running")
      yield* first.close
      let paid = 0
      const pay = Effect.sync(() => {
        paid++
      })
      const one = yield* server("ms_paid", low, { pay })
      // It tells the parent that it has ended, and needs the parent's state for that.
      const warnings = () =>
        one.entries.filter(
          ({ level, annotations }) =>
            level === "Warn" &&
            annotations.instanceId === its.instanceId &&
            annotations.kind === "Activity",
        )
      yield* until(Effect.sync(warnings), (entries) => entries.length > 0)
      expect(yield* one.ops.listParked(till.name)).toEqual([])
      const pending = yield* one.store.duties.listed(its)
      expect(pending).toMatchObject([{ kind: "Activity", status: "pending" }])
      // Wait for a whole drain after the refusal. It must skip the released duty.
      const drained = yield* Deferred.make<void>()
      const original = Worker.runDue
      const spy = vi
        .spyOn(Worker, "runDue")
        .mockImplementation((env, turn) =>
          original(env, turn).pipe(
            Effect.tap(() =>
              env.owner.instanceId === its.instanceId ? Deferred.succeed(drained, undefined) : Effect.void,
            ),
          ),
        )
      yield* Effect.addFinalizer(() => Effect.sync(() => spy.mockRestore()))
      yield* one.wake(its)
      yield* Deferred.await(drained).pipe(Effect.timeout("5 seconds"))
      expect(yield* one.store.duties.listed(its)).toEqual(pending)
      expect(paid).toBe(1)
      expect(
        one.entries.filter(
          ({ level, annotations }) =>
            level === "Error" && annotations.chartName === shop.name && annotations.instanceId === "one",
        ),
      ).toMatchObject([{ message: [expect.stringContaining('the saved state of ["Shop","one"]')] }])
      expect(warnings()).toMatchObject([
        {
          annotations: { ...its, duty: pending[0]!.id, destination: pending[0]!.destination },
          message: ["Activity result waits for a server with a larger maxMessageSize", operation],
        },
      ])
      yield* one.close
      const two = yield* server("ms_paid", low * 8, { pay })
      yield* until(
        two.engine.snapshot(shop.name, "one"),
        (frame) => Option.getOrThrow(frame.at(Shop)).sold === 1,
      )
    }).pipe(execute),
)

it.runIf(postgres)("tells why work waits, although it waited for another reason before", () => {
  const original = Worker.runDue
  let tries = 0
  const cause = new Error("The row exceeds maxMessageSize")
  const unreadable = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause }) })
  const spy = vi.spyOn(Worker, "runDue").mockImplementation((env) =>
    original({
      ...env,
      request: (target, command, failure) => {
        if (command.kind !== "Work" || tries > 3) return env.request(target, command, failure)
        const evidence: Engine.Evidence = []
        return Effect.fail(
          tries++ < 2
            ? new Engine.CheckpointIncompatible({
                ...target,
                seq: 1,
                phase: "BeforeCommit",
                artifact: "Manifest",
                evidence,
              })
            : storageFailure(target, Cause.fail(unreadable))!,
        )
      },
    }),
  )
  return Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => spy.mockRestore()))
    const one = yield* server("ms_reasons", high)
    yield* one.engine.start(page.name, "one")
    yield* one.engine.send(page.name, "one", Say.make({}))
    // It ran for each try, and once more.
    yield* until(Effect.succeed(one.told.out), (out) => out.length > 4)
    expect(one.logs).toEqual([
      expect.stringContaining("Recipient cannot accept work"),
      expect.stringContaining("Cannot read the saved Emit"),
    ])
  }).pipe(execute)
})

it.runIf(postgres)("sets aside an event that only another server can read", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_aside", low, { port: 41303 })
    const two = yield* server("ms_aside", high, { port: 41304 })
    const [id = "", other = ""] = yield* until(
      Effect.sync(() => ids.filter(one.holds)),
      (held) => held.length > 1 && ids.some(two.holds),
    )
    yield* two.engine.start(page.name, id)
    yield* two.engine.send(page.name, id, Note.make({ text: large() }), { discard: true })
    yield* until(
      Effect.sync(() => one.logs),
      (logs) => logs.some((line) => line.includes("Cannot read")),
    )
    // Later events of the same machine, and other machines, go on.
    expect((yield* two.engine.send(page.name, id, Note.make({ text: "abc" }))).outcome).toBe("Handled")
    yield* two.engine.start(page.name, other)
    yield* one.healthy("a")
    expect(yield* notes(one, id)).toMatchObject({ size: 3, notes: 1 })
    names(one.logs, "Cannot read", 'Send "Note"', JSON.stringify([page.name, id]), "raise maxMessageSize")
    // The shard can belong to another server by now, which reads it ten minutes later.
    const { sql } = one.store.db
    expect(
      yield* sql`SELECT last_read<=now() AS reserved FROM ${sql("ms_aside_c_messages")}
        WHERE octet_length(payload)>${low}`,
    ).toEqual([{ reserved: true }])
    yield* one.close
    yield* until(notes(two, id), (state) => state.notes > 1)
    yield* Effect.sleep(500)
    expect(yield* notes(two, id)).toMatchObject({ size: 90_000, notes: 2 })
  }).pipe(execute),
)

it.runIf(postgres)("leaves out saved work that only another server can read", () =>
  Effect.gen(function* () {
    const target = { chartName: page.name, instanceId: "one" }
    const first = yield* server("ms_left", high, { hear: Effect.never })
    yield* first.engine.start(page.name, "one")
    yield* first.engine.start(page.name, "two")
    yield* first.engine.send(page.name, "one", Say.make({}))
    yield* first.close

    const one = yield* server("ms_left", low)
    yield* until(
      Effect.sync(() => one.logs),
      (logs) => logs.some((line) => line.includes("Cannot read")),
    )
    // The machine and its neighbours go on, and the log has one entry.
    for (const note of ["a", "ab", "abc"])
      expect((yield* one.engine.send(page.name, "one", Note.make({ text: note }))).outcome).toBe("Handled")
    yield* one.healthy("a")
    names(one.logs, "Cannot read", 'Emit "Out"', '["Page","one"]', "raise maxMessageSize")
    expect(one.told.out).toEqual([])
    expect(yield* one.store.duties.listed(target)).toMatchObject([{ kind: "Emit", status: "pending" }])
    yield* one.close

    const two = yield* server("ms_left", high)
    yield* until(
      Effect.sync(() => two.told.out),
      (out) => out.length > 0,
    )
    yield* until(two.store.duties.listed(target), (jobs) => !jobs.length)
    expect(two.told.out).toEqual([large()])
  }).pipe(execute),
)

it.runIf(postgres)(
  "stops the child of a machine without handlers that has work only another server can read",
  () =>
    Effect.gen(function* () {
      const { engine, logs, store, healthy } = yield* server("ms_unmade", low)
      yield* engine.start(boss.name, "one")
      const [child] = (yield* engine.snapshot(boss.name, "one")).children
      const status = Effect.map(
        store.head({ chartName: page.name, instanceId: Identity.child(child!) }),
        (row) => row?.status,
      )
      yield* until(status, (now) => now === "running")
      // The types take no setup for a chart that has no handlers.
      yield* boss
        .register(Effect.never as unknown as undefined)
        .pipe(Effect.provideService(Engine.StatechartEngine, engine))
      const { db } = store
      const payload = JSON.stringify({ kind: "Emit", address: "Out", event: Out.make({ text: large() }) })
      yield* db.sql`INSERT INTO ${db.table("duties")}
      (id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,status)
      VALUES('large',${boss.name},'one',1,99,'Emit','Step','Out',${payload},'pending')`
      // This needs no handlers, and neither does the work that comes of it.
      yield* engine.interrupt(boss.name, "one")
      yield* until(status, (now) => now === "cancelled")
      yield* healthy("a")
      names(logs, "Cannot read", 'Emit "Out"', '["Boss","one"]')
      const left = yield* store.duties.unread({ chartName: boss.name, instanceId: "one" })
      expect(left.map(({ id }) => id)).toEqual(["large"])
    }).pipe(execute),
)

/** An event that only another server can read is the next one for this machine. */
const hold = (
  { store: { db } }: Effect.Success<ReturnType<typeof server>>,
  id: string,
  { chart = page.name, text = large(), at = 1 }: { chart?: string; text?: string; at?: number } = {},
) =>
  Effect.gen(function* () {
    const payload = JSON.stringify({ kind: "Discard", raw: Note.make({ text }) })
    yield* db.sql`INSERT INTO ${db.table("duties")}
      (id,chart_name,instance_id,seq,action_index,kind,source,destination,lane,payload_json,origin_json,status)
      VALUES(${"held" + chart + at},${chart},${id},1,${1_000_000_000 + at},'Send','Held',${id},'deferred',${payload},
        '{"_tag":"ExternalAdmission","admissionId":"held"}','pending')`
  })

it.runIf(postgres)("keeps the line behind an event that only another server can read", () =>
  Effect.gen(function* () {
    const target = { chartName: page.name, instanceId: "one" }
    const one = yield* server("ms_line", low)
    yield* one.engine.start(page.name, "one")
    const { duties } = one.store
    yield* hold(one, "one")
    yield* one.engine.send(page.name, "one", Note.make({ text: "abc" }), { discard: true })
    yield* until(duties.listed(target), (jobs) => jobs.length === 2)
    yield* until(
      Effect.sync(() => one.logs),
      (logs) => logs.some((line) => line.includes("Cannot read")),
    )
    yield* one.healthy("a")
    yield* Effect.sleep(300)
    names(one.logs, "Cannot read", 'Discard "Note"', '["Page","one"]')
    expect(yield* notes(one, "one")).toMatchObject({ notes: 0 })
    yield* one.close
    const two = yield* server("ms_line", high)
    yield* until(two.store.duties.listed(target), (jobs) => !jobs.length)
    expect(yield* notes(two, "one")).toMatchObject({ size: 3, notes: 2 })
  }).pipe(execute),
)

it.runIf(postgres)("interrupts a machine whose next event only another server can read", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_drop", low, { run: () => Effect.succeed(large()) })
    const running = { chartName: page.name, instanceId: "one" }
    const parked = { chartName: job.name, instanceId: "two" }
    yield* one.engine.start(page.name, "one")
    yield* one.engine.start(job.name, "two")
    // The result of its Activity is too large.
    const [incident] = yield* until(one.ops.listParked(job.name), (list) => list.length > 0)
    yield* hold(one, "one")
    yield* hold(one, "two", { chart: job.name })
    // A text field can cut an emoji in half. PostgreSQL does not read such JSON.
    yield* hold(one, "one", { text: "a\0b\ud83d", at: 2 })
    const interrupted = Effect.exit(one.engine.interrupt(page.name, "one"))
    const resolved = Effect.exit(
      one.ops.interruptParked({
        target: parked,
        expectedIncidentId: incident!.incidentId,
        requestId: "end",
      }),
    )
    expect([(yield* interrupted)._tag, (yield* resolved)._tag]).toEqual(["Success", "Success"])
    yield* one.healthy("a")
    const events = ({ logs }: typeof one) =>
      logs.filter((line) => line.startsWith("Dropped accepted")).sort()
    const told = events(one)
    yield* one.close
    // A server that can read them deletes them.
    const two = yield* server("ms_drop", high)
    for (const target of [running, parked])
      yield* until(two.store.duties.listed(target), (jobs) => !jobs.length)
    expect(two.told.out).toEqual([])
    expect(told.map((line) => line.replace(/^.*: /, ""))).toEqual(["Note", "Note,Note"])
  }).pipe(execute),
)

it.runIf(postgres)("asks less and less often for a machine that waits for another server", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_wait", low)
    yield* one.engine.start(page.name, "one")
    yield* hold(one, "one")
    const { sql } = one.store.db
    yield* Effect.forkScoped(one.engine.send(page.name, "one", Note.make({ text: "abc" })))
    const asked = sql<{ id: string }>`SELECT CAST(id AS TEXT) AS id FROM ${sql("ms_wait_c_messages")}
      WHERE entity_id='one' AND tag='Apply' ORDER BY rowid`
    const times = yield* until(asked, (rows) => rows.length > 14)
    // Cluster's IDs begin with the time, in milliseconds.
    const at = times.map(({ id }) => Number(BigInt(id) >> 22n))
    // It can be more on a slow computer, but never less.
    expect(at.at(-1)! - at.at(-2)!).toBeGreaterThan(300)
  }).pipe(execute),
)

it.runIf(postgres)("asks for the size before it reads a state again that was too large", () =>
  Effect.gen(function* () {
    const first = yield* server("ms_twice", low)
    for (const id of ["head", "member"]) yield* first.engine.start(page.name, id)
    yield* first.close
    const single = { maxConnections: 1, maxMessageSize: low }
    const store = yield* Effect.map(
      Layer.build(StatechartStorage.layerPostgres({ ...pgConfig(), ...single }, { prefix: "ms_twice" })),
      (context) => storageDriver(Context.get(context, StatechartStorage).db),
    )
    const { db } = store
    const { sql } = db
    const [head, member] = ["head", "member"].map((instanceId) => ({ chartName: page.name, instanceId }))
    yield* sql`UPDATE ${db.table("heads")} SET head_json=${large()} WHERE instance_id='head'`
    yield* sql`INSERT INTO ${db.table("members")}(chart_name,instance_id,mount_id,member_key,member_json)
      VALUES(${page.name},'member','Mount','key',${large()})`
    const connection = sql`SELECT pg_backend_pid() AS id`
    const twice = <A, E>(read: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(read)
        expect(MessageSize.unreadable(error)).toBe(true)
        const before = yield* connection
        expect(yield* Effect.flip(read)).toBe(error)
        expect(yield* connection).toEqual(before)
      })
    yield* twice(store.head(head!))
    yield* twice(store.members(member!))
    // Only its family cannot be read.
    expect(yield* store.head(member!)).toMatchObject({ status: "running" })
    // It fits again.
    yield* sql`UPDATE ${db.table("members")} SET member_json='{}' WHERE member_key='key'`
    expect(yield* store.members(member!)).toMatchObject([{ member_key: "key" }])
  }).pipe(Effect.provide(recording([])), execute),
)

it.runIf(postgres)("keeps the alarm of the next timer of a machine that it cannot read", () =>
  Effect.gen(function* () {
    const first = yield* server("ms_bells", high)
    yield* first.engine.start(bells.name, "one")
    yield* first.close
    const one = yield* server("ms_bells", low)
    const { sql } = one.store.db
    // An alarm stores the next one. Without it, only the recovery scan finds that timer.
    const alarms = sql<{ processed: boolean }>`SELECT processed FROM ${sql("ms_bells_c_messages")}
      WHERE entity_type=${"Statechart/" + bells.name} AND tag='Due' ORDER BY deliver_at`
    const rows = yield* until(alarms, ([early]) => early?.processed === true)
    expect(rows).toEqual([{ processed: true }, { processed: false }])
    yield* until(
      Effect.sync(() => one.logs),
      (logs) => logs.some((line) => line.includes("Cannot read the saved state")),
    )
    yield* one.healthy("a")
    expect(one.logs).toHaveLength(1)
  }).pipe(execute),
)

it.runIf(postgres)("finds the other expiries beside a key that only another server can read", () =>
  Effect.gen(function* () {
    const { db } = (yield* server("ms_keys", low)).store
    const later = Number.MAX_SAFE_INTEGER
    for (const [id, payload] of [
      ["a", large()],
      ["b", "{}"],
    ] as const) {
      yield* db.sql`INSERT INTO ${db.table("provider_ledgers")}(provider_id,chart_name,instance_id,revision,ledger_json)
        VALUES(${id},'Page','one',1,'{}')`
      // The server itself does not run this one, because it is due much later.
      yield* db.sql`INSERT INTO ${db.table("provider_obligations")}(provider_id,obligation_id,kind,payload_json,next_deliver_at)
        VALUES(${id},'due','Retention',${payload},${later})`
    }
    expect(yield* Expiry.page(db, later)).toMatchObject([{ provider_id: "b" }])
  }).pipe(execute),
)

it.runIf(postgres)("delivers the events that were read together with one that is too large", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_batch", low)
    for (const id of ["one", "two"]) yield* one.engine.start(page.name, id)
    const { sql } = one.store.db
    const table = sql("ms_batch_c_messages")
    const body = (event: string) =>
      JSON.stringify({
        id: "event",
        body: JSON.stringify({ kind: "Send", raw: Note.make({ text: event }), discard: true }),
      })
    // One statement, so that one read finds both. Cluster then reserves both.
    yield* sql`INSERT INTO ${table}(id,shard_id,entity_type,entity_id,kind,tag,payload,headers,processed,request_id)
      SELECT v.id,m.shard_id,m.entity_type,m.entity_id,m.kind,m.tag,v.payload,'{}',false,v.id
      FROM (VALUES(1::bigint,'one',${body(large())}),(2::bigint,'two',${body("abc")})) AS v(id,name,payload)
      CROSS JOIN LATERAL (SELECT * FROM ${table} WHERE entity_id=v.name AND tag='Apply' LIMIT 1) AS m`
    expect(yield* until(notes(one, "two"), (state) => state.notes > 0)).toMatchObject({ size: 3, notes: 1 })
    names(one.logs, "Cannot read", 'Send "Note"', '["Page","one"]')
  }).pipe(execute),
)

it.runIf(postgres)("tells a caller that only another server can read its answer", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_answer", high, { port: 41307 })
    const two = yield* server("ms_answer", low, { port: 41308 })
    const [id = "", other = ""] = yield* until(
      Effect.sync(() => ids.filter(one.holds)),
      (held) => held.length > 1 && ids.some(two.holds),
    )
    yield* two.engine.start(page.name, id)
    yield* two.engine.start(page.name, other)
    const [lost, ack] = yield* Effect.all(
      [
        Effect.flip(two.engine.send(page.name, id, Say.make({}))),
        two.engine.send(page.name, other, Note.make({ text: "a" })),
      ],
      { concurrency: 2 },
    ).pipe(Effect.timeout("10 seconds"))
    expect(lost).toMatchObject({ operation: "ReplyUnavailable", phase: "AfterCommit" })
    expect(ack.outcome).toBe("Handled")
    // The step is saved, and what it emitted goes out once.
    yield* until(Effect.succeed(one.told.out), (out) => out.length > 0)
    expect(one.told.out).toEqual([large()])
  }).pipe(execute),
)

it.runIf(postgres)("tells nothing of a message to an entity of the application itself", () => {
  const Save = Rpc.make("Save", { payload: { kind: Schema.String, text: Schema.String } }).annotate(
    ClusterSchema.Persisted,
    true,
  )
  const Desk = Entity.make("Desk", [Save])
  const logs: string[] = []
  return Effect.gen(function* () {
    const { sharding } = yield* server("ms_host", low, { logs })
    yield* sharding.registerEntity(Desk, Effect.succeed(Desk.of({ Save: () => Effect.void })))
    const client = yield* sharding.makeClient(Desk)
    yield* Effect.exit(client("one").Save({ kind: "private", text: large() }))
    names(logs, '["Desk","one"]')
    // The same for one that a server with a higher limit has saved.
    const two = yield* server("ms_host_2", high)
    yield* two.sharding.registerEntity(Desk, Effect.succeed(Desk.of({ Save: () => Effect.never })))
    const other = yield* two.sharding.makeClient(Desk)
    yield* other("two").Save({ kind: "private", text: large() }, { discard: true })
    yield* two.close
    yield* server("ms_host_2", low, { logs })
    yield* until(Effect.succeed(logs), (lines) =>
      lines.some((text) => text.startsWith('Cannot read the saved message for ["Desk","two"]')),
    )
    expect(logs.join()).not.toMatch(/private/)
  }).pipe(Effect.provide(recording(logs)), execute)
})

it.runIf(postgres)("names the reason if a handler ignores that its message was refused", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_ask", high)
    yield* one.engine.start(office.name, "one")
    const { db } = one.store
    yield* until(
      db.sql`SELECT 1 FROM ${db.table("duties")} WHERE kind='Activity'`,
      (rows) => rows.length > 0,
    )
    yield* one.close
    let runs = 0
    const two = yield* server("ms_ask", low, {
      ask: (message) => {
        runs++
        return message
      },
    })
    yield* until(
      Effect.sync(() => two.logs),
      (logs) => logs.some((text) => text.includes(operation)),
    )
    expect(yield* two.ops.listParked(clerk.name)).toEqual([])
    expect(runs).toBe(1)
  }).pipe(execute),
)

/** An entity of the application that answers in parts, and goes on after the last one. */
const Print = Rpc.make("Print", {
  payload: { key: Schema.String, text: Schema.String, size: Schema.Int },
  primaryKey: ({ key }) => key,
  success: Schema.String,
  stream: true,
}).annotate(ClusterSchema.Persisted, true)
const Ping = Rpc.make("Ping").annotate(ClusterSchema.Persisted, true)
const Press = Entity.make("Press", [Print, Ping])
const half = "x".repeat(40_000)
const press = ({ sharding, healthy }: Effect.Success<ReturnType<typeof server>>) =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    yield* sharding.registerEntity(
      Press,
      Effect.succeed(
        Press.of({
          Print: (request) =>
            Stream.fromIterable(
              // @effect-diagnostics-next-line unstableApiUsage:off
              ["x".repeat(request.payload.size), "second", "third"].slice(request.nextSequence),
            ).pipe(
              Stream.rechunk(1),
              Stream.tap((part) => (part === "second" ? Deferred.await(go) : Effect.void)),
            ),
          Ping: () => Effect.void,
        }),
      ),
    )
    const client = yield* sharding.makeClient(Press)
    return {
      go: Deferred.succeed(go, undefined),
      /** The parts that a caller gets, and how it ends. */
      print: (id: string, text: string, size: number) =>
        Effect.gen(function* () {
          const parts: string[] = []
          const end = yield* client(id)
            .Print({ key: "one", text, size })
            .pipe(
              Stream.runForEach((part) => Effect.sync(() => parts.push(part))),
              Effect.exit,
              Effect.forkScoped,
            )
          return { parts, end: Fiber.join(end).pipe(Effect.timeout("10 seconds")) }
        }),
      /** Machines and other entities answer. */
      others: (id: string) =>
        Effect.all(
          [
            healthy(id),
            client("other-" + id)
              .Ping()
              .pipe(Effect.timeout("5 seconds")),
          ],
          {
            concurrency: 2,
          },
        ),
    }
  })
/** Its caller has the first part and has confirmed it. */
const confirmed = ({ store: { db } }: Effect.Success<ReturnType<typeof server>>, prefix: string) =>
  until(db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_replies")} WHERE acked`, (rows) => rows.length === 1)
/** What the log says about messages that could not be read. */
const unread = (logs: readonly string[]) => logs.filter((line) => /^(Cannot|Could not) read/.test(line))
const setAside = (id: string) =>
  expect.stringMatching(
    `^Cannot read the saved request with the last chunk of its stream for \\["Press","${id}"\\]. It takes \\d{5} bytes`,
  )

for (const [name, limit, text, size] of [
  ["a chunk that fits only without its request", low, half, half.length],
  ["a chunk from a server with a higher limit", high, "", large().length],
] as const)
  it.runIf(postgres)("goes on after a restart while a stream waits behind " + name, () => {
    const prefix = limit === low ? "ms_stream" : "ms_lowered"
    return Effect.gen(function* () {
      const one = yield* server(prefix, limit)
      const before = yield* press(one)
      const { parts } = yield* before.print("one", text, size)
      yield* confirmed(one, prefix)
      // Nobody can read this one, so its caller fails and Cluster leaves it out.
      const { end } = yield* before.print("unread", "", limit)
      expect(yield* end).toMatchObject({ _tag: "Failure" })
      expect(parts).toEqual(["x".repeat(size)])
      yield* one.close

      const two = yield* server(prefix, low)
      const after = yield* press(two)
      yield* after.others("a")
      yield* after.others("b")
      expect(unread(two.logs)).toEqual([setAside("one")])
      yield* two.close

      // The caller asks again, and gets what is missing.
      const three = yield* server(prefix, high)
      const last = yield* press(three)
      yield* last.go
      const rest = yield* last.print("one", text, size)
      expect(yield* rest.end).toMatchObject({ _tag: "Success" })
      expect(rest.parts).toEqual(["second", "third"])
    }).pipe(execute)
  })

it.runIf(postgres)("goes on while a stream runs for more than ten minutes", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_minutes", low)
    const { db } = one.store
    const app = yield* press(one)
    const { parts, end } = yield* app.print("one", half, half.length)
    yield* confirmed(one, "ms_minutes")
    // Cluster then reads the request again, although it still runs.
    yield* db.sql`UPDATE ${db.sql("ms_minutes_c_messages")} SET last_read=last_read-interval '11 minutes'
      WHERE entity_type='Press' AND NOT processed`
    yield* until(Effect.succeed(one.logs), (logs) => logs.length > 0)
    yield* app.others("a")
    expect(unread(one.logs)).toEqual([setAside("one")])
    yield* app.go
    expect(yield* end).toMatchObject({ _tag: "Success" })
    expect(parts).toEqual([half, "second", "third"])
  }).pipe(execute),
)

it.runIf(postgres)("ends only the stream whose answer it cannot read", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_others", low, { port: 41307 })
    const app = yield* press(one)
    // Its caller has this large chunk already, so nobody reads it again.
    const { parts, end } = yield* app.print("one", "", low - 5000)
    yield* confirmed(one, "ms_others")
    const other = yield* app.print("other", "", low)
    expect(yield* other.end).toMatchObject({ _tag: "Failure" })
    yield* app.go
    expect(yield* end).toMatchObject({ _tag: "Success" })
    expect(parts.slice(1)).toEqual(["second", "third"])
  }).pipe(execute),
)

it.runIf(postgres)("goes on after it has taken over a stream that it cannot read", () =>
  Effect.gen(function* () {
    const one = yield* server("ms_taken", low, { port: 41307 })
    const two = yield* server("ms_taken", low, { port: 41308 })
    yield* until(Effect.succeed(ids), (all) => all.some(one.holds) && all.some(two.holds))
    const before = yield* press(one)
    const after = yield* press(two)
    const [id = ""] = ids.filter(one.holds)
    const [own = ""] = ids.filter(two.holds)
    yield* before.print(id, half, half.length)
    yield* confirmed(one, "ms_taken")
    yield* one.close
    yield* until(Effect.succeed(two.logs), (logs) => logs.length > 0)
    yield* after.others(id)
    yield* after.others(own)
    expect(unread(two.logs)).toEqual([setAside(id)])
  }).pipe(execute),
)

import { expect, it } from "@effect/vitest"
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { SqlError, Statement } from "effect/sql"
import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { patiently, replied, unattended } from "../src/Retry.js"
import { remember, storageFailure } from "../src/Runtime.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
/** Each event starts a timer, whose binding runs in the middle of the step. */
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Hall>()
class Hall extends State.Compound<Hall>()("Hall", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Quiet, Loud])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ on }) => [
    on(Note, Loud).update(Hall, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done),
    on(Note).update(Hall, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Note] })
const owner = { chartName: hall.name, instanceId: "one" }
const about = { ...owner, event: "Note" }
const timeout = "StatementTimeoutError"
const slow = new SqlError.SqlError({ reason: new SqlError[timeout]({ cause: "slow" }) })

interface Entry {
  readonly message: string
  readonly at: object
  /** The errors in it, with their stacks. */
  readonly text: string
}
/** The pauses between the tries grow to five seconds. Shorten only those. */
const live = Clock.Clock.defaultValue()
const pauses = [100, 200, 400, 800, 1600, 3200, 5000]
const quick = (between: () => Effect.Effect<void>): Clock.Clock =>
  Object.assign(Object.create(live), {
    sleep: (time: Duration.Duration) =>
      pauses.includes(Duration.toMillis(time))
        ? Effect.andThen(Effect.suspend(between), live.sleep(Duration.millis(5)))
        : live.sleep(time),
  })
const listen = (entries: Entry[]) =>
  Logger.layer([
    Logger.make(({ cause, fiber, logLevel, message }) => {
      if (logLevel !== "Warn" && logLevel !== "Error") return
      entries.push({
        message: JSON.stringify(message),
        at: fiber.getRef(References.CurrentLogAnnotations),
        text: cause.reasons.length ? Cause.pretty(cause) : "",
      })
    }),
  ])
/** `between` runs in each of these pauses, when no transaction is open. */
const server = (prefix: string, entries: Entry[], between = () => Effect.void) =>
  layerSingle({
    clusterPrefix: prefix + "_c",
    runnerStorage: "sql",
    recoveryIntervalMillis: 250,
    shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
  }).pipe(
    // Only for the engine. The database needs its real time limits.
    Layer.provide(Layer.succeed(Clock.Clock, quick(between))),
    Layer.provideMerge(database({ prefix })),
    Layer.provideMerge(listen(entries)),
  )
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("20 seconds"),
  )
const losses = (entries: readonly Entry[]) =>
  entries.filter(({ message }) => /Gave up|Dropped/.test(message))
/** The events that no server has settled yet. */
const open = (prefix: string) =>
  Effect.flatMap(
    driverStorage,
    ({ db }) => db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
      WHERE tag='Apply' AND last_reply_id IS NULL`,
  )
const post = (text: string) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine.send(hall.name, "one", Note.make({ text }), { discard: true }),
  )
const log = Effect.flatMap(Engine.StatechartEngine, (engine) =>
  Effect.map(engine.snapshot(hall.name, "one"), (frame) => Option.getOrThrow(frame.at(Hall)).log),
)

for (const last of [99, 100])
  it.live(
    `an accepted send waits if its registration closes during try ${last} of 100`,
    () => {
      const prefix = "last_close_" + last
      const entries: Entry[] = []
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const scope = yield* Scope.make()
        let tries = 0
        const Bell = () =>
          Effect.suspend(() =>
            ++tries < last
              ? Effect.die(slow)
              : Effect.andThen(Scope.close(scope, Exit.void), Effect.die(new Error("closed pool"))),
          )
        yield* Scope.provide(hall.register({ timers: { Bell } }), scope)
        yield* engine.start(hall.name, "one")
        yield* post("a")
        yield* until(
          Effect.sync(() => tries),
          (count) => count === last,
        )
        yield* until(open(prefix), (rows) => !rows.length)
        expect(yield* log).toBe("")
        yield* hall.register({ timers: { Bell: () => Effect.succeed(3_600_000) } })
        yield* engine.send(hall.name, "one", Note.make({ text: "b" }))
        expect(yield* log).toBe("ab")
        expect(tries).toBe(last)
        expect(losses(entries)).toEqual([])
      }).pipe(Effect.provide(server(prefix, entries)))
    },
    40000,
  )

for (const moves of [false, true])
  it.live(
    moves
      ? "the log does not call an event lost if another server takes the machine over before the last try"
      : "the log says once that an event is lost after the last try",
    () => {
      const prefix = "last_" + (moves ? "moves" : "stays")
      const entries: Entry[] = []
      let tries = 0
      let rings = false
      let between = () => Effect.void
      return Effect.gen(function* () {
        const { db } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        const take = db.sql`UPDATE ${db.sql(prefix + "_c_locks")} SET address='other:34431'`
        const Bell = () =>
          Effect.suspend(() => {
            if (rings) return Effect.succeed(3_600_000)
            tries++
            return Effect.die(new Error("no time for the bell", { cause: slow }))
          })
        if (moves) between = () => (tries === 99 ? Effect.asVoid(Effect.orDie(take)) : Effect.void)
        yield* hall.register({ timers: { Bell } })
        yield* engine.start(hall.name, "one")
        yield* post("a")
        yield* until(
          Effect.sync(() => (moves ? tries : losses(entries).length)),
          (count) => count >= (moves ? 100 : 1),
        )
        rings = true
        // Here this event comes after everything that the first one leaves behind.
        // The other server never answers, so there only the time can tell.
        if (moves) yield* Effect.sleep("500 millis")
        else yield* engine.send(hall.name, "one", Note.make({ text: "b" }))
        expect(yield* open(prefix)).toHaveLength(moves ? 1 : 0)
        expect(yield* log).toBe(moves ? "" : "b")
        expect(losses(entries)).toEqual(
          moves
            ? []
            : [
                {
                  message: expect.stringContaining("Gave up on a stored command after 100 attempts"),
                  at: expect.objectContaining(about),
                  // The app's own error, with the place that it comes from.
                  text: expect.stringMatching(/no time for the bell[^]*last-try\.test/),
                },
              ],
        )
      }).pipe(Effect.provide(server(prefix, entries, () => between())))
    },
    40000,
  )

for (const lost of [false, true])
  it.live(
    `the log ${lost ? "says only once that an event is lost" : "does not call an event lost"} if the answer of its last try cannot be saved`,
    () => {
      const prefix = "last_answer_" + lost
      const entries: Entry[] = []
      let tries = 0
      let refused = 0
      // The step works at the 100th try, but the database does not take its answer.
      // Cluster then runs the event again.
      const refuse = Statement.CurrentTransformer.of((statement) =>
        Effect.suspend(() => {
          const answers = statement.compile()[0].includes(prefix + "_c_replies")
          if (tries !== 100 || refused || !answers || !/^\s*INSERT/i.test(statement.compile()[0]))
            return Effect.succeed(statement)
          refused++
          return Effect.die(slow)
        }),
      )
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const Bell = () =>
          Effect.suspend(() => {
            if (++tries < 100) return Effect.die(slow)
            return lost && tries === 101 ? Effect.die(new Error("no bell")) : Effect.succeed(3_600_000)
          })
        yield* hall.register({ timers: { Bell } })
        yield* engine.start(hall.name, "one")
        yield* post("a")
        yield* until(
          Effect.sync(() => refused),
          (count) => count > 0,
        )
        yield* until(open(prefix), (rows) => !rows.length)
        // This one comes after everything that the first one leaves behind.
        yield* engine.send(hall.name, "one", Note.make({ text: "b" }))
        expect(yield* log).toBe(lost ? "b" : "ab")
        expect(losses(entries)).toEqual(
          lost
            ? [
                {
                  message: expect.stringContaining("Dropped an accepted command"),
                  at: expect.objectContaining(about),
                  text: expect.stringContaining("no bell"),
                },
              ]
            : [],
        )
        expect(entries.filter(({ message }) => message.includes("Could not confirm"))).toHaveLength(1)
      }).pipe(
        Effect.provide(server(prefix, entries)),
        Effect.provideService(Statement.CurrentTransformer, refuse),
      )
    },
    40000,
  )

it.live("the log has an entry for an event if the app throws that its machine has ended", () => {
  const prefix = "last_ended"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    // From another store, which has a machine with the same name.
    const ended = new Engine.InstanceEnded({ ...owner, status: "done" })
    let tries = 0
    const Bell = () => Effect.suspend(() => (++tries === 1 ? Effect.die(ended) : Effect.succeed(3_600_000)))
    yield* hall.register({ timers: { Bell } })
    yield* engine.start(hall.name, "one")
    yield* post("a")
    yield* until(open(prefix), (rows) => !rows.length)
    yield* engine.send(hall.name, "one", Note.make({ text: "b" }))
    expect(yield* log).toBe("b")
    expect(losses(entries)).toEqual([
      { message: expect.stringContaining("Dropped an accepted command"), at: about, text: "" },
    ])
  }).pipe(Effect.provide(server(prefix, entries)))
})

it.live("the log leaves out the key of an error that a handler passes on", () => {
  const prefix = "last_key"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const conflict = new Engine.Conflict({
      chartName: "Other",
      instanceId: "two",
      address: "Note",
      key: "private-123456",
    })
    yield* hall.register({ timers: { Bell: () => Effect.die(conflict) } })
    yield* engine.start(hall.name, "one")
    yield* post("a")
    yield* until(
      Effect.sync(() => losses(entries)),
      (list) => list.length > 0,
    )
    expect(losses(entries)).toEqual([
      { message: JSON.stringify(["Dropped an accepted command", "Conflict"]), at: about, text: "" },
    ])
    expect(JSON.stringify(entries)).not.toContain("private-123456")
  }).pipe(Effect.provide(server(prefix, entries)))
})

it.live("an accepted send is tried again however often the app wraps the error of the database", () => {
  const prefix = "last_wrapped"
  const entries: Entry[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    let wrapped: Error = slow
    // Motive looks through six of them. A copy of its own must not add one.
    for (let i = 0; i < 6; i++) wrapped = new Error("wrapper " + i, { cause: wrapped })
    let tries = 0
    const Bell = () =>
      Effect.suspend(() => (++tries === 1 ? Effect.die(wrapped) : Effect.succeed(3_600_000)))
    yield* hall.register({ timers: { Bell } })
    yield* engine.start(hall.name, "one")
    yield* post("a")
    yield* until(log, (text) => text === "a")
    expect(tries).toBe(2)
    expect(losses(entries)).toEqual([])
  }).pipe(Effect.provide(server(prefix, entries)))
})

it.live(
  "the log has an entry for each lost event, even if the app throws one error for all of them",
  () => {
    const prefix = "last_shared"
    const entries: Entry[] = []
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      let shared: unknown
      yield* hall.register({ timers: { Bell: () => Effect.suspend(() => Effect.die(shared ?? slow)) } })
      yield* engine.start(hall.name, "one")
      // The app keeps what an awaited send told it, and throws that from now on.
      shared = yield* Effect.flip(engine.send(hall.name, "one", Note.make({ text: "0" })))
      yield* post("a")
      yield* post("b")
      yield* until(
        Effect.sync(() => losses(entries)),
        (list) => list.length > 1,
      )
      expect(losses(entries).map(({ message, at }) => [message.slice(2, 9), at])).toEqual([
        ["Gave up", expect.objectContaining(about)],
        ["Gave up", expect.objectContaining(about)],
      ])
    }).pipe(Effect.provide(server(prefix, entries)))
  },
  40000,
)

/** Try an event whose step always fails with this, until the runner gives it up. */
const giveUp = (error: Engine.Fault, entries: Entry[]) =>
  Effect.gen(function* () {
    const step = unattended(owner, Note.make({ text: "private" }), (log) => log, Effect.fail(error))
    const exit = yield* Effect.exit(patiently(step, (run) => run, Effect.void))
    // Nothing is lost before this failure is saved.
    expect(losses(entries)).toEqual([])
    yield* replied(exit)
    expect(JSON.stringify(entries)).not.toContain("private")
    return losses(entries)
  }).pipe(
    Effect.provide(
      Layer.merge(
        listen(entries),
        Layer.succeed(
          Clock.Clock,
          quick(() => Effect.void),
        ),
      ),
    ),
  )

it.live("the log has an entry for a lost event when its error has nothing left to tell", () =>
  Effect.gen(function* () {
    const inner = storageFailure(owner, Cause.die(slow))!
    // Somebody has logged this one already, and it is all that the next one has.
    expect(yield* Original.report(inner, "earlier", owner)).toBe(true)
    const outer = remember(new Engine.InstanceNotStarted(owner), Cause.die(inner))
    expect(yield* giveUp(outer, [])).toEqual([
      { message: JSON.stringify(["Gave up on a stored command after 100 attempts"]), at: about, text: "" },
    ])
  }),
)

it.live("the log has an entry for a lost event if its error can be read only once", () =>
  Effect.gen(function* () {
    const error = new Engine.InstanceNotStarted(owner)
    let reads = 0
    // It looks like an error to try again, and then no longer.
    Object.defineProperty(error, "cause", { get: () => (reads++ ? undefined : slow) })
    expect(yield* giveUp(error, [])).toEqual([
      {
        message: expect.stringContaining("Gave up on a stored command after 1 attempt"),
        at: about,
        text: "",
      },
    ])
  }),
)

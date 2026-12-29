import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  PrimaryKey,
  References,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { Entity, Sharding } from "effect/cluster"
import { SqlError, Statement } from "effect/sql"
import { TestClock } from "effect/testing"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  StatechartStorage,
  transactionFailure,
  type Database,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { storageFailure } from "../src/Runtime.js"
import { entity } from "../src/Transport.js"
import { losing } from "./losing.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Ring = Schema.TaggedStruct("Ring", {})
const Rung = Schema.TaggedStruct("Rung", {})
const Finish = Activity.make("Finish", { success: Schema.Void })
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const pens = Pen.toLayer(
  Pen.of({
    acquire: () => Effect.succeed("pen"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
const rules = Rules.of<typeof Notebook>()
class Notebook extends State.Atomic<Notebook>()("Notebook", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on, invoke, provide }) => [
    provide(Pen),
    on(Note).update(Notebook, ({ state, event }) => ({ log: state.log + event.text.at(-1) })),
    invoke(Finish),
    on(Finish.Done)
      .update(Notebook, ({ state }) => ({ log: state.log + "!" }))
      .emit(Rung),
    on(Ring)
      .update(Notebook, ({ state }) => ({ log: state.log + "*" }))
      .emit(Rung),
  ])
}
const notebook = Statechart.make(Notebook, { accepts: [Note, Ring] })
const id = "one"

/** Each event starts a timer, whose binding runs in the middle of the step. */
const Bell = Timer.relative("Bell")
const Later = Bell.as("Later")
const hallRules = Rules.of<typeof Hall>()
class Hall extends State.Compound<Hall>()("Hall", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Even, Odd])
}
class Even extends State.Atomic<Even>()("Even") {
  static rules = hallRules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done),
    on(Note, Odd).update(Hall, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
class Odd extends State.Atomic<Odd>()("Odd") {
  static rules = hallRules(this, ({ arm, on }) => [
    arm(Later),
    on(Later.Done),
    on(Note, Even).update(Hall, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Note] })

/** Everything that is logged above Info. */
const logging = (logs: string[]) =>
  Logger.layer([
    Logger.make(({ cause, fiber, logLevel, message }) => {
      const at = JSON.stringify(fiber.getRef(References.CurrentLogAnnotations))
      if (logLevel === "Warn" || logLevel === "Error")
        logs.push(message + " " + Cause.pretty(cause) + " " + at)
    }),
  ])
/** A runner that closes soon, and everything it logs above Info. */
const runner = (
  prefix: string,
  logs: string[],
  file?: string,
  port?: number,
  scan?: number,
  alone = false,
) =>
  layerSingle({
    clusterPrefix: prefix + "_c",
    ...(scan && { recoveryIntervalMillis: scan }),
    // Runners that share a database also wake each other after a send. A
    // prepared statement would reach the server without its text.
    ...(port && !alone && { runnerStorage: "sql" }),
    shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
  }).pipe(
    Layer.provideMerge(
      port
        ? StatechartStorage.layerPostgres({ ...pgConfig(), port, prepare: false }, { prefix })
        : database({ prefix }, file),
    ),
    Layer.provideMerge(logging(logs)),
  )

/** A server with one machine. */
const open = <A, E>(
  prefix: string,
  body: (server: {
    readonly db: Database
    readonly logs: string[]
    readonly finish: Effect.Effect<unknown>
    /** Make the machine look for owed work. */
    readonly wake: Effect.Effect<void, Engine.ResolveError>
    /** Return at once, as soon as the event is stored. */
    readonly post: (text: string, messageId?: string) => Effect.Effect<void, Engine.SendError>
    /** Post an event whose step also stores a message for the machine itself. */
    readonly ring: Effect.Effect<void, Engine.SendError>
    /** Let the handler of that step's message fail, which parks the machine. */
    readonly break: Effect.Effect<void>
    readonly send: (text: string) => Effect.Effect<Engine.SendAck, Engine.SendError>
    readonly log: Effect.Effect<string, Engine.SnapshotError>
    readonly parked: Effect.Effect<number>
  }) => Effect.Effect<A, E>,
  file?: string,
) => {
  const logs: string[] = []
  let broken = false
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const started = yield* Deferred.make<void>()
    const finished = yield* Deferred.make<void>()
    yield* notebook
      .register({
        emits: { Rung: () => Effect.void },
        activities: {
          Finish: () =>
            Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(finished)).pipe(
              Effect.andThen(() => (broken ? Effect.die("offline") : Effect.void)),
            ),
        },
      })
      .pipe(Effect.provide(pens))
    yield* engine.start(notebook.name, id)
    yield* Deferred.await(started)
    return yield* body({
      db,
      logs,
      finish: Deferred.succeed(finished, undefined),
      wake: (yield* Mailbox).wake({ chartName: notebook.name, instanceId: id }),
      post: (text, messageId) =>
        engine.send(notebook.name, id, Note.make({ text }), {
          discard: true,
          ...(messageId && { messageId }),
        }),
      ring: engine.send(notebook.name, id, Ring.make({}), { discard: true }),
      break: Effect.sync(() => {
        broken = true
      }),
      send: (text) => engine.send(notebook.name, id, Note.make({ text })),
      log: Effect.map(
        engine.snapshot(notebook.name, id),
        (frame) => Option.getOrThrow(frame.at(Notebook)).log,
      ),
      parked: Effect.map(ops.listParked(notebook.name), (rows) => rows.length).pipe(Effect.orDie),
    })
  }).pipe(Effect.provide(runner(prefix, logs, file)))
}
const until = <A, E>(read: Effect.Effect<A, E>, done: (value: A) => boolean, seconds = 6) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout(Duration.seconds(seconds)),
  )
const logged = (logs: string[], message: string, seconds?: number) =>
  until(
    Effect.sync(() => logs.join()),
    (text) => text.includes(message),
    seconds,
  )
/** Move the test clock by `millis` again and again. A connection must open
 * within one `pause`, because the clock times it out. */
const tick = (millis: number, pause = 5) =>
  Effect.forkChild(
    Effect.forever(Effect.andThen(TestClock.adjust(millis), TestClock.withLive(Effect.sleep(pause)))),
  )
/** Wait until the machine has answered everything that is stored for it. */
const idle = ({ sql, prefix }: Database) =>
  until(
    sql`SELECT 1 FROM ${sql(prefix + "_c_messages")} WHERE processed=false`,
    (rows) => rows.length === 0,
  )
/** What a log entry says about the event that is lost. */
const naming = (chartName: string, instanceId: string, event: string) =>
  expect.stringContaining(JSON.stringify({ chartName, instanceId, event }))
const waiting = (logs: string[]) => logged(logs, "Waiting for the database")
const restarting = (logs: string[]) => logged(logs, "Defect in entity, restarting")

/** Refuse every step as a real server does until `heal`, or every step that
 * saves a result, every reply, or every message that a machine stores for
 * itself. */
const failing = (
  db: Database,
  code: string,
  times = 1e9,
  what: "steps" | "results" | "replies" | "messages" = "steps",
) => {
  const { sql } = db
  const [table, which] = {
    steps: [db.table("steps"), ""],
    results: [db.table("steps"), `WHEN (NEW.event_json LIKE '%"Outcome"%')`],
    replies: [sql(db.prefix + "_c_replies"), ""],
    messages: [sql(db.prefix + "_c_messages"), "WHEN (NEW.tag = 'Perform')"],
  }[what] as [ReturnType<typeof db.table>, string]
  const when = sql.literal(which)
  const trigger = sql("reject_" + what)
  if (!db.pg)
    return Effect.gen(function* () {
      yield* sql`DROP TRIGGER IF EXISTS ${trigger}`
      if (code !== "53100") {
        yield* sql`CREATE TRIGGER ${trigger} AFTER INSERT ON ${table} ${when} BEGIN SELECT RAISE(ABORT,'no'); END`
        return { heal: sql`DROP TRIGGER ${trigger}` }
      }
      // Leave room for the event itself, but not for what follows from it.
      yield* sql`CREATE TABLE IF NOT EXISTS ballast(data BLOB)`
      yield* sql`CREATE TRIGGER ${trigger} AFTER INSERT ON ${table} ${when} BEGIN INSERT INTO ballast VALUES(zeroblob(4000000)); END`
      const [size] = yield* sql<{ page_count: number }>`PRAGMA page_count`
      yield* sql`PRAGMA max_page_count = ${sql.literal(String(size!.page_count + 100))}`
      return { heal: sql`PRAGMA max_page_count = 1000000` }
    })
  const name = db.prefix + "_fail_" + what
  const act =
    code === "cut"
      ? "PERFORM pg_terminate_backend(pg_backend_pid());"
      : `RAISE EXCEPTION 'injected' USING ERRCODE='${code}';`
  return Effect.gen(function* () {
    yield* sql`CREATE SEQUENCE IF NOT EXISTS ${sql(name + "_n")}`
    yield* sql`CREATE OR REPLACE FUNCTION ${sql(name)}() RETURNS trigger AS ${sql.literal(
      `$$ BEGIN IF nextval('${name}_n') <= ${times} THEN ${act} END IF; RETURN NEW; END $$`,
    )} LANGUAGE plpgsql`
    yield* sql`CREATE TRIGGER ${trigger} AFTER INSERT ON ${table} FOR EACH ROW ${when} EXECUTE FUNCTION ${sql(name)}()`
    return { heal: sql`DROP TRIGGER ${trigger} ON ${table}` }
  })
}
/** Change how the machine's own transactions run. */
const intercept = (
  db: Database,
  around: <A, E, R>(
    body: Effect.Effect<A, E, R>,
    run: Database["sql"]["withTransaction"],
  ) => Effect.Effect<A, E | SqlError.SqlError, R>,
) => {
  const client: { -readonly [K in keyof typeof db.sql]: (typeof db.sql)[K] } = db.sql
  const { withTransaction } = client
  client.withTransaction = (body) =>
    Effect.flatMap(Effect.serviceOption(Entity.CurrentAddress), (address) =>
      address._tag === "None" ? withTransaction(body) : around(body, withTransaction),
    )
  return client
}
const fault = (reason: "ConnectionError" | "AuthenticationError" | "StatementTimeoutError") =>
  new SqlError.SqlError({
    reason: new SqlError[reason]({ cause: new Error("gone"), message: "gone", operation: "test" }),
  })
const gone = fault("ConnectionError")
/** Lose the connection before a transaction begins. */
const refusing = (db: Database, times: number, error = gone) => {
  const broken = { left: times }
  intercept(db, (body, run) =>
    Effect.andThen(
      Effect.suspend(() => (broken.left && broken.left-- ? Effect.fail(error) : Effect.void)),
      run(body),
    ),
  )
  return broken
}
/** End this transaction's connection from another one. The client learns of it
 * before it sends the next statement. */
const cut = ({ sql }: Database) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`
    yield* Effect.contextWith((context: Context.Context<never>) =>
      Effect.setContext(
        sql`SELECT pg_terminate_backend(${row!.pid})`,
        Context.omit(sql.transactionService)(context),
      ),
    )
    yield* Effect.sleep("100 millis")
  }).pipe(Effect.orDie)
/** Lose the answer to the first commit that saves another step, and with it
 * everything that waits for that commit. */
const unconfirmed = (db: Database) =>
  Effect.gen(function* () {
    const steps = Effect.map(db.sql`SELECT 1 FROM ${db.table("steps")}`, (rows) => rows.length)
    const before = yield* steps
    const lost = yield* Deferred.make<void>()
    let armed = true
    let later: Effect.Effect<unknown>[] = []
    const client = intercept(db, (body, run) =>
      Effect.gen(function* () {
        const result = yield* run(body)
        const waiting = later
        later = []
        if (armed && (yield* steps) > before) {
          armed = false
          yield* Deferred.succeed(lost, undefined)
          return yield* gone
        }
        yield* Effect.all(waiting, { discard: true })
        return result
      }),
    )
    const { afterCommit } = client
    client.afterCommit = (effect) =>
      Effect.contextWith((context) =>
        armed && Option.isSome(Context.getOption(context, Entity.CurrentAddress))
          ? Effect.sync(() => {
              later.push(Effect.provideContext(effect, context))
            })
          : afterCommit(effect),
      )
    return { lost: Deferred.await(lost) }
  })

/** Mark only the chosen SQL in this Effect. The pool can use a different
 * connection to notify other runners, and unrelated sends can also wake them. */
const marker = "/* lose this reply */"
const mark = (matches: (query: string, params: readonly unknown[]) => boolean) =>
  Effect.provideService(Statement.CurrentTransformer, (statement, sql) =>
    Effect.succeed(matches(...statement.compile()) ? sql`${sql.literal(marker)} ${statement}` : statement),
  )

for (const name of ["it is stored", "other runners are told of it"] as const)
  for (const discard of [true, false])
    it.runIf(postgres)(
      `runs ${discard ? "a discarded" : "an awaited"} send once when the connection drops as ` + name,
      () =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const wire = yield* losing
              const store = name === "it is stored"
              const prefix = `unsure_${store ? 1 : 2}_${discard ? 1 : 0}`
              yield* Effect.gen(function* () {
                const engine = yield* Engine.StatechartEngine
                yield* hall.register({ timers: { Bell: () => 3600000 } })
                yield* engine.start(hall.name, id)
                const note = Note.make({ text: "a" })
                const send = discard
                  ? engine.send(hall.name, id, note, { discard })
                  : engine.send(hall.name, id, note)
                wire.statement = marker
                yield* Effect.asVoid(send).pipe(
                  mark((query, params) =>
                    store
                      ? query.includes(`INSERT INTO "${prefix}_c_messages"`) && params.includes("Apply")
                      : query.includes("pg_notify") && params.includes(prefix + "_c_wake"),
                  ),
                )
                expect(wire.cuts).toBe(1)
                yield* engine.send(hall.name, id, Note.make({ text: "b" }))
                const log = Effect.map(
                  engine.snapshot(hall.name, id),
                  (frame) => Option.getOrThrow(frame.at(Hall)).log,
                )
                expect(yield* log).toBe("ab")
              }).pipe(Effect.provide(runner(prefix, [], undefined, wire.port)))
            }),
          ),
        ),
      15000,
    )

it.runIf(postgres)(
  "closes a runner whose event waits when the database stops answering",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const wire = yield* losing
          const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
          const withheld = yield* Deferred.make<void>()
          wire.lose = () => {
            wire.silent = true
            Deferred.doneUnsafe(withheld, Effect.void)
          }
          const logs: string[] = []
          const context = yield* runner("close_silent", logs, undefined, wire.port, undefined, true).pipe(
            Layer.buildWithScope(scope),
            mark(
              (query, params) =>
                query.includes('INSERT INTO "close_silent_steps"') &&
                params.includes(JSON.stringify(Note.make({ text: "a" }))),
            ),
          )
          yield* Effect.gen(function* () {
            const { db } = yield* driverStorage
            const engine = yield* Engine.StatechartEngine
            yield* hall.register({ timers: { Bell: () => 3600000 } })
            yield* engine.start(hall.name, id)
            yield* failing(db, "53100")
            yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
            yield* waiting(logs)
          }).pipe(Effect.provideContext(context))
          // The failed attempt has logged its retry. Withhold the server's
          // answer to that same Note's next step, then close with it in flight.
          wire.statement = marker
          yield* Deferred.await(withheld).pipe(Effect.timeout("8 seconds"))
          // Cluster itself needs 15 seconds when nothing waits.
          yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("25 seconds"))
          expect(yield* Context.get(context, Sharding.Sharding).isShutdown).toBe(true)
        }),
      ),
    ),
  45000,
)

it.live("says that the database failed when it could not store a send", () =>
  open("unstored", ({ db, post, send, log }) =>
    Effect.gen(function* () {
      const { sql } = db
      const messages = sql(db.prefix + "_c_messages")
      yield* sql`ALTER TABLE ${messages} RENAME TO ${sql("messages_away")}`
      const unsure = { _tag: "StorageError", phase: "Unknown" }
      expect(yield* Effect.flip(post("a"))).toMatchObject(unsure)
      expect(yield* Effect.flip(send("a"))).toMatchObject(unsure)
      yield* sql`ALTER TABLE ${sql("messages_away")} RENAME TO ${messages}`
      yield* send("b")
      expect(yield* log).toBe("b")
    }),
  ),
)

for (const [name, code, times] of [
  ["stays locked for all five attempts", "55P03", 7],
  ["needs too long", "57014", 2],
  ["conflicts with others for all five attempts", "40001", 7],
  ["is on a read-only server", "25006", 2],
  ["has lost a permission", "42501", 2],
  ["loses its connection", "cut", 1],
] as const)
  it.runIf(postgres)(
    "keeps an accepted send, in order, when its machine " + name,
    () =>
      Effect.runPromise(
        open("kept_" + code.toLowerCase(), ({ db, post, send, log }) =>
          Effect.gen(function* () {
            yield* failing(db, code, times)
            yield* post("a")
            // It waits behind the first one, so it must see it.
            yield* send("b")
            expect(yield* log).toBe("ab")
          }),
        ),
      ),
    12000,
  )

for (const moment of ["before its step reads the machine", "while its step runs a timer binding"])
  it.runIf(postgres)("keeps an accepted send when the server ends the connection " + moment, () => {
    const early = moment.startsWith("before")
    return Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        let armed = false
        const once = Effect.suspend(() => {
          if (!armed) return Effect.void
          armed = false
          return cut(db)
        })
        yield* hall.register({ timers: { Bell: () => Effect.as(early ? Effect.void : once, 3600000) } })
        yield* engine.start(hall.name, id)
        if (early) intercept(db, (body, run) => run(Effect.andThen(once, body)))
        armed = true
        yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
        yield* engine.send(hall.name, id, Note.make({ text: "b" }))
        const frame = yield* engine.snapshot(hall.name, id)
        expect(armed).toBe(false)
        expect(Option.getOrThrow(frame.at(Hall)).log).toBe("ab")
      }).pipe(Effect.provide(runner(early ? "cut_early" : "cut_binding", []))),
    )
  })

class Unpriced extends Schema.TaggedError<Unpriced, { readonly brand: unique symbol }>()("Unpriced", {
  cause: Schema.Defect(),
}) {}
it.live("keeps an accepted send when a timer binding wraps the database's error", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    let broken = false
    const price = Effect.suspend(() => {
      if (!broken) return Effect.succeed(3600000)
      broken = false
      return Effect.fail(new Unpriced({ cause: gone }))
    })
    yield* hall.register({ timers: { Bell: () => Effect.orDie(price) } })
    yield* engine.start(hall.name, id)
    broken = true
    yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
    yield* engine.send(hall.name, id, Note.make({ text: "b" }))
    const frame = yield* engine.snapshot(hall.name, id)
    expect(Option.getOrThrow(frame.at(Hall)).log).toBe("ab")
    expect(logs.join()).toMatch(/Waiting for the database/)
  }).pipe(Effect.provide(runner("kept_wrapped", logs)))
})

it.live(
  "drops and reports an accepted send whose timer binding always meets a bad value",
  () => {
    const logs: string[] = []
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      let broken = false
      let tries = 0
      const read = Effect.suspend(() => {
        if (!broken) return Effect.void
        tries++
        return Effect.asVoid(db.sql`SELECT ${db.sql.literal(db.pg ? "'{'::jsonb" : "json('{')")}`)
      })
      yield* hall.register({ timers: { Bell: () => Effect.orDie(Effect.as(read, 3600000)) } })
      yield* engine.start(hall.name, id)
      broken = true
      yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
      const clock = yield* tick(5000, 20)
      const over = () => /Dropped|Gave up/.test(logs.join())
      // A busy computer may need long for all tries, but no single one takes 6 seconds.
      while (!over() && tries <= 100) {
        const before = tries
        yield* TestClock.withLive(
          until(
            Effect.sync(() => over() || tries > before),
            (moved) => moved,
          ),
        )
      }
      yield* Fiber.interrupt(clock)
      // SQLite does not say that it refuses the data, so the runner tries again.
      expect(tries).toBe(db.pg ? 1 : 100)
      broken = false
      yield* engine.send(hall.name, id, Note.make({ text: "b" }))
      const frame = yield* engine.snapshot(hall.name, id)
      expect(Option.getOrThrow(frame.at(Hall)).log).toBe("b")
    }).pipe(Effect.provide(Layer.provideMerge(runner("never_value", logs), TestClock.layer())))
  },
  120000,
)

it.live(
  "stores few wake-ups for a machine that waits",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const { sql } = db
      let broken = false
      const read = Effect.suspend(() =>
        broken ? Effect.asVoid(sql`SELECT * FROM no_such_table`) : Effect.void,
      )
      // The timer is due while its machine waits.
      yield* hall.register({ timers: { Bell: () => Effect.orDie(Effect.as(read, 500)) } })
      yield* engine.start(hall.name, id)
      broken = true
      yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
      yield* Effect.sleep("4 seconds")
      const stored =
        yield* sql`SELECT 1 FROM ${sql(db.prefix + "_c_messages")} WHERE NOT processed AND tag='Perform'`
      expect(stored.length).toBeGreaterThan(0)
      expect(stored.length).toBeLessThan(10)
      broken = false
      yield* engine.send(hall.name, id, Note.make({ text: "b" }))
      const frame = yield* engine.snapshot(hall.name, id)
      expect(Option.getOrThrow(frame.at(Hall)).log).toBe("ab")
    }).pipe(Effect.provide(runner("few_wakes", [], undefined, undefined, 50))),
  15000,
)

it.runIf(postgres)("keeps an accepted send when a newer release adds a column", () =>
  Effect.runPromise(
    open("kept_column", ({ db, post, send, log }) =>
      Effect.gen(function* () {
        // Let the connections prepare their statements first.
        for (let i = 0; i < 20; i++) yield* send(".")
        yield* db.sql`ALTER TABLE ${db.table("heads")} ADD COLUMN added integer`
        yield* post("a")
        yield* Effect.sleep("500 millis")
        // An awaited send reports its failure, so its caller tries again.
        yield* Effect.retry(send("b"), { times: 10 })
        expect((yield* log).replaceAll(".", "")).toBe("ab")
      }),
    ),
  ),
)

it.live("keeps an accepted send while a table is missing, and says which one", () =>
  open("kept_table", ({ db, logs, post, send, log }) =>
    Effect.gen(function* () {
      const { sql } = db
      const steps = db.table("steps")
      yield* sql`ALTER TABLE ${steps} RENAME TO ${sql("steps_away")}`
      yield* post("a")
      yield* waiting(logs)
      expect(logs.join()).toMatch(/kept_table_steps/)
      yield* sql`ALTER TABLE ${sql("steps_away")} RENAME TO ${steps}`
      yield* send("b")
      expect(yield* log).toBe("ab")
    }),
  ),
)

for (const [name, prefix, faults] of [
  ["when its login is refused for a long time", "kept_login", [["AuthenticationError", 150]]],
  [
    "when one step is slow after a long outage",
    "kept_outage",
    [
      ["StatementTimeoutError", 1],
      ["ConnectionError", 150],
    ],
  ],
] as const)
  it.live(
    "keeps an accepted send " + name,
    () =>
      open(prefix, ({ db, logs, post, send, log }) =>
        Effect.gen(function* () {
          // The last one is met first.
          const broken = faults.map(([reason, times]) => refusing(db, times, fault(reason)))
          yield* post("a")
          const fast = yield* tick(5000)
          yield* TestClock.withLive(
            until(
              Effect.sync(() => broken.every(({ left }) => !left)),
              (done) => done,
              20,
            ),
          )
          yield* Fiber.interrupt(fast)
          // End the last pause. Then keep close to real time, because the clock
          // also times out connections.
          yield* TestClock.adjust(5000)
          yield* tick(5)
          yield* send("b")
          expect(yield* log).toBe("ab")
          expect(logs.join()).not.toMatch(/Gave up|Dropped/)
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    25000,
  )

it.live(
  "keeps an accepted send while the disk is full",
  () =>
    open("kept_full", ({ db, logs, post, send, log }) =>
      Effect.gen(function* () {
        const { heal } = yield* failing(db, "53100")
        yield* post("a")
        yield* waiting(logs)
        yield* heal
        yield* send("b")
        expect(yield* log).toBe("ab")
      }),
    ),
  12000,
)

it.live("keeps work whose own follow-up message cannot be stored", () =>
  open("kept_follow", ({ db, logs, ring, finish, log, parked }) =>
    Effect.gen(function* () {
      const { heal } = yield* failing(db, "53100", 1e9, "messages")
      yield* ring
      yield* waiting(logs)
      yield* heal
      yield* until(log, (text) => text === "*")
      const again = yield* failing(db, "53100", 1e9, "messages")
      yield* finish
      yield* Effect.sleep("1 second")
      yield* again.heal
      yield* until(log, (text) => text === "*!")
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live(
  "leaves an accepted send for the next server when this one stops while it waits",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-accepted-"))),
      (dir) =>
        Effect.gen(function* () {
          const file = join(dir, "accepted.sqlite")
          yield* open(
            "kept_stop",
            ({ db, logs, finish, post }) =>
              Effect.gen(function* () {
                yield* failing(db, "53100", 4)
                yield* post("a")
                yield* waiting(logs)
                // Its Activity is waiting to report as well.
                yield* finish
                yield* Effect.sleep("200 millis")
              }),
            file,
          )
          yield* open(
            "kept_stop",
            ({ send, log }) =>
              Effect.gen(function* () {
                yield* send("b")
                expect(yield* log).toBe("ab")
              }),
            file,
          )
        }),
      (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
    ),
  20000,
)

it.runIf(postgres)("keeps an accepted send when something its machine reads stays locked", () =>
  Effect.runPromise(
    open("kept_read", ({ db, logs, wake, post, send, log }) =>
      Effect.gen(function* () {
        const held = yield* Deferred.make<void>()
        const lock = db.sql.withTransaction(
          Effect.gen(function* () {
            yield* db.sql`SELECT 1 FROM ${db.table("provider_ledgers")} FOR UPDATE`
            yield* Deferred.succeed(held, undefined)
            // Longer than all five attempts.
            yield* Effect.sleep("2 seconds")
          }),
        )
        yield* Effect.forkChild(lock)
        yield* Deferred.await(held)
        // The machine restarts too, in the middle of a try.
        refusing(db, 1)
        yield* wake
        yield* restarting(logs)
        yield* post("a")
        yield* Effect.sleep("1800 millis")
        yield* send("b")
        expect(yield* log).toBe("ab")
      }),
    ),
  ),
)

it.live("applies an accepted send once when its commit is not confirmed", () =>
  open("kept_once", ({ db, post, send, log }) =>
    Effect.gen(function* () {
      const { lost } = yield* unconfirmed(db)
      yield* post("a")
      yield* lost
      yield* send("b")
      expect(yield* log).toBe("ab")
    }),
  ),
)

it.live("goes on with a restarted Activity when its new start is not confirmed", () =>
  open("kept_begin_twice", ({ db, logs, wake, finish, log }) =>
    Effect.gen(function* () {
      const { lost } = yield* unconfirmed(db)
      refusing(db, 1)
      yield* wake
      yield* restarting(logs)
      yield* lost
      yield* finish
      yield* until(log, (text) => text === "!")
    }),
  ),
)

it.live("applies an Activity's result once when its commit is not confirmed", () =>
  open("kept_result", ({ db, finish, send, log, parked }) =>
    Effect.gen(function* () {
      const { lost } = yield* unconfirmed(db)
      yield* finish
      yield* lost
      yield* send("b")
      expect(yield* log).toBe("!b")
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live("keeps stored commands when their transaction cannot begin", () =>
  open("kept_begin", ({ db, finish, post, send, log, parked }) =>
    Effect.gen(function* () {
      refusing(db, 3)
      yield* post("a")
      yield* send("b")
      expect(yield* log).toBe("ab")
      // The machine's own work takes the same path. A lost connection is not
      // a reason to park it.
      refusing(db, 3)
      yield* finish
      yield* until(log, (text) => text === "ab!")
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live("keeps an accepted send when its machine restarts between two tries", () =>
  open("kept_between", ({ db, logs, wake, post, send, log }) =>
    Effect.gen(function* () {
      const { heal } = yield* failing(db, "53100")
      // The machine cannot look for owed work, so it restarts soon.
      refusing(db, 1)
      yield* wake
      yield* restarting(logs)
      yield* post("a")
      yield* waiting(logs)
      yield* Effect.sleep("1 second")
      yield* heal
      yield* send("b")
      expect(yield* log).toBe("ab")
    }),
  ),
)

it.live("keeps an accepted send when its machine restarts while an Activity reports", () =>
  open("kept_both", ({ db, logs, wake, finish, post, send, log, parked }) =>
    Effect.gen(function* () {
      const { heal } = yield* failing(db, "53100")
      refusing(db, 1)
      yield* wake
      yield* restarting(logs)
      yield* post("a")
      yield* waiting(logs)
      // The result waits behind the event, and the restart ends both waits.
      yield* finish
      yield* Effect.sleep("1 second")
      yield* heal
      yield* send("b")
      const text = yield* until(log, (text) => text.includes("!"))
      expect(text.replace("!", "")).toBe("ab")
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live("keeps an Activity's result when the database fails and then stays away", () =>
  open("kept_away", ({ db, finish, log, parked }) =>
    Effect.gen(function* () {
      const steps = yield* failing(db, "53100")
      // Nothing can tell the Activity that its result was not saved either.
      const replies = yield* failing(db, "53100", 1e9, "replies")
      yield* finish
      // Longer than Cluster tries to store a reply.
      yield* Effect.sleep("2500 millis")
      yield* steps.heal
      yield* replies.heal
      yield* until(log, (text) => text === "!", 8)
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live("tells the caller that its send failed once the answer can be stored", () =>
  open("told_late", ({ db, send, log }) =>
    Effect.gen(function* () {
      // A wake-up whose own reply cannot be stored would hold up the send.
      yield* idle(db)
      const steps = yield* failing(db, "22P05")
      const replies = yield* failing(db, "53100", 1e9, "replies")
      const told = yield* Effect.forkChild(Effect.flip(send("a")))
      yield* Effect.sleep("2500 millis")
      yield* steps.heal
      yield* replies.heal
      expect(yield* Effect.timeout(Fiber.join(told), "8 seconds")).toMatchObject({
        _tag: "StorageError",
        phase: "BeforeCommit",
      })
      yield* send("b")
      expect(yield* log).toBe("b")
    }),
  ),
)

it.runIf(postgres)("answers others while an Activity's result always needs too long", () =>
  Effect.runPromise(
    open("slow_result", ({ db, finish, send, log, parked }) =>
      Effect.gen(function* () {
        const { heal } = yield* failing(db, "57014", 1e9, "results")
        yield* finish
        yield* Effect.sleep("500 millis")
        yield* Effect.timeout(send("a"), "2 seconds")
        yield* heal
        yield* until(log, (text) => text === "a!")
        expect(yield* parked).toBe(0)
      }),
    ),
  ),
)

it.live("restarts a machine whose Activity is reporting its result", () =>
  open("kept_restart", ({ db, logs, wake, finish, log, parked }) =>
    Effect.gen(function* () {
      const broken = refusing(db, Infinity)
      yield* wake
      yield* restarting(logs)
      yield* finish
      yield* Effect.sleep("1 second")
      broken.left = 0
      yield* until(log, (text) => text === "!")
      expect(yield* parked).toBe(0)
    }),
  ),
)

it.live("drops and reports an accepted send that can never be saved", () =>
  open("kept_never", ({ db, logs, post, send, log }) =>
    Effect.gen(function* () {
      const { heal } = yield* failing(db, "22P05")
      yield* post("private")
      yield* logged(logs, "Dropped an accepted command")
      expect(logs).toEqual([naming("Notebook", id, "Note")])
      expect(logs.join()).not.toContain("private")
      yield* heal
      yield* send("b")
      expect(yield* log).toBe("b")
      expect(logs.filter((line) => line.includes("Waiting"))).toEqual([])
    }),
  ),
)

it.live("refuses to accept a send for a parked machine", () =>
  open("refused_parked", (server) =>
    Effect.gen(function* () {
      yield* server.break
      yield* server.finish
      yield* until(server.parked, (count) => count === 1)
      expect(yield* Effect.flip(server.post("a"))).toMatchObject({ _tag: "InstanceParked" })
    }),
  ),
)

class Begun extends State.Atomic<Begun>()("Begun", { log: Schema.String }) {
  static rules = Rules.of<typeof Begun>()(this, ({ on }) => [on(Ring)])
}
const begun = Statechart.make(Begun, {
  accepts: [Ring],
  input: Schema.String,
  init: ({ input }) => [new Begun({ log: input })],
})
it.live("reports an accepted send that its machine does not take", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* hall.register({ timers: { Bell: () => 3600000 } })
    yield* begun.register()
    yield* engine.send(begun.name, "never", Ring.make({}), { discard: true })
    yield* logged(logs, "Dropped an accepted command,NotStarted")
    yield* engine.start(hall.name, id)
    const post = (text: string) =>
      engine.send(hall.name, id, Note.make({ text }), { discard: true, messageId: "same" })
    yield* post("a")
    yield* post("b")
    yield* logged(logs, "Dropped an accepted command,Conflict")
    expect(logs).toEqual([naming("Begun", "never", "Ring"), naming("Hall", id, "Note")])
    expect(logs.join()).not.toContain("same")
  }).pipe(Effect.provide(runner("not_taken", logs)))
})

/** Its key is part of its data. */
class Call extends Schema.TaggedClass<Call, { readonly brand: unique symbol }>()("Call", {
  phone: Schema.String,
  text: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.phone
  }
}
class Phone extends State.Atomic<Phone>()("Phone") {
  static rules = Rules.of<typeof Phone>()(this, ({ on }) => [on(Call)])
}
const phone = Statechart.make(Phone, { accepts: [Call] })
it.live("does not log an ID that comes from the data of an accepted send", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* phone.register()
    yield* engine.start(phone.name, id)
    const { send } = (yield* phone.client)(Statechart.id(id))
    for (const text of ["a", "b"]) yield* send.Call({ phone: "555-1", text }, { discard: true })
    yield* logged(logs, "Dropped an accepted command,Conflict")
    expect(logs).toEqual([naming("Phone", id, "Call")])
    expect(logs.join()).not.toContain("555")
  }).pipe(Effect.provide(runner("own_key", logs)))
})

it.live("reports a dropped send once when its answer cannot be stored at first", () => {
  const logs: string[] = []
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    yield* begun.register()
    const { heal } = yield* failing(db, "53100", 1e9, "replies")
    yield* engine.send(begun.name, "never", Ring.make({}), { discard: true })
    yield* waiting(logs)
    yield* Effect.sleep("1 second")
    yield* heal
    yield* idle(db)
    expect(logs.filter((line) => line.includes("Dropped an accepted command"))).toHaveLength(1)
  }).pipe(Effect.provide(runner("dropped_once", logs)))
})

it.runIf(postgres)(
  "reports a dropped send once when the connection drops as its failure is saved",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const logs: string[] = []
          const wire = yield* losing
          let requestId: unknown
          yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const { db } = yield* driverStorage
            yield* hall.register({ timers: { Bell: () => 3600000 } })
            yield* engine.start(hall.name, id)
            const { heal } = yield* failing(db, "22P05")
            wire.text = marker
            yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
            yield* logged(logs, "Dropped an accepted command")
            expect(wire.cuts).toBe(1)
            yield* heal
            // The machine goes on, and does not repeat the lost one.
            yield* engine.send(hall.name, id, Note.make({ text: "b" }))
            const frame = yield* engine.snapshot(hall.name, id)
            expect(Option.getOrThrow(frame.at(Hall)).log).toBe("b")
            expect(logs.filter((line) => line.includes("Dropped"))).toEqual([naming("Hall", id, "Note")])
          }).pipe(
            Effect.provide(runner("dropped_unsure", logs, undefined, wire.port)),
            mark((query, params) => {
              // Only the transaction saving the failure for this Apply may lose COMMIT.
              if (
                query.includes('INSERT INTO "dropped_unsure_c_messages"') &&
                params.includes("Apply") &&
                params.includes("Statechart/Hall") &&
                params.includes(id) &&
                params.some((param) => typeof param === "string" && param.includes("Note"))
              )
                requestId = params[0]
              return (
                requestId !== undefined &&
                query.includes('INSERT INTO "dropped_unsure_c_replies"') &&
                params.includes(requestId) &&
                params.some((param) => typeof param === "string" && param.includes('"Failure"'))
              )
            }),
          )
        }),
      ),
    ),
  15000,
)

// A server that was asleep does not know at first that another one has its
// machines. That one handles the event, or has done so already.
for (const moved of [true, false])
  it.live(
    `${moved ? "does not report" : "reports"} a send as dropped when its machine ${moved ? "belongs to another server" : "refuses the only server"}`,
    () => {
      const logs: string[] = []
      const prefix = "dropped_" + (moved ? "moved" : "stale")
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { db } = yield* driverStorage
        const { sql } = db
        const locks = sql(prefix + "_c_locks")
        yield* hall.register({ timers: { Bell: () => 3600000 } })
        yield* engine.start(hall.name, id)
        const messages = sql(prefix + "_c_messages")
        yield* until(
          sql`SELECT 1 FROM ${messages} WHERE processed=false AND tag IN ('Apply','Perform')`,
          (rows) => rows.length === 0,
        )
        yield* sql`UPDATE ${db.table("heads")} SET epoch=epoch+1`
        if (moved) yield* sql`UPDATE ${locks} SET address='other:34431'`
        yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
        if (moved) yield* Effect.sleep("1 second")
        else yield* logged(logs, "Dropped an accepted command")
        const saved = yield* sql<{ open: number }>`SELECT CAST(COUNT(*) AS INTEGER) AS open
        FROM ${messages} WHERE kind=0 AND tag='Apply' AND last_reply_id IS NULL`
        expect(saved).toEqual([{ open: moved ? 1 : 0 }])
        const dropped = logs.filter((line) => line.includes("Dropped an accepted command"))
        expect(dropped).toEqual(moved ? [] : [naming("Hall", id, "Note")])
      }).pipe(
        Effect.provide(
          layerSingle({
            clusterPrefix: prefix + "_c",
            runnerStorage: "sql",
            recoveryIntervalMillis: 3600000,
            shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
          }).pipe(Layer.provideMerge(database({ prefix })), Layer.provideMerge(logging(logs))),
        ),
      )
    },
  )

// Its first event is not lost, because another server has its machine. So nobody
// has told yet what the database said, and nobody else will.
it.live("reports a request that fails with the same error object as an earlier send", () => {
  const logs: string[] = []
  const prefix = "dropped_same"
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    // @effect-diagnostics-next-line unstableApiUsage:off
    const reason = new SqlError.UnknownError({ cause: new Error("bad index") })
    // This is how a migration refuses. The app keeps its error.
    const kept = transactionFailure(
      { chartName: "Other", instanceId: "x" },
      Cause.fail(new SqlError.SqlError({ reason })),
    )
    let failed = 0
    const read = Effect.suspend(() => (failed++, Effect.die(kept)))
    let broken = false
    yield* hall.register({
      timers: { Bell: () => Effect.suspend(() => (broken ? read : Effect.succeed(3600000))) },
    })
    yield* engine.start(hall.name, id)
    yield* engine.start(hall.name, "two")
    yield* until(
      db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
        WHERE processed=false AND tag IN ('Apply','Perform')`,
      (rows) => rows.length === 0,
    )
    broken = true
    yield* db.sql`UPDATE ${db.sql(prefix + "_c_locks")} SET address='other:34431'`
    yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
    yield* until(
      Effect.sync(() => failed),
      (count) => count > 0,
    )
    yield* Effect.sleep(300)
    expect(logs).toEqual([])
    // A caller on another server waits for this one.
    const client = yield* (yield* Sharding.Sharding).makeClient(entity(hall.name))
    const body = JSON.stringify({ kind: "Send", raw: Note.make({ text: "b" }) })
    yield* Effect.forkChild(client("two").Apply({ id: crypto.randomUUID(), body }))
    yield* logged(logs, "The database failed a request.")
    expect(logs).toEqual([expect.stringContaining("bad index")])
  }).pipe(
    Effect.provide(
      layerSingle({
        clusterPrefix: prefix + "_c",
        runnerStorage: "sql",
        recoveryIntervalMillis: 3600000,
        shardingConfig: { entityTerminationTimeout: Duration.millis(200) },
      }).pipe(Layer.provideMerge(database({ prefix })), Layer.provideMerge(logging(logs))),
    ),
  )
})

it.live("refuses a caller at once although an earlier send waits because of the same error", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    // The error of a request to another machine. The app keeps it.
    const kept = storageFailure({ chartName: "Other", instanceId: "x" }, Cause.fail(gone))
    let broken = false
    yield* hall.register({
      timers: { Bell: () => Effect.suspend(() => (broken ? Effect.die(kept) : Effect.succeed(3600000))) },
    })
    yield* engine.start(hall.name, id)
    yield* engine.start(hall.name, "two")
    broken = true
    yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
    yield* Effect.sleep("300 millis")
    const refused = yield* Effect.flip(engine.send(hall.name, "two", Note.make({ text: "b" }))).pipe(
      Effect.timeout("3 seconds"),
    )
    expect(refused).toMatchObject({ _tag: "StorageError", instanceId: "x" })
    broken = false
    // The earlier one still waits, and is not lost.
    yield* until(
      Effect.map(engine.snapshot(hall.name, id), (frame) => Option.getOrThrow(frame.at(Hall)).log),
      (text) => text === "a",
    )
  }).pipe(Effect.provide(runner("kept_error", []))),
)

it.live("does not keep the errors of earlier tries while a send goes on waiting", () =>
  Effect.gen(function* () {
    setFlagsFromString("--expose-gc")
    const collect = runInNewContext("gc") as () => void
    const engine = yield* Engine.StatechartEngine
    const errors: WeakRef<object>[] = []
    const waiting = yield* Deferred.make<void>()
    const back = yield* Deferred.make<void>()
    let broken = false
    yield* hall.register({
      timers: {
        Bell: () =>
          Effect.suspend(() => {
            if (!broken) return Effect.succeed(3600000)
            if (errors.length === 5)
              return Deferred.succeed(waiting, undefined).pipe(
                Effect.andThen(Deferred.await(back)),
                Effect.as(3600000),
              )
            const error = storageFailure({ chartName: "Other", instanceId: "x" }, Cause.fail(gone))!
            errors.push(new WeakRef(error))
            return Effect.die(error)
          }),
      },
    })
    yield* engine.start(hall.name, id)
    broken = true
    yield* engine.send(hall.name, id, Note.make({ text: "a" }), { discard: true })
    yield* Deferred.await(waiting).pipe(Effect.timeout("15 seconds"))
    for (let i = 0; i < 3; i++) {
      yield* Effect.sleep("20 millis")
      collect()
    }
    // The first and the last one may still be in use.
    expect(errors.slice(1, -1).map((error) => error.deref() === undefined)).toContain(true)
    yield* Deferred.succeed(back, undefined)
    yield* until(
      Effect.map(engine.snapshot(hall.name, id), (frame) => Option.getOrThrow(frame.at(Hall)).log),
      (text) => text === "a",
    )
  }).pipe(Effect.provide(runner("old_errors", []))),
)

it.runIf(postgres)("never applies a send whose caller was told that it failed", () =>
  Effect.runPromise(
    open("told", ({ db, send, log }) =>
      Effect.gen(function* () {
        yield* failing(db, "55P03", 5)
        expect(yield* Effect.flip(send("a"))).toMatchObject({
          _tag: "StorageError",
          operation: "SQL/LockTimeoutError",
          phase: "BeforeCommit",
        })
        yield* Effect.sleep(500)
        yield* send("b")
        expect(yield* log).toBe("b")
      }),
    ),
  ),
)

it.runIf(postgres)(
  "gives up, and says so, when an accepted send always needs too long",
  () =>
    Effect.runPromise(
      open("kept_slow", ({ db, logs, post, send, log }) =>
        Effect.gen(function* () {
          const { heal } = yield* failing(db, "57014")
          yield* post("a", "mine")
          const clock = yield* tick(5000, 40)
          yield* TestClock.withLive(logged(logs, "Gave up on a stored command after 1", 20))
          expect(logs.find((line) => line.startsWith("Gave up"))).toEqual(naming("Notebook", id, "Note"))
          expect(logs.join()).not.toContain("mine")
          yield* Fiber.interrupt(clock)
          yield* heal
          yield* send("b")
          expect(yield* log).toBe("b")
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    ),
  25000,
)

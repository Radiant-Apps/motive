import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Cause, Clock, Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { SqlError, Statement } from "effect/sql"
import { Activity, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { Purge, StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { journal } from "../../motive/test/author-errors.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { storageFailure } from "../src/Runtime.js"
import type { Runner } from "../src/Transport.js"
import * as Worker from "../src/Worker.js"

const Fetch = Activity.make("Fetch", { success: Schema.Void })
const Leave = Schema.TaggedStruct("Leave", {})
const Back = Schema.TaggedStruct("Back", {})
const rules = Rules.of<typeof Fetcher>()
class Fetcher extends State.Compound<Fetcher>()("Fetcher") {
  static states = States.make(() => [Busy, Idle])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Fetch), on(Fetch.Done, Idle), on(Leave, Idle)])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Back, Busy)])
}
const fetcher = Statechart.make(Fetcher, { accepts: [Leave, Back] })
const drop = Migration.make({
  from: fetcher,
  to: fetcher,
  migrationId: "drop",
  rejection: Schema.Never,
  migrate: (source) =>
    fetcher.restore({
      _tag: "Running",
      configuration: [new Fetcher(), new Idle()],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Fetch)))],
    }),
})

const ownerRules = Rules.of<typeof Owner>()
class Owner extends State.Compound<Owner>()("Owner") {
  static states = States.make(() => [With, Without])
}
class With extends State.Atomic<With>()("With") {
  static rules = ownerRules(this, ({ on, spawn }) => [spawn(fetcher), on(Leave, Without)])
}
class Without extends State.Atomic<Without>()("Without") {}
const owner = Statechart.make(Owner, { accepts: [Leave] })

const Told = Schema.TaggedStruct("Told", {})
class Teller extends State.Atomic<Teller>()("Teller") {
  static rules = Rules.of<typeof Teller>()(this, ({ entry }) => [entry().emit(Told)])
}
const teller = Statechart.make(Teller)

const Other = Activity.make("Other", { success: Schema.Void })
class Pair extends State.Atomic<Pair>()("Pair") {
  static rules = Rules.of<typeof Pair>()(this, ({ entry, invoke, on }) => [
    entry().emit(Told),
    invoke(Other),
    on(Other.Done),
  ])
}
const pair = Statechart.make(Pair)

const limit = 120_000
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("1 minute"),
    Effect.orDie,
  )
const host = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(database({ prefix })),
  )
/** The database refuses a change until the returned effect runs. */
const refuse = (name: string, table: string, change: string, when: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { sql } = db
    const [refusal, on] = [sql(name), db.table(table)]
    const event = sql.literal("AFTER " + change)
    const only = sql.literal("WHEN (" + when + ")")
    if (db.pg) {
      yield* sql`CREATE OR REPLACE FUNCTION ${refusal}() RETURNS trigger AS ${sql.literal(
        "$$ BEGIN RAISE EXCEPTION '" + name + "'; END $$",
      )} LANGUAGE plpgsql`
      yield* sql`CREATE TRIGGER ${refusal} ${event} ON ${on} FOR EACH ROW ${only} EXECUTE FUNCTION ${refusal}()`
    } else
      yield* sql`CREATE TRIGGER ${refusal} ${event} ON ${on} ${only} BEGIN SELECT RAISE(ABORT,${sql.literal("'" + name + "'")}); END`
    return db.pg ? sql`DROP TRIGGER ${refusal} ON ${on}` : sql`DROP TRIGGER ${refusal}`
  })
/** What each runner remembers, by instance. `change` can replace what a worker gets. */
const watching = Effect.fnUntraced(function* (change: (env: Runner) => Runner = (env) => env) {
  const original = Worker.runDue
  const runners = new Map<string, Runner>()
  const spy = vi.spyOn(Worker, "runDue").mockImplementation((env) => {
    runners.set(env.owner.instanceId, env)
    return original(change(env))
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => spy.mockRestore()))
  return (id: string) => Array.from(runners.get(id)?.failures.values() ?? [], ({ refused }) => refused)
})

it.live(
  "a runner forgets how often work was refused once that work has ended",
  () =>
    Effect.gen(function* () {
      const refusals = yield* watching()
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      yield* fetcher.register({ activities: { Fetch: () => Effect.void } })
      yield* owner.register()
      const start = refuse("no_result", "steps", "INSERT", "NEW.event_json LIKE '%Outcome%'")
      let accept = yield* start
      const count = (id: string, counts: readonly number[]) =>
        eventually(
          Effect.sync(() => refusals(id)),
          (now) => now.length === counts.length && now.every((n, i) => n >= counts[i]!),
        )
      const send = (id: string, event: typeof Leave.Type | typeof Back.Type) =>
        engine.send(fetcher.name, id, event)

      yield* engine.start(fetcher.name, "one")
      yield* count("one", [2])
      yield* accept
      // It finishes, although the worker that reports the result is interrupted for that.
      yield* count("one", [])
      accept = yield* start

      yield* send("one", Back.make({}))
      yield* count("one", [1])
      yield* send("one", Leave.make({}))
      yield* count("one", [])

      yield* send("one", Back.make({}))
      yield* count("one", [1])
      const moved = yield* SM.migrate({ declaration: drop, instanceId: "one" }).pipe(
        Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 100 }),
      )
      expect(moved._tag).toBe("Migrated")
      yield* count("one", [])

      // Whatever else can end it, such as a commit whose answer is lost.
      yield* send("one", Back.make({}))
      yield* count("one", [1])
      yield* store.db.sql`DELETE FROM ${store.db.table("duties")}`
      yield* (yield* Mailbox).wake({ chartName: fetcher.name, instanceId: "one" })
      yield* count("one", [])
      yield* engine.interrupt(fetcher.name, "one")

      yield* engine.start(fetcher.name, "two")
      yield* count("two", [1])
      yield* engine.interrupt(fetcher.name, "two")
      yield* count("two", [])
      yield* Purge.purgeEndedTree(store.db, { chartName: fetcher.name, instanceId: "two" }).pipe(
        Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 100 }),
      )
      yield* engine.start(fetcher.name, "two")
      yield* count("two", [1])

      yield* engine.start(owner.name, "parent")
      const [member] = (yield* engine.snapshot(owner.name, "parent")).children
      const child = Identity.child(member!)
      yield* count(child, [1])
      yield* engine.send(owner.name, "parent", Leave.make({}))
      yield* count(child, [])
      yield* accept
    }).pipe(Effect.scoped, Effect.provide(host("failed_ends"))),
  limit,
)

it.live(
  "a redrive starts with a short pause and logs what is refused then",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const refusals = yield* watching()
      const { duties } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const target = { chartName: fetcher.name, instanceId: "one" }
      let broken = true
      yield* fetcher.register({
        activities: { Fetch: () => (broken ? Effect.die(new Error("no post")) : Effect.void) },
      })
      const allow = yield* refuse("no_incident", "park_incidents", "INSERT", "1=1")
      yield* engine.start(fetcher.name, "one")
      yield* eventually(
        Effect.sync(() => refusals("one")),
        ([count = 0]) => count >= 3,
      )
      const [job] = yield* duties.list(target)
      yield* allow
      const [incident] = yield* eventually(ops.listParked(fetcher.name), (all) => all.length > 0)
      // Only the retry logs the original failure. Parking reports its coordinates.
      expect(log.about("no post")).toMatchObject([
        { message: "Work failed. It stays saved and will run again." },
      ])
      expect(log.about(incident!.incidentId)).toMatchObject([
        { annotations: { ...target, incidentId: incident!.incidentId, origin: "Activity" } },
      ])
      // Why nobody could save that, once.
      expect(log.about("no_incident")).toMatchObject([
        { level: "ERROR", annotations: { ...target, duty: job!.id, kind: "Activity" } },
      ])

      broken = false
      const accept = yield* refuse("no_receipt", "duties", "DELETE", "OLD.kind='Activity'")
      const before = yield* Clock.currentTimeMillis
      yield* ops.redriveParked({ target, expectedIncidentId: incident!.incidentId, requestId: "again" })
      yield* eventually(
        Effect.sync(() => refusals("one")),
        ([count]) => count === 1,
      )
      const [again] = yield* eventually(duties.list(target), ([row]) => row?.status === "pending")
      expect(again!.next_deliver_at! - before).toBeLessThan(30_000)
      expect(log.about("no_receipt")).toMatchObject([{ annotations: { ...target, duty: job!.id } }])
      yield* accept
      yield* eventually(duties.list(target), (rows) => !rows.length)
      expect(yield* eventually(ops.listParked(fetcher.name), (all) => !all.length)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host("failed_redrive"), log.logger)))
  },
  limit,
)

it.live(
  "only a refused save makes work wait longer, not a machine or a database that it cannot reach",
  () =>
    Effect.gen(function* () {
      let lost = 0
      const cause = new Error("gone")
      const outage = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause }) })
      const refusals = yield* watching((env) => ({
        ...env,
        request: (target, command, failure) =>
          command.kind === "Work" && lost < 6
            ? Effect.failSync(() =>
                lost++ % 2
                  ? storageFailure(target, Cause.fail(outage))!
                  : new Engine.RequestRoutingUnavailable({ ...target, operation: "Work" }),
              )
            : env.request(target, command, failure),
      }))
      const { duties } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const target = { chartName: teller.name, instanceId: "one" }
      const seen: number[] = []
      yield* teller.register({
        emits: { Told: () => Effect.sync(() => void seen.push(...refusals("one"))) },
      })
      yield* engine.start(teller.name, "one")
      yield* eventually(duties.list(target), (rows) => !rows.length)
      expect(lost).toBe(6)
      expect(seen).toEqual([0, 0, 0, 0, 0, 0])
    }).pipe(Effect.scoped, Effect.provide(host("failed_route"))),
  limit,
)

it.live(
  "a query of the handler's own that fails does not make its work wait longer",
  () =>
    Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const refusals = yield* watching()
      const bad = db.pg ? db.sql`SELECT CAST('bad' AS INTEGER)` : db.sql`SELECT json('bad')`
      const seen: number[][] = []
      yield* teller.register({
        emits: {
          Told: () => {
            seen.push(refusals("one"))
            return seen.length < 3 ? Effect.asVoid(Effect.orDie(bad)) : Effect.void
          },
        },
      })
      yield* engine.start(teller.name, "one")
      const target = { chartName: teller.name, instanceId: "one" }
      yield* eventually(duties.list(target), (rows) => !rows.length)
      expect(seen).toEqual([[], [0], [0]])
    }).pipe(Effect.scoped, Effect.provide(host("failed_query"))),
  limit,
)

it.live(
  "the log tells why the database refuses a save, although an outage came first",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const cause = new Error("no_server")
      const outage = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause }) })
      let tries = 0
      yield* watching((env) => ({
        ...env,
        request: (target, command, failure) =>
          command.kind === "Work" && !tries++
            ? Effect.fail(storageFailure(target, Cause.fail(outage))!)
            : env.request(target, command, failure),
      }))
      const { duties } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const target = { chartName: teller.name, instanceId: "one" }
      yield* teller.register({ emits: { Told: () => Effect.void } })
      const allow = yield* refuse("no_receipt", "duties", "DELETE", "OLD.kind='Emit'")
      yield* engine.start(teller.name, "one")
      yield* eventually(duties.list(target), ([job]) => job?.status === "pending" && job.attempts >= 3)
      yield* allow
      yield* eventually(duties.list(target), (rows) => !rows.length)
      expect(log.about("no_server")).toHaveLength(1)
      expect(log.about("no_receipt")).toMatchObject([{ annotations: { ...target, kind: "Emit" } }])
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host("failed_mixed"), log.logger)))
  },
  limit,
)

it.live(
  "a refused notification keeps its own retry state through a decision redrive",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const [late, answer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const refusals = yield* watching((env) => ({
        ...env,
        request: (target, command, failure) =>
          env
            .request(target, command, failure)
            .pipe(
              Effect.tapError(() =>
                command.kind === "Work" && !Deferred.isDoneUnsafe(late)
                  ? Effect.andThen(Deferred.succeed(late, undefined), Deferred.await(answer))
                  : Effect.void,
              ),
            ),
      }))
      const { duties } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const target = { chartName: pair.name, instanceId: "one" }
      let broken = true
      yield* pair.register({
        emits: {
          Told: () => Effect.void,
        },
        activities: {
          Other: () =>
            broken
              ? Effect.andThen(Deferred.await(late), Effect.die(new Error("Park the machine")))
              : Effect.void,
        },
      })
      const allow = yield* refuse("old_refusal", "duties", "DELETE", "OLD.destination='Told'")
      yield* engine.start(pair.name, "one")
      const [incident] = yield* eventually(ops.listParked(pair.name), (all) => all.length > 0)
      yield* allow
      broken = false
      const accept = yield* refuse("new_refusal", "duties", "DELETE", "OLD.destination='Told'")
      yield* ops.redriveParked({ target, expectedIncidentId: incident!.incidentId, requestId: "again" })
      yield* eventually(ops.disposition(target, "again"), (now) => now?.outcome === "ReplayCommitted")
      yield* Deferred.succeed(answer, undefined)
      yield* eventually(duties.list(target), ([job]) => job?.status === "pending" && job.attempts >= 2)
      expect(refusals("one")).toEqual([1])
      yield* accept
      yield* eventually(duties.list(target), (rows) => !rows.length)
      expect(log.about("new_refusal")).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host("failed_late"), log.logger)))
  },
  limit,
)

it.live(
  "a runner does not read the work of all machines to see whether its own is still there",
  () => {
    const asked: (readonly [text: string, values: readonly unknown[]])[] = []
    const capture = Statement.CurrentTransformer.of((statement) =>
      Effect.sync(() => {
        const query = statement.compile()
        if (/SELECT id FROM \S+_duties"?\s+WHERE[^]*\bid IN \(/.test(query[0])) asked.push(query)
        return statement
      }),
    )
    return Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      const { sql } = db
      const numbers = db.pg
        ? sql`SELECT generate_series(1,15000) AS i`
        : sql`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 15000) SELECT i FROM n`
      yield* sql`INSERT INTO ${db.table("duties")}
        (id,chart_name,instance_id,seq,action_index,source,kind,destination,payload_json,status)
        SELECT 'job-'||i,'Busy','other-'||i,1,1,'Step','Emit','Told','{}','pending' FROM (${numbers}) AS numbers`
      yield* sql`ANALYZE ${db.table("duties")}`
      const engine = yield* Engine.StatechartEngine
      const target = { chartName: teller.name, instanceId: "one" }
      yield* teller.register({ emits: { Told: () => Effect.void } })
      const allow = yield* refuse("no_receipt", "duties", "DELETE", "OLD.kind='Emit'")
      yield* engine.start(teller.name, "one")
      yield* eventually(
        Effect.sync(() => asked.length),
        (count) => count > 0,
      )
      yield* allow
      yield* eventually(duties.list(target), (rows) => !rows.length)
      const [text, values] = asked[0]!
      const plan = yield* sql.unsafe<Record<string, string>>(
        (db.pg ? "EXPLAIN " : "EXPLAIN QUERY PLAN ") + text,
        values,
      )
      expect(plan.map((row) => row["QUERY PLAN"] ?? row.detail).join("\n")).not.toMatch(
        /(Seq Scan on|SCAN) \w+_duties/,
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(host("failed_plan")),
      Effect.provideService(Statement.CurrentTransformer, capture),
    )
  },
  limit,
)

it.live(
  "an Activity whose saved row does not match its machine is named in the log",
  () => {
    const log = journal()
    const prefix = "failed_match"
    const target = { chartName: fetcher.name, instanceId: "one" }
    const server = (fetch: Effect.Effect<void>) =>
      Layer.effectDiscard(fetcher.register({ activities: { Fetch: () => fetch } })).pipe(
        Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 })),
      )
    return Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      const started = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(fetcher.name, "one")
        yield* Deferred.await(started)
      }).pipe(
        Effect.provide(server(Effect.andThen(Deferred.succeed(started, undefined), Effect.never)), {
          local: true,
        }),
      )
      const [job] = yield* duties.list(target)
      const task: object = JSON.parse(job!.payload_json)
      yield* db.sql`UPDATE ${db.table("duties")} SET payload_json=${JSON.stringify({ ...task, ref: "other" })}`
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const named = () => log.about("does not match its machine")
        yield* eventually(Effect.sync(named), (all) => all.length > 0)
        yield* Effect.sleep(300)
        expect(named()).toMatchObject([{ level: "WARN", annotations: { ...target, duty: job!.id } }])
        // The machine itself goes on.
        yield* engine.send(fetcher.name, "one", Leave.make({}))
        expect(yield* duties.list(target)).toEqual([])
      }).pipe(Effect.provide(server(Effect.die(new Error("It ran"))), { local: true }))
      expect(log.about("It ran")).toEqual([])
    }).pipe(Effect.provide(Layer.provideMerge(database({ prefix }), log.logger)))
  },
  limit,
)

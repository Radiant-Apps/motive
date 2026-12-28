import { expect, it } from "vitest"
import { Cause, Deferred, Effect, Layer, Logger, MutableHashSet, Option, Schedule, Schema } from "effect"
import { MessageStorage, ShardId } from "effect/cluster"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { losing } from "./losing.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Leave = Schema.TaggedStruct("Leave", {})
const Tick = Schema.TaggedStruct("Tick", { text: Schema.String })
const Feed = Activity.make("Feed", { success: Schema.Void, sends: [Tick] })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Busy, Idle])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Feed),
    on(Tick).update(Desk, ({ target, event }) => ({ log: target.log + event.text })),
    on(Note).update(Desk, ({ target, event }) => ({ log: target.log + event.text })),
    on(Leave, Idle),
    on(Feed.Done, Idle),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Note).update(Desk, ({ target, event }) => ({ log: target.log + event.text })),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Note, Leave] })
const id = "one"

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("10 seconds"),
  )

/** A runner with one machine whose Activity runs this handler. */
const run = <E>(
  name: string,
  feed: (
    send: (text: string) => Effect.Effect<unknown, Engine.MalformedEvent>,
  ) => Effect.Effect<void, Engine.MalformedEvent>,
  body: (server: {
    readonly wire: Effect.Success<typeof losing>
    readonly logs: string[]
    readonly send: (
      event: typeof Note.Type | typeof Leave.Type,
    ) => Effect.Effect<Engine.SendAck, Engine.SendError>
    readonly log: Effect.Effect<string, Engine.SnapshotError>
    readonly parked: Effect.Effect<number>
  }) => Effect.Effect<void, E>,
  options: Options = {},
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const wire = yield* losing
        const logs: string[] = []
        const logger = Logger.make(({ cause, logLevel, message }) => {
          if (logLevel === "Warn" || logLevel === "Error") logs.push(message + " " + Cause.pretty(cause))
        })
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* desk.register({
            activities: { Feed: ({ send }) => feed((text) => send(Tick.make({ text }))) },
          })
          yield* engine.start(desk.name, id)
          yield* body({
            wire,
            logs,
            send: (event) => engine.send(desk.name, id, event),
            log: Effect.map(
              engine.snapshot(desk.name, id),
              (frame) => Option.getOrThrow(frame.at(Desk)).log,
            ),
            parked: Effect.orDie(Effect.map(ops.listParked(desk.name), (all) => all.length)),
          })
        }).pipe(
          Effect.provide(
            layerSingle({ clusterPrefix: name + "_c", ...options }).pipe(
              Layer.provideMerge(
                StatechartStorage.layerPostgres(
                  { ...pgConfig(), port: wire.port, prepare: false },
                  { prefix: name },
                ),
              ),
              Layer.provideMerge(Logger.layer([logger])),
            ),
          ),
        )
      }),
    ).pipe(Effect.timeout("20 seconds")),
  )

for (const [when, outage, what] of [
  ["after", 0, "its answer is lost"],
  ["after", 1500, "its answer is lost and the database stays away"],
  ["during", 0, "the connection drops before the server has committed"],
  ["before", 0, "the server never hears of it"],
] as const)
  it.runIf(postgres)(
    "tells an awaited send what its commit did when " + what,
    () =>
      run(
        `told_${when}_${outage}`,
        () => Effect.never,
        ({ wire, logs, send, log, parked }) =>
          Effect.gen(function* () {
            Object.assign(wire, { when, outage, text: '"Note"' })
            const began = Date.now()
            const ack = yield* send(Note.make({ text: "a" }))
            expect(wire.cuts).toBe(1)
            expect(Date.now() - began).toBeGreaterThanOrEqual(outage)
            expect(ack).toMatchObject({ outcome: "Handled", result: { committed: true, plan: [] } })
            yield* send(Note.make({ text: "b" }))
            expect(yield* log).toBe("ab")
            expect(yield* parked).toBe(0)
            // An outage is logged, but nothing may say that this send failed.
            expect(logs.join("\n")).not.toMatch(/did not change|failed a request|restarting/)
          }),
      ),
    25000,
  )

it.runIf(postgres)(
  "stops an Activity when the answer to the commit that ends it is lost",
  () => {
    const stopped = Deferred.makeUnsafe<void>()
    return run(
      "lost_stop",
      () => Effect.onInterrupt(Effect.never, () => Deferred.succeed(stopped, undefined)),
      ({ wire, logs, send }) =>
        Effect.gen(function* () {
          wire.text = '"Leave"'
          yield* Effect.exit(send(Leave.make({})))
          expect(wire.cuts).toBe(1)
          expect(Option.isSome(yield* Effect.timeoutOption(Deferred.await(stopped), "5 seconds"))).toBe(
            true,
          )
          expect(logs).toEqual([])
        }),
    )
  },
  25000,
)

it.runIf(postgres)(
  "lets an Activity go on when the answer to the commit of its send is lost",
  () => {
    let runs = 0
    const go = Deferred.makeUnsafe<void>()
    return run(
      "lost_tick",
      (send) =>
        Effect.gen(function* () {
          runs++
          yield* Deferred.await(go)
          yield* send("1")
          yield* send("2")
        }),
      ({ wire, logs, log, parked, send }) =>
        Effect.gen(function* () {
          wire.text = '"Tick"'
          yield* Deferred.succeed(go, undefined)
          yield* until(log, (text) => text.endsWith("2"))
          expect(wire.cuts).toBe(1)
          yield* send(Note.make({ text: "a" }))
          expect(yield* log).toBe("12a")
          expect(runs).toBe(1)
          expect(yield* parked).toBe(0)
          expect(logs).toEqual([])
        }),
    )
  },
  25000,
)

it.runIf(postgres)(
  "gives a send its result when its machine leaves before the runner can ask",
  () =>
    run(
      "lost_owner",
      () => Effect.never,
      ({ wire, send, log }) =>
        Effect.gen(function* () {
          // The runner gives up its machines when it cannot renew its lease.
          Object.assign(wire, { outage: 3000, text: '"Note"' })
          expect(yield* send(Note.make({ text: "a" }))).toMatchObject({
            outcome: "Handled",
            result: { committed: true, plan: [] },
          })
          expect(wire.cuts).toBe(1)
          yield* send(Note.make({ text: "b" }))
          expect(yield* log).toBe("ab")
        }),
      {
        runnerStorage: "sql",
        shardingConfig: { shardLockRefreshInterval: "300 millis", shardLockExpiration: "2 seconds" },
      },
    ),
  25000,
)

it.runIf(postgres)("runs a send soon when the runner lost the answer that reserved it", () =>
  run(
    "lost_claim",
    () => Effect.never,
    ({ wire, send, log }) =>
      Effect.gen(function* () {
        wire.answer = "Apply"
        const began = Date.now()
        expect(yield* send(Note.make({ text: "a" }))).toMatchObject({ outcome: "Handled" })
        expect(wire.cuts).toBe(1)
        expect(Date.now() - began).toBeLessThan(8000)
        expect(yield* log).toBe("a")
      }),
  ),
)

it.runIf(postgres)("leaves events alone when their shard moves while the runner cannot read", () => {
  const name = "lost_moved"
  const shard = ShardId.make("default", 3)
  const mine = MutableHashSet.make(shard)
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const wire = yield* losing
        const { db } = yield* driverStorage
        const table = db.sql(name + "_c_messages")
        const reserved = Effect.map(
          db.sql<{ last_read: unknown }>`SELECT last_read FROM ${table}`,
          ([row]) => row?.last_read !== null,
        )
        yield* Effect.gen(function* () {
          const storage = yield* MessageStorage.MessageStorage
          yield* db.sql`INSERT INTO ${table}
            (id,shard_id,entity_type,entity_id,kind,tag,payload,headers,processed,request_id)
            VALUES(1,'default:3','Statechart/Desk','one',0,'Apply','{"id":"a","body":"{}"}','{}',FALSE,1)`
          Object.assign(wire, { answer: "Apply", outage: 300 })
          yield* Effect.forkChild(Effect.exit(storage.unprocessedMessages(mine)))
          yield* until(
            Effect.sync(() => wire.cuts),
            (cuts) => cuts === 1,
          )
          // The next owner takes the shard and has not read this event yet.
          MutableHashSet.remove(mine, shard)
          yield* db.sql`UPDATE ${table} SET last_read=NULL`
          yield* Effect.sleep("1500 millis")
          expect(yield* reserved).toBe(false)
        }).pipe(
          Effect.provide(
            // It runs no machines, so this test is the only one that reads.
            layerSingle({
              clusterPrefix: name + "_c",
              shardingConfig: { runnerAddress: Option.none() },
            }).pipe(
              Layer.provideMerge(
                StatechartStorage.layerPostgres(
                  { ...pgConfig(), port: wire.port, prepare: false },
                  { prefix: name },
                ),
              ),
            ),
            { local: true },
          ),
        )
      }).pipe(Effect.provide(database({ prefix: name }))),
    ),
  )
})

it.runIf(postgres)("lets an Activity go on when the answer that stores its send is lost", () => {
  const go = Deferred.makeUnsafe<void>()
  let runs = 0
  return run(
    "lost_store_own",
    (send) =>
      Effect.gen(function* () {
        runs++
        yield* Deferred.await(go)
        yield* send("t")
        return yield* Effect.never
      }),
    ({ wire, log, parked, send }) =>
      Effect.gen(function* () {
        wire.answer = "INSERT 0 1"
        yield* Deferred.succeed(go, undefined)
        yield* until(log, (text) => text === "t")
        yield* send(Note.make({ text: "a" }))
        expect(wire.cuts).toBe(1)
        expect(yield* log).toBe("ta")
        expect(yield* parked).toBe(0)
        expect(runs).toBe(1)
      }),
  )
})

it("gives a send its result when the runner does not learn that it is saved", () => {
  const name = "lost_result"
  return Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { sql } = (yield* driverStorage).db
      yield* desk.register({ activities: { Feed: () => Effect.never } })
      yield* engine.start(desk.name, id)
      const { afterCommit } = sql
      // The machine moves away before this runner knows that the step is saved.
      Object.assign(sql, { afterCommit: () => Effect.void })
      const ack = yield* engine.send(desk.name, id, Note.make({ text: "a" }))
      Object.assign(sql, { afterCommit })
      expect(ack).toMatchObject({ outcome: "Handled", result: { committed: true, plan: [] } })
      const frame = yield* engine.snapshot(desk.name, id)
      expect(Option.getOrThrow(frame.at(Desk)).log).toBe("a")
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: name + "_c" }).pipe(Layer.provideMerge(database({ prefix: name }))),
      ),
    ),
  )
})

it("runs an Activity again when the runner could not learn what its send did", () => {
  const name = "lost_own_result"
  const go = Deferred.makeUnsafe<void>()
  let runs = 0
  return Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { sql } = (yield* driverStorage).db
      yield* desk.register({
        activities: {
          Feed: ({ send }) =>
            Effect.gen(function* () {
              if (++runs === 1) yield* Deferred.await(go)
              yield* send(Tick.make({ text: "t" }))
              return yield* Effect.never
            }),
        },
      })
      yield* engine.start(desk.name, id)
      yield* until(
        Effect.sync(() => runs),
        (count) => count === 1,
      )
      const { afterCommit } = sql
      // The machine restarts before this runner knows that the step is saved.
      Object.assign(sql, { afterCommit: () => Effect.void })
      yield* Deferred.succeed(go, undefined)
      const log = Effect.map(
        engine.snapshot(desk.name, id),
        (frame) => Option.getOrThrow(frame.at(Desk)).log,
      )
      yield* until(log, (text) => text === "t")
      Object.assign(sql, { afterCommit })
      yield* until(log, (text) => text === "tt")
      yield* engine.send(desk.name, id, Note.make({ text: "a" }))
      expect(yield* log).toBe("tta")
      expect(runs).toBe(2)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: name + "_c" }).pipe(Layer.provideMerge(database({ prefix: name }))),
      ),
    ),
  )
})

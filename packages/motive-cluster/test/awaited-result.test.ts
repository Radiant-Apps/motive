import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope } from "effect"
import { EntityId, RunnerAddress, ShardId, Sharding } from "effect/cluster"
import { SqlError } from "effect/sql"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driver as storageDriver } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"

const Roll = Schema.TaggedStruct("Roll", {})
const Wait = Activity.make("Wait", { success: Schema.Void })
/** Each try of a step rolls another number, so a result shows which try it is from. */
let tries = 0
const rules = Rules.of<typeof Table>()
class Table extends State.Compound<Table>()("Table", {
  number: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Left, Right])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Wait),
    on(Wait.Done),
    on(Roll, Right).update(Table, () => ({ number: ++tries })),
  ])
}
class Right extends State.Atomic<Right>()("Right") {
  static rules = rules(this, ({ on }) => [on(Roll, Left).update(Table, () => ({ number: ++tries }))])
}
const table = Statechart.make(Table, { accepts: [Roll] })
const roll = Roll.make({})
const id = "one"
const numberIn = (frame: Effect.Success<ReturnType<Engine.Driver["snapshot"]>>) =>
  Option.getOrThrow(frame.at(Table)).number

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )

/** One server of an application. It stops with the test at the latest. */
const server = (prefix: string, port: number, onCommit?: Options["onCommit"]) =>
  Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
    const context = yield* layerSingle({
      clusterPrefix: prefix + "_c",
      runnerStorage: "sql",
      ...(onCommit && { onCommit }),
      shardingConfig: {
        runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
        refreshAssignmentsInterval: "100 millis",
        entityTerminationTimeout: "500 millis",
        shardLockRefreshInterval: "1 second",
        entityReplyPollInterval: "50 millis",
      },
    }).pipe(Layer.provideMerge(database({ prefix })), Layer.buildWithScope(scope))
    const engine = Context.get(context, Engine.StatechartEngine)
    const sharding = Context.get(context, Sharding.Sharding)
    const store = storageDriver(Context.get(context, StatechartStorage).db)
    const { sql } = store.db
    yield* engine.register(yield* table.registration({ activities: { Wait: () => Effect.never } }))
    const shard = (id: string) => sharding.getShardId(EntityId.make(id), "default")
    const holds = (id: string) => sharding.hasShardId(shard(id))
    const locks = sql(prefix + "_c_locks")
    return {
      engine,
      store,
      sql,
      locks,
      holds,
      shard: (id: string) => ShardId.toString(shard(id)),
      /** Another server has every machine from now on, until it leaves. */
      elsewhere: Effect.andThen(
        sql`UPDATE ${locks} SET address='elsewhere:1'`,
        until(
          Effect.sync(() => holds(id)),
          (here) => !here,
        ),
      ),
      back: sql`DELETE FROM ${locks} WHERE address='elsewhere:1'`,
      /** The event of a caller is stored, and nobody has handled it. */
      stored: until(
        sql<{ id: string }>`SELECT CAST(id AS TEXT) AS id FROM ${sql(prefix + "_c_messages")}
          WHERE tag='Apply' AND entity_id=${id} AND NOT processed`,
        (rows) => rows.length === 1,
      ),
      saved: Effect.map(engine.snapshot(table.name, id), numberIn),
      stop: Scope.close(scope, Exit.void),
    }
  })

/** The result of a send, which belongs to the step that its reply names. */
const resultOf = (ack: Engine.SendAck) => {
  if (!("result" in ack)) throw new Error("No result: " + ack.outcome)
  expect(ack.result.meta).toEqual(ack.meta)
  return ack.result
}

for (const starts of [false, true])
  it.live(
    "a caller gets the result of its event when its own server takes the machine over" +
      (starts ? " and starts it" : ""),
    () =>
      Effect.gen(function* () {
        let started = false
        const here = yield* server("result_over_" + starts, 34800 + Number(starts), () => {
          started = true
        })
        const { engine, sql } = here
        if (!starts) yield* engine.start(table.name, id)
        yield* until(
          Effect.sync(() => here.holds(id)),
          (holds) => holds,
        )
        // The caller has to ask the database for its reply.
        yield* here.elsewhere
        const before = tries
        const answered = yield* Deferred.make<void>()
        const { afterCommit } = sql
        // The step of the event is saved, but this server hears of it after the caller.
        Object.assign(sql, {
          afterCommit: (effect: Effect.Effect<void>) =>
            afterCommit(
              Effect.suspend(() =>
                started && tries > before
                  ? Effect.timeoutOption(Deferred.await(answered), "2 seconds")
                  : Effect.void,
              ).pipe(Effect.andThen(effect)),
            ),
        })
        const sent = yield* engine
          .send(table.name, id, roll)
          .pipe(Effect.ensuring(Deferred.succeed(answered, undefined)), Effect.forkScoped)
        yield* here.stored
        yield* here.back
        const { plan, snapshot } = resultOf(yield* Fiber.join(sent))
        expect(numberIn(snapshot)).toBe(yield* here.saved)
        expect(plan).toHaveLength(1)
      }).pipe(Effect.scoped),
    20000,
  )

/** What happens to one try of a step once its result is there. */
type Fate = "fails" | "lost" | "moves"
const Attempt = Context.Reference<{ fate: Fate | undefined } | undefined>("test/CommitAttempt", {
  defaultValue: () => undefined,
})
const lostConnection = new SqlError.SqlError({
  reason: new SqlError.ConnectionError({ cause: new Error("gone"), message: "gone", operation: "commit" }),
})
for (const [port, [what, fates, count]] of (
  [
    ["the commit of its step fails", ["fails"], 2],
    ["the answer to the commit of its step is lost", ["lost"], 1],
    ["the machine leaves before the commit and comes back", ["moves"], 2],
    ["all of this happens in a row", ["fails", "moves", "fails", "lost"], 4],
  ] as readonly (readonly [string, readonly Fate[], number])[]
).entries())
  it.live(
    "a caller gets the result that is saved when " + what,
    () =>
      Effect.gen(function* () {
        const here = yield* server("result_try_" + port, 34810 + port)
        const { engine, sql, store } = here
        yield* engine.start(table.name, id)
        const { withTransaction } = sql
        const record = store.record.bind(store)
        const left = Array.from(fates)
        const before = tries
        const moving = yield* Deferred.make<void>()
        let inTransit = false
        Object.assign(store, {
          record: (...args: Parameters<typeof record>) =>
            Effect.gen(function* () {
              const attempt = yield* Attempt
              if (!attempt) throw new Error("Receipt outside its transaction")
              // A stale owner may try another fold before it sees the move.
              // Such a try must lose the fence without spending the next fault.
              if (!inTransit) attempt.fate = left.shift()
              yield* record(...args)
              // Make Cluster's reply fence reject this very transaction.
              if (attempt.fate === "moves") {
                inTransit = true
                yield* sql`UPDATE ${here.locks} SET address='elsewhere:1'`
              }
            }),
        })
        Object.assign(sql, {
          withTransaction: <A, E, R>(body: Effect.Effect<A, E, R>) =>
            Effect.flatMap(Effect.serviceOption(sql.transactionService), (outer) => {
              if (outer._tag === "Some") return withTransaction(body)
              // Other transactions, including shard refreshes, have their own outcome.
              const attempt: { fate: Fate | undefined } = { fate: undefined }
              const fail = (when: Fate) =>
                Effect.suspend(() => (attempt.fate === when ? Effect.fail(lostConnection) : Effect.void))
              return withTransaction(Effect.tap(body, fail("fails"))).pipe(
                Effect.provideService(Attempt, attempt),
                // Once the rollback has released the locks, move them for real
                // before Cluster can retry the request.
                Effect.onExit(() =>
                  attempt.fate === "moves"
                    ? Effect.andThen(
                        Effect.orDie(sql`UPDATE ${here.locks} SET address='elsewhere:1'`),
                        Deferred.succeed(moving, undefined),
                      )
                    : Effect.void,
                ),
                Effect.tap(fail("lost")),
              )
            }),
        })
        const sent = yield* Effect.forkScoped(engine.send(table.name, id, roll, { messageId: "a" }))
        if (fates.includes("moves")) {
          yield* Deferred.await(moving)
          yield* until(
            Effect.sync(() => here.holds(id)),
            (held) => !held,
          )
          // This server has a result that was never saved, and does not give it away.
          expect(tries).toBeGreaterThan(before)
          expect(yield* here.saved).toBe(0)
          expect(sent.pollUnsafe()).toBeUndefined()
          inTransit = false
          yield* here.back
        }
        const { snapshot } = resultOf(yield* Fiber.join(sent))
        const saved = yield* engine.snapshot(table.name, id)
        if (fates.includes("moves")) expect(numberIn(snapshot)).toBeGreaterThanOrEqual(before + count)
        else expect(numberIn(snapshot)).toBe(before + count)
        expect(numberIn(snapshot)).toBe(numberIn(saved))
        expect(snapshot.seq).toBe(2)
        expect(saved.seq).toBe(snapshot.seq)
        expect(
          yield* sql`SELECT position_seq FROM ${store.db.table("receipts")}
          WHERE chart_name=${table.name} AND instance_id=${id}`,
        ).toEqual([{ position_seq: snapshot.seq }])
        expect(left).toEqual([])
      }).pipe(Effect.scoped),
    20000,
  )

// Servers share a PostgreSQL database. SQLite is for one at a time.
it.runIf(postgres)(
  "a caller gets the result of the server that saved its step, not of a step that was undone",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const ids = Array.from({ length: 6 }, (_, i) => "m-" + i)
        const here = yield* server("result_undone", 34820)
        const { engine, store, sql } = here
        yield* Effect.forEach(ids, (it) => engine.start(table.name, it), { concurrency: 4 })
        // Each step waits right before its end.
        const waiting = new Set<string>()
        const go = yield* Deferred.make<void>()
        const record = store.record.bind(store)
        Object.assign(store, {
          record: (receipt: Parameters<typeof record>[0]) =>
            Effect.suspend(() => {
              waiting.add(receipt.position.instance)
              return Effect.andThen(Deferred.await(go), record(receipt))
            }),
        })
        const sent = yield* Effect.forEach(
          ids,
          (it) => engine.send(table.name, it, roll, { messageId: "a" }),
          { concurrency: "unbounded" },
        ).pipe(Effect.forkScoped)
        yield* until(
          Effect.sync(() => waiting.size),
          (size) => size === ids.length,
        )
        // A server joins and is to have some of the machines. It takes them
        // before their steps are saved, so those steps are undone here.
        const there = new Set<string>()
        yield* server("result_undone", 34821, (grant) => there.add(grant.instanceId))
        const moved = yield* until(
          Effect.sync(() => ids.filter((it) => !here.holds(it))),
          (all) => all.length > 0,
        )
        yield* sql`UPDATE ${here.locks} SET address='localhost:34821' WHERE shard_id IN ${sql.in(moved.map(here.shard))}`
        yield* Deferred.succeed(go, undefined)
        const results = (yield* Fiber.join(sent)).map(resultOf)
        expect(Array.from(there).toSorted()).toEqual(moved)
        for (const [i, { snapshot }] of results.entries())
          expect(numberIn(snapshot)).toBe(numberIn(yield* engine.snapshot(table.name, ids[i]!)))
      }).pipe(Effect.scoped),
    ),
  30000,
)

it.live(
  "a caller hears of it when a reply lacks its result",
  () =>
    Effect.gen(function* () {
      const prefix = "result_missing"
      const here = yield* server(prefix, 34830)
      const { engine, sql } = here
      yield* engine.start(table.name, id)
      yield* engine.start(table.name, "other")
      yield* engine.send(table.name, "other", roll)
      yield* here.elsewhere
      const sent = yield* Effect.forkScoped(Effect.flip(engine.send(table.name, id, roll)))
      const [message] = yield* here.stored
      // Motive never does this: the other server saves a reply without the planned
      // actions, for a caller that is not there. It is the reply to another event.
      const [messages, replies] = [sql(prefix + "_c_messages"), sql(prefix + "_c_replies")]
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO ${replies} (id,kind,request_id,payload)
            SELECT m.id+1,r.kind,m.id,r.payload FROM ${replies} AS r,${messages} AS m
            WHERE m.id=${sql.literal(message!.id)} AND r.request_id=(
              SELECT MAX(id) FROM ${messages} WHERE entity_id='other' AND tag='Apply')`
          yield* sql`UPDATE ${messages} SET processed=${sql.literal(postgres ? "TRUE" : "1")},last_reply_id=id+1
            WHERE id=${sql.literal(message!.id)}`
        }),
      )
      expect(yield* Fiber.join(sent).pipe(Effect.timeout("5 seconds"))).toMatchObject({
        _tag: "StepDefect",
        chartName: table.name,
        instanceId: id,
      })
    }).pipe(Effect.scoped),
  20000,
)

setFlagsFromString("--expose-gc")
const collect: () => void = runInNewContext("gc")
it.live(
  "no result stays in memory after its caller gave up or its server closed",
  () =>
    Effect.gen(function* () {
      const results: WeakRef<object>[] = []
      /** While this is set, a commit that is through waits before the caller hears of it. */
      let pause:
        | { readonly reached: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> }
        | undefined
      let through = false
      const here = yield* server("result_memory", 34840, (_, d) => {
        results.push(new WeakRef(d))
        through = true
      })
      const { engine, sql } = here
      const { afterCommit } = sql
      Object.assign(sql, {
        afterCommit: (effect: Effect.Effect<void>) =>
          afterCommit(
            Effect.andThen(
              effect,
              Effect.suspend(() =>
                pause && through
                  ? Effect.andThen(Deferred.succeed(pause.reached, undefined), Deferred.await(pause.go))
                  : Effect.void,
              ),
            ),
          ),
      })
      /** A caller waits, and its server has the result. */
      const waiting = Effect.gen(function* () {
        through = false
        pause = { reached: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() }
        const { reached, go } = pause
        // The fiber would keep the result as well.
        const sent = yield* Effect.forkScoped(Effect.asVoid(engine.send(table.name, id, roll)))
        yield* Deferred.await(reached)
        pause = undefined
        return { sent, go: Deferred.succeed(go, undefined) }
      })
      const gone = until(
        Effect.sync(() => {
          collect()
          return results.filter((result) => result.deref()).length
        }),
        (count) => count === 0,
      )
      yield* engine.start(table.name, id)
      yield* engine.send(table.name, id, roll)

      const first = yield* waiting
      yield* Effect.forkScoped(Fiber.interrupt(first.sent), { startImmediately: true })
      yield* first.go
      expect(Exit.isFailure(yield* Fiber.await(first.sent))).toBe(true)
      expect(results).toHaveLength(3)
      yield* gone

      const second = yield* waiting
      yield* Effect.forkScoped(here.stop, { startImmediately: true })
      yield* second.go
      yield* Fiber.await(second.sent).pipe(Effect.timeout("5 seconds"))
      expect(results).toHaveLength(4)
      yield* gone
    }).pipe(Effect.scoped),
  20000,
)

import assert from "node:assert/strict"
import { Context, Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { RunnerAddress, ShardId, Sharding } from "effect/cluster"
import { Statement } from "effect/sql"
import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { layerSingle } from "@radiantops/motive-cluster"
import {
  StatechartStorage,
  identifier,
  type Head,
  type Reserved,
  driver as storageDriver,
} from "@radiantops/motive-storage/internal"
import { database, makeSink, pgConfig, postgres, record, required, until } from "./Lab.js"

const Run = Activity.make("Run", { success: Schema.Void })
const owedRules = Rules.of<typeof Owed>()
class Owed extends State.Atomic<Owed>()("Owed", {
  done: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = owedRules(this, ({ invoke, on }) => [
    invoke(Run),
    on(Run.Done).update(Owed, ({ state }) => ({ done: state.done + 1 })),
  ])
}
const owed = Statechart.make(Owed)
const orphan = { chartName: owed.name, instanceId: "orphan" }

const Append = Schema.TaggedStruct("Append", { value: Schema.String })
const table = Rules.of<typeof Log>()
class Log extends State.Atomic<Log>()("Log", {
  value: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = table(this, ({ on }) => [
    on(Append).update(Log, ({ state, event }) => ({ value: state.value + event.value })),
  ])
}
const log = Statechart.make(Log, { accepts: [Append] })
const who = { chartName: log.name, instanceId: "handoff" }
function change(old: Head, grant: Reserved) {
  return {
    epoch: grant.epoch,
    startId: grant.startId,
    previous: old.seq,
    status: old.status,
    encoded: "{}",
    through: old.through,
    put: [],
    remove: [],
    step: {
      seq: old.seq + 1,
      occurred_at: 0,
      event_json: "{}",
      provenance_json: "{}",
      trace_json: "[]",
      undo_json: "{}",
    },
  }
}

function trial(name: string) {
  return Effect.scoped(
    Effect.gen(function* () {
      const scope = yield* Effect.scope
      const control = yield* Layer.build(database({ prefix: name }))
      const store = storageDriver(Context.get(control, StatechartStorage).db)
      const { sql } = store.db
      const prefix = name + "_rpc"
      const sink = yield* makeSink(name + "_external")
      const objects = sink.sql(name + "_objects")
      yield* sink.sql`CREATE TABLE ${objects} (k TEXT PRIMARY KEY,v TEXT NOT NULL)`
      const paused = yield* Deferred.make<void>()
      const releaseA = yield* Deferred.make<void>()
      const installed = yield* Deferred.make<Reserved>()
      const releaseB = yield* Deferred.make<void>()
      const granted = yield* Deferred.make<Reserved>()
      const running = yield* Deferred.make<void>()
      const resumed = yield* Deferred.make<void>()
      const keys: string[] = []
      let armed = false
      function start(role: "A" | "B") {
        const address = RunnerAddress.make("localhost", role === "A" ? 42001 : 42002)
        const hooks: Statement.Transformer = (stmt) =>
          Effect.gen(function* () {
            const text = stmt.compile()[0].replace(/\s+/g, " ").trim()
            // In Effect 4.2.1 the shard was checked before saveReply takes
            // this message lock. A still holds the uncommitted chart head.
            if (
              armed &&
              role === "A" &&
              text.startsWith('SELECT 1 FROM "' + prefix + '_messages" WHERE id =') &&
              text.endsWith(" FOR UPDATE")
            ) {
              armed = false
              yield* Deferred.succeed(paused, undefined)
              yield* Deferred.await(releaseA)
            }
            return stmt
          })
        const engine = layerSingle({
          runnerStorage: "sql",
          clusterPrefix: prefix,
          fence: sink.fence,
          recoveryIntervalMillis: 300000,
          shardingConfig: {
            runnerAddress: Option.some(address),
            shardsPerGroup: 1,
            shardLockExpiration: "30 minutes",
            shardLockRefreshInterval: "5 minutes",
            refreshAssignmentsInterval: "5 minutes",
            runnerHealthCheckInterval: "5 minutes",
            entityMessagePollInterval: "5 minutes",
            entityReplyPollInterval: "10 millis",
          },
          onGrant: (grant) =>
            grant.chartName !== log.name
              ? Effect.void
              : role === "A"
                ? Deferred.succeed(granted, grant).pipe(Effect.asVoid)
                : Effect.andThen(Deferred.succeed(installed, grant), Deferred.await(releaseB)),
        })
        const layer = engine.pipe(
          Layer.provideMerge(
            StatechartStorage.layerPostgres(
              { ...pgConfig(), applicationName: "proof-" + role },
              { prefix: name },
            ),
          ),
          Layer.provide(Layer.succeed(Statement.CurrentTransformer, hooks)),
          Layer.fresh,
        )
        return Effect.gen(function* () {
          const ctx = yield* Layer.buildWithScope(layer, scope)
          const driver = Context.get(ctx, Engine.StatechartEngine)
          const sharding = Context.get(ctx, Sharding.Sharding)
          const storage = storageDriver(Context.get(ctx, StatechartStorage).db)
          yield* log.register().pipe(Effect.provideContext(ctx))
          yield* owed
            .register({
              activities: {
                Run: ({ idempotencyKey }) =>
                  Effect.gen(function* () {
                    keys.push(idempotencyKey)
                    if (role === "A") {
                      yield* Deferred.succeed(running, undefined)
                      return yield* Effect.never
                    }
                    yield* Deferred.succeed(resumed, undefined)
                  }),
              },
            })
            .pipe(Effect.provideContext(ctx))
          const shard = ShardId.make("default", 1)
          yield* until(
            Effect.sync(() => sharding.hasShardId(shard)),
            Boolean,
          )
          const [lock] = yield* sql<{ address: string }>`SELECT address FROM ${sql(prefix + "_locks")}`
          assert.equal(lock?.address, address.host + ":" + address.port)
          const append = driver.send(
            log.name,
            who.instanceId,
            { _tag: "Append", value: role },
            { messageId: role },
          )
          return { driver, sharding, storage, append, address: lock.address }
        })
      }
      return yield* Effect.gen(function* () {
        const a = yield* start("A")
        yield* a.driver.start(log.name, who.instanceId)
        yield* a.driver.start(owed.name, orphan.instanceId)
        yield* Deferred.await(running)
        yield* until(
          sql`SELECT id FROM ${sql(prefix + "_messages")} WHERE entity_id=${orphan.instanceId} AND processed=false`,
          (r) => !r.length,
        )
        const [claimed] = yield* store.duties.list(orphan)
        assert.equal(claimed?.status, "delivering")
        assert.equal(claimed.claim_epoch, 1)
        const grant = yield* Deferred.await(granted)
        assert.equal(grant.epoch, 1)
        const mutation = (g: Reserved, k: string) =>
          sink.fence.mutate(g, sink.sql`INSERT INTO ${objects} VALUES (${k},'written')`)
        const old = required(yield* a.storage.head(who))
        // Both senders check ownership before B enters the trial. They retain
        // A's grant and run independently of the in-flight Apply below. Make
        // seq match at the receiver so a sequence mismatch cannot mask a lost
        // epoch predicate, either before or after B's first chart write.
        function hold(seq: number) {
          return Effect.gen(function* () {
            const checked = yield* Deferred.make<void>()
            const deliver = yield* Deferred.make<void>()
            const pending = yield* Effect.forkScoped(
              Effect.gen(function* () {
                assert(a.sharding.hasShardId(ShardId.make("default", 1)))
                const cas = a.storage.compareAndSet(who, change({ ...old, seq }, grant))
                const external = mutation(grant, "paused-A")
                yield* Deferred.succeed(checked, undefined)
                yield* Deferred.await(deliver)
                const write = yield* Effect.result(cas)
                const provider = yield* Effect.result(external)
                return { write, provider }
              }),
            )
            yield* Deferred.await(checked)
            return { deliver: Effect.andThen(Deferred.succeed(deliver, undefined), Fiber.join(pending)) }
          })
        }
        const delayedBefore = yield* hold(2)
        const delayedAfter = yield* hold(3)
        armed = true
        const first = yield* Effect.forkScoped(a.append)
        yield* Deferred.await(paused)
        assert.equal((yield* store.head(who))?.seq, 1)

        // Simulate a missed heartbeat by aging only this trial's two rows.
        // B still has to win a real SQL runner lease and reserve a new epoch.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            assert.equal(
              (yield* sql`UPDATE ${sql(prefix + "_runners")} SET last_heartbeat=now()-interval '1 day'
          WHERE address=${a.address} RETURNING address`).length,
              1,
            )
            assert.equal(
              (yield* sql`UPDATE ${sql(prefix + "_locks")} SET acquired_at=now()-interval '1 day'
          WHERE address=${a.address} RETURNING address`).length,
              1,
            )
          }),
        )
        const b = yield* start("B")
        assert.notEqual(a.sharding, b.sharding)
        assert.notEqual(a.storage.db.sql, b.storage.db.sql)
        const second = yield* Effect.forkScoped(b.append)
        const waits = yield* until(
          sql`SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid=ANY(pg_blocking_pids(b.pid))
        WHERE b.datname=current_database() AND b.wait_event_type='Lock' AND b.application_name='proof-B'
        AND a.application_name='proof-A' AND b.query LIKE ${"%" + name + "_heads%"}`,
          (rows) => rows.length > 0,
        )
        yield* Deferred.succeed(releaseA, undefined)
        const answerA = yield* Fiber.join(first)
        assert.equal(answerA.outcome, "Handled")
        const successor = yield* Deferred.await(installed)
        assert.equal(successor.epoch, grant.epoch + 1)
        function rejectDelayed(seq: number) {
          return Effect.gen(function* () {
            const current = required(yield* store.head(who))
            assert.equal(current.seq, seq)
            assert.equal(current.epoch, successor.epoch)
            const { write, provider } = yield* (seq === 2 ? delayedBefore : delayedAfter).deliver
            assert(
              write._tag === "Failure" &&
                write.failure._tag === "StorageError" &&
                write.failure.operation === "StaleEpochOrSequence",
              "stale storage epoch accepted",
            )
            assert(
              provider._tag === "Failure" &&
                provider.failure._tag === "StorageError" &&
                provider.failure.operation === "StaleProviderEpoch",
              "stale provider epoch accepted",
            )
            assert.deepEqual(yield* store.head(who), current)
            assert.equal((yield* sink.sql`SELECT k FROM ${objects} WHERE k='paused-A'`).length, 0)
            return {
              seq,
              pausedAfterAssignmentCheck: true,
              storage: write.failure.operation,
              provider: provider.failure.operation,
            }
          })
        }
        const before = yield* rejectDelayed(2)
        yield* Deferred.succeed(releaseB, undefined)
        yield* mutation(successor, "B")
        const answerB = yield* Fiber.join(second)
        assert.equal(answerB.outcome, "Handled")
        const after = yield* rejectDelayed(3)
        const final = yield* b.driver.snapshot(log.name, who.instanceId)
        const value = Option.getOrThrow(final.at(Log)).value
        assert.equal(value, "AB")
        yield* mutation(successor, "paused-A")
        assert.equal((yield* sink.sql`SELECT k FROM ${objects}`).length, 2)
        // All messages for this other instance were processed before takeover.
        // Neither a client command nor an explicit readiness call wakes it.
        yield* Deferred.await(resumed)
        const recovered = yield* until(
          b.driver.snapshot(owed.name, orphan.instanceId),
          (s) => !s.activities.length,
        )
        assert.equal(Option.getOrThrow(recovered.at(Owed)).done, 1)
        assert.equal(keys.length, 2)
        assert.equal(keys[0], keys[1])
        assert.equal((yield* store.head(orphan))?.epoch, 2)
        return {
          orphan: { deliveries: keys.length, completions: 1, sameKey: true },
          blockingEdges: waits.length,
          epochs: [grant.epoch, successor.epoch],
          value,
          before,
          after,
          acceptedUnderNewEpoch: true,
        }
      }).pipe(
        Effect.ensuring(
          Effect.andThen(Deferred.succeed(releaseA, undefined), Deferred.succeed(releaseB, undefined)),
        ),
      )
    }),
  )
}
assert(postgres, "requires the disposable PostgreSQL 18 server")
const trials = []
const count = Number(process.env.MOTIVE_TRIALS ?? 10)
assert(Number.isInteger(count) && count > 0)
for (let i = 0; i < count; i++) {
  const prefix = identifier((process.env.MOTIVE_PROOF_PREFIX ?? "handoff") + i)
  const result = await Effect.runPromise(trial(prefix).pipe(Effect.timeout("15 seconds")))
  console.log("trial", i + 1, result.value)
  trials.push(result)
}
record("handoff", { trials })

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { RunnerAddress, Sharding, ShardId } from "effect/cluster"
import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage, type Reserved } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

if (postgres)
  it.live(
    "recomputes the victim's entire decision after a PostgreSQL deadlock between two heads",
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { db } = store
        const { sql } = db
        const engine = yield* Engine.StatechartEngine
        const visits: string[] = []
        const Add = Schema.TaggedStruct("Add", {})
        class Counter extends State.Atomic<Counter>()("Counter", {
          count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
        }) {
          static rules = Rules.of<typeof Counter>()(this, ({ on }) => [
            on(Add).update(Counter, ({ state, meta }) => {
              visits.push(meta.instanceId)
              return { count: state.count + 1 }
            }),
          ])
        }
        const counter = Statechart.make(Counter, { accepts: [Add] })
        yield* counter.register()
        const ids = ["left", "right"]
        for (const id of ids) yield* engine.start(counter.name, id)
        // Both transactions already own their head when they write the receipt.
        // Sequences survive rollback. The first two calls meet at the barrier,
        // then each asks PostgreSQL for the row held by the other connection.
        yield* sql`CREATE SEQUENCE opposing_arrivals`
        yield* sql`CREATE SEQUENCE opposing_victims`
        yield* sql`CREATE FUNCTION opposing_lock() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF nextval('opposing_arrivals') <= 2 THEN
          SET LOCAL lock_timeout = '4s';
          WHILE (SELECT last_value FROM opposing_arrivals) < 2 LOOP
            IF clock_timestamp() - statement_timestamp() > interval '5 seconds' THEN
              RAISE EXCEPTION 'second connection never reached the receipt';
            END IF;
            PERFORM pg_sleep(0.005);
          END LOOP;
          PERFORM 1 FROM opposing_heads WHERE instance_id <> NEW.instance_id FOR UPDATE;
        END IF;
        RETURN NEW;
      EXCEPTION WHEN deadlock_detected THEN
        PERFORM nextval('opposing_victims');
        RAISE;
      END $$`
        yield* sql`CREATE TRIGGER opposite AFTER INSERT ON ${db.table("receipts")}
      FOR EACH ROW EXECUTE FUNCTION opposing_lock()`
        const send = (id: string) => engine.send(counter.name, id, Add.make({}), { messageId: id })
        const replies = yield* Effect.forEach(ids, send, { concurrency: 2 })
        expect(yield* sql`SELECT last_value::int AS n,is_called FROM opposing_victims`).toEqual([
          { n: 1, is_called: true },
        ])
        expect(yield* sql`SELECT last_value::int AS n FROM opposing_arrivals`).toEqual([{ n: 3 }])
        expect(visits).toHaveLength(3)
        for (const [index, id] of ids.entries()) {
          expect(visits).toContain(id)
          expect(replies[index]).toMatchObject({ outcome: "Handled", position: { instance: id, seq: 2 } })
          expect(yield* send(id)).toMatchObject({ key: id, position: { instance: id, seq: 2 } })
          const frame = yield* engine.snapshot(counter.name, id)
          expect(Option.getOrThrow(frame.at(Counter)).count).toBe(1)
          const steps = yield* store.inspect.steps({ chartName: counter.name, instanceId: id })
          expect(steps.map((step) => step.seq)).toEqual([1, 2])
        }
        expect(visits).toHaveLength(3)
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: "opposing_c" }).pipe(
            Layer.provideMerge(database({ prefix: "opposing" })),
          ),
        ),
        Effect.timeout("15 seconds"),
      ),
    20000,
  )

const First = Timer.relative("First")
const Second = Timer.relative("Second")
class Reservation extends State.Atomic<Reservation>()("Reservation", { choice: Schema.String }) {
  static rules = Rules.of<typeof Reservation>()(this, ({ arm, on }) => [
    arm(First),
    arm(Second),
    on(First.Done),
    on(Second.Done),
  ])
}
const reservation = Statechart.make(Reservation, {
  input: Schema.String,
  init: ({ input }) => [new Reservation({ choice: input })],
})

for (const same of [true, false]) {
  const prefix = same ? "equal_birth" : "different_birth"
  it.live(
    "admits one birth when two owners start with " + (same ? "equal" : "conflicting") + " inputs",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.sync(() => mkdtempSync(join(tmpdir(), "contending-"))),
          (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
        )
        const databaseLayer = database({ prefix }, join(dir, "birth.sqlite"))
        const control = yield* Layer.build(databaseLayer)
        const store = yield* driverStorage.pipe(Effect.provideContext(control))
        const target = { chartName: reservation.name, instanceId: "unborn" }
        const grants: Reserved[] = []
        const commits: { epoch: number; seq: number }[] = []
        const reserved = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        // Freeze the first owner after reservation and let a second runner
        // take the lease while the head is still unborn. Both starts are durable.
        const clusterPrefix = prefix + "_c"
        const owner = (port: number) =>
          Effect.gen(function* () {
            const context = yield* Layer.build(
              layerSingle({
                clusterPrefix,
                runnerStorage: "sql",
                recoveryIntervalMillis: 300000,
                shardingConfig: {
                  runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                  shardsPerGroup: 1,
                  shardLockExpiration: "30 minutes",
                  shardLockRefreshInterval: "5 minutes",
                  refreshAssignmentsInterval: "5 minutes",
                  runnerHealthCheckInterval: "5 minutes",
                  entityReplyPollInterval: "10 millis",
                },
                onGrant: (grant) =>
                  Effect.gen(function* () {
                    grants.push(grant)
                    if (grants.length === 1) yield* Deferred.succeed(reserved, undefined)
                    yield* Deferred.await(release)
                  }),
                onCommit: (grant, decision) => {
                  commits.push({ epoch: grant.epoch, seq: decision.snapshot.seq })
                },
              }).pipe(Layer.provideMerge(databaseLayer), Layer.fresh),
            )
            yield* reservation
              .register({ timers: { First: () => 600000, Second: () => 900000 } })
              .pipe(Effect.provideContext(context))
            const sharding = Context.get(context, Sharding.Sharding)
            while (!sharding.hasShardId(ShardId.make("default", 1))) yield* Effect.sleep("10 millis")
            const driver = Context.get(context, Engine.StatechartEngine)
            const start = (input: string) =>
              driver.start(target.chartName, target.instanceId, Engine.StartInput.make({ input }))
            return { start, driver }
          })
        const a = yield* owner(42501)
        yield* Effect.gen(function* () {
          const first = yield* Effect.forkChild(Effect.result(a.start("one")))
          yield* Deferred.await(reserved)
          expect(yield* store.head(target)).toMatchObject({ status: "unborn", seq: 0 })
          const { sql } = store.db
          yield* sql`UPDATE ${sql(clusterPrefix + "_runners")} SET last_heartbeat='2000-01-01 00:00:00'`
          yield* sql`UPDATE ${sql(clusterPrefix + "_locks")} SET acquired_at='2000-01-01 00:00:00'`
          const b = yield* owner(42502)
          const other = yield* Effect.forkChild(Effect.result(b.start(same ? "one" : "two")))
          const pending = sql`SELECT tag FROM ${sql(clusterPrefix + "_messages")} WHERE entity_id=${target.instanceId} AND tag='Apply' AND processed=false`
          while (grants.length < 2 || (yield* pending).length < 2) yield* Effect.sleep("10 millis")
          expect(yield* store.head(target)).toMatchObject({ status: "unborn", seq: 0 })
          expect(yield* pending).toHaveLength(2)
          yield* Deferred.succeed(release, undefined)
          const second = yield* Fiber.join(other)
          const results = [yield* Fiber.join(first), second].map((r) =>
            r._tag === "Success" ? r.success.outcome : r.failure._tag,
          )
          expect(results.slice().sort()).toEqual(
            same ? ["AlreadyStarted", "Started"] : ["InputMismatch", "Started"],
          )
          const winner = results[0] === "Started" || same ? "one" : "two"
          expect(grants.map((g) => g.epoch)).toEqual([1, 2])
          expect(grants[0]!.startId).toBe(grants[1]!.startId)
          expect(commits).toEqual([{ epoch: 2, seq: 1 }])
          const frame = yield* b.driver.snapshot(target.chartName, target.instanceId)
          expect(Option.getOrThrow(frame.at(Reservation)).choice).toBe(winner)
          expect(frame.seq).toBe(1)
          expect(yield* store.inspect.steps(target)).toHaveLength(1)
          const jobs = yield* store.duties.list(target)
          expect(jobs.map((j) => [j.kind, j.seq])).toEqual([
            ["Timer", 1],
            ["Timer", 1],
          ])
          expect(frame.timers).toHaveLength(2)
          expect(new Set(jobs.map((j) => j.next_deliver_at))).toEqual(
            new Set(frame.timers.map((t) => t.deadline)),
          )
          expect(new Set(frame.timers.map((t) => t.deadline)).size).toBe(2)
        }).pipe(Effect.timeout("10 seconds"), Effect.ensuring(Deferred.succeed(release, undefined)))
      }).pipe(Effect.scoped, Effect.timeout("15 seconds")),
    20000,
  )
}

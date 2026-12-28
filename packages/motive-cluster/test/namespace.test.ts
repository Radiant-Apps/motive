import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schedule, Schema } from "effect"
import { Statement } from "effect/sql"
import { expect, it } from "vitest"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  ProviderFence,
  StatechartInspect,
  StatechartStorage,
  make,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const target = { chartName: "Counter", instanceId: "a" }
function open<A, E, R>(body: Effect.Effect<A, E, R>) {
  return Effect.map(Effect.exit(body), (exit) =>
    Exit.isSuccess(exit) ? "independent" : String(Cause.squash(exit.cause)),
  )
}
const expected = postgres ? "independent" : "TypeError: SQLiteNamespaceCaseCollision"
const runner = (clusterPrefix: string) =>
  Effect.provide(Effect.void, layerSingle({ clusterPrefix, runnerStorage: "sql" }), { local: true })
it("preserves spelling for mixed-case storage and read-only inspection without a namespace marker", async () => {
  const prefix = "Inspect_Mixed"
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const grant = yield* store.reserve(target)
      yield* store.commit(target, {
        epoch: grant.epoch,
        startId: grant.startId,
        previous: 0,
        encoded: "{}",
        status: "running",
        through: 0,
        put: [],
        remove: [],
        step: {
          seq: 1,
          occurred_at: 1,
          event_json: "null",
          provenance_json: "{}",
          trace_json: "[]",
          undo_json: "[]",
        },
      })
      if (!postgres) yield* sql`DROP TABLE ${db.table("namespace")}`
      const alias = prefix.toLowerCase()
      const inspect = (spelling: string) =>
        Effect.flatMap(StatechartInspect, (reader) => reader.headCheckpoint(target)).pipe(
          Effect.provide(StatechartInspect.layerWith({ prefix: spelling }), { local: true }),
        )
      expect(yield* open(make({ prefix: alias }))).toBe(expected)
      expect(yield* open(inspect(alias))).toBe(expected)
      expect((yield* inspect(prefix))?.seq).toBe(1)
      expect((yield* (yield* make({ prefix })).head(target))?.seq).toBe(1)
      expect(yield* (yield* make({ prefix: prefix + "_other" })).head(target)).toBeUndefined()
      if (postgres) {
        const other = yield* inspect(alias)
        if (other !== undefined) throw new Error("Case-sensitive namespaces shared a head")
      }
    }).pipe(Effect.provide(database({ prefix }))),
  )
})
it("checks both Cluster installers before either can migrate an aliased namespace", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      // Each prefix here stands for another storage in the same database.
      const unbind = sql`DELETE FROM ${db.table("cluster")}`
      if (!postgres) yield* sql`CREATE TABLE "Cluster_A_runner_migrations" (id INTEGER PRIMARY KEY)`
      else yield* runner("Cluster_A")
      yield* unbind
      expect(yield* open(runner("cluster_a"))).toBe(expected)
      yield* unbind
      if (!postgres) yield* sql`DROP TABLE "Cluster_A_runner_migrations"`
      yield* runner("Cluster_A")
      yield* unbind
      expect(yield* open(runner("CLUSTER_A"))).toBe(expected)
      yield* unbind
      yield* runner("Cluster_A")
      yield* unbind
      yield* runner("Cluster_A_distinct")
      const tables = postgres
        ? yield* sql<{
            name: string
          }>`SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema() AND lower(tablename) IN ('cluster_a_messages','cluster_a_runners')`
        : yield* sql<{
            name: string
          }>`SELECT name FROM sqlite_schema WHERE type='table' AND lower(name) IN ('cluster_a_messages','cluster_a_runners')`
      expect(tables).toHaveLength(postgres ? 6 : 2)
      expect(tables.map((t) => t.name)).toContain("Cluster_A_messages")
    }).pipe(Effect.provide(database({ prefix: "namespace_cluster" })), Effect.timeout("10 seconds")),
  )
}, 15000)
it("refuses a process with another Cluster prefix at startup", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      yield* runner("bound_first")
      const refusal = yield* open(runner("bound_other"))
      expect(refusal).toContain('uses clusterPrefix "bound_first", not "bound_other"')
      const tables = postgres
        ? yield* sql`SELECT tablename FROM pg_tables WHERE tablename LIKE 'bound_other%'`
        : yield* sql`SELECT name FROM sqlite_schema WHERE name LIKE 'bound_other%'`
      expect(tables).toEqual([])
      yield* runner("bound_first")
      expect(yield* sql`SELECT * FROM ${db.table("cluster")}`).toEqual([{ id: 1, prefix: "bound_first" }])
    }).pipe(Effect.provide(database({ prefix: "mc_bound" })), Effect.timeout("10 seconds")),
  )
}, 15000)
it("refuses a second storage on the Cluster tables of another", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const start = (prefix: string, clusterPrefix: string) =>
        runner(clusterPrefix).pipe(Effect.provide(StatechartStorage.layerWith({ prefix }), { local: true }))
      yield* start("mc_owner_a", "mc_owner_c")
      expect(yield* open(start("mc_owner_b", "mc_owner_c"))).toContain(
        'The Cluster tables "mc_owner_c" belong to Motive storage "mc_owner_a", not "mc_owner_b"',
      )
      expect(yield* sql`SELECT * FROM mc_owner_b_cluster`).toEqual([])
      yield* start("mc_owner_a", "mc_owner_c")
      yield* start("mc_owner_b", "mc_owner_d")
    }).pipe(Effect.provide(database({ prefix: "mc_owner" })), Effect.timeout("10 seconds")),
  )
}, 15000)
it("two storages in one database need no Cluster prefix", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const engine = layerSingle({ runnerStorage: "sql", shardingConfig: { shardsPerGroup: 1 } })
      class Lit extends State.Atomic<Lit>()("Lit") {}
      const light = Statechart.make(Lit)
      // The second is as long as a storage prefix can be.
      const prefixes = ["mc_two_a", "mc_two_b".padEnd(32, "_")]
      for (const prefix of prefixes)
        yield* Effect.gen(function* () {
          yield* light.register()
          yield* (yield* Engine.StatechartEngine).start(light.name, "a")
        }).pipe(
          Effect.provide(engine.pipe(Layer.provideMerge(StatechartStorage.layerWith({ prefix }))), {
            local: true,
          }),
        )
      for (const prefix of prefixes) {
        expect(yield* sql`SELECT prefix FROM ${sql(prefix + "_cluster")}`).toEqual([
          { prefix: prefix + "_cluster" },
        ])
        const saved = yield* sql`SELECT shard_id FROM ${sql(prefix + "_cluster_messages")}`
        expect(saved.length).toBeGreaterThan(0)
        expect(yield* sql`SELECT chart_name FROM ${sql(prefix + "_heads")}`).toHaveLength(1)
      }
    }).pipe(Effect.provide(database({ prefix: "mc_two" })), Effect.timeout("10 seconds")),
  )
}, 15000)
it("one of two processes that start together with different Cluster prefixes is refused", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const names = ["race_first", "race_other"]
      const starts = yield* Effect.forEach(names, (name) => open(runner(name)), { concurrency: 2 })
      expect(starts.filter((outcome) => outcome === "independent")).toHaveLength(1)
      expect(starts.find((outcome) => outcome !== "independent")).toContain("uses clusterPrefix")
    }).pipe(Effect.provide(database({ prefix: "mc_bound_race" })), Effect.timeout("10 seconds")),
  )
}, 15000)
// Each server waits for another one, and then has to see what that one has saved.
it.runIf(postgres).each(["tables", "prefix"])(
  "starts two servers that save their %s at once, where repeatable read is the default",
  async (what) => {
    const prefix = "mc_pair_" + what
    const name = prefix + "_c"
    const isolation = { default_transaction_isolation: "repeatable read" }
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* driverStorage
        const { sql } = db
        const [saving, done] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const save =
          what === "tables"
            ? sql`SELECT pg_advisory_xact_lock(hashtextextended(${"motive/cluster/" + name},0))`
            : sql`INSERT INTO ${db.table("cluster")}(id,prefix) VALUES(1,${name})`
        const first = yield* Effect.forkChild(
          sql.withTransaction(
            save.pipe(
              Effect.andThen(Deferred.succeed(saving, undefined)),
              Effect.andThen(Deferred.await(done)),
            ),
          ),
        )
        yield* Deferred.await(saving)
        const starting = yield* Effect.forkChild(
          Effect.all([runner(name), runner(name)], { concurrency: "unbounded" }),
        )
        yield* sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND application_name=${prefix}`.pipe(
          Effect.repeat({ until: (rows) => rows.length === 2, schedule: Schedule.spaced("10 millis") }),
        )
        yield* Deferred.succeed(done, undefined)
        yield* Fiber.join(first)
        yield* Fiber.join(starting)
        expect(yield* sql`SELECT prefix FROM ${db.table("cluster")}`).toEqual([{ prefix: name }])
      }).pipe(
        Effect.timeout("10 seconds"),
        Effect.provide(
          StatechartStorage.layerPostgres(
            { ...pgConfig(), applicationName: prefix, startupParameters: isolation },
            { prefix },
          ),
        ),
      ),
    )
  },
  15000,
)
it.each(["fence", "store"])("shares a prefix when the %s opens first", async (first) => {
  const prefix = first + "_first"
  await Effect.runPromise(
    Effect.gen(function* () {
      const fence = new ProviderFence((yield* driverStorage).db.sql, { prefix })
      if (first === "store") yield* make({ prefix })
      yield* fence.initialize()
      const grant = { ...target, epoch: 2, startId: "first" }
      yield* fence.install(grant)
      const store = yield* make({ prefix })
      yield* store.fence.mutate(grant, Effect.void)
      expect(yield* Effect.flip(store.fence.install({ ...grant, epoch: 1 }))).toMatchObject({
        operation: "StaleProviderEpoch",
      })
      // The provider keeps its row when the machine is purged and started again.
      const again = { ...target, epoch: 3, startId: "again" }
      yield* store.fence.install(again)
      expect(yield* store.fence.mutate(again, Effect.succeed("written"))).toBe("written")
      const newer = { ...again, epoch: 4 }
      yield* store.fence.install(newer)
      for (const old of [grant, again])
        expect(yield* Effect.flip(store.fence.mutate(old, Effect.void))).toMatchObject({
          operation: "StaleProviderEpoch",
        })
    }).pipe(Effect.provide(database({ prefix: "namespace_order" }))),
  )
})

it("refuses a standalone fence with the wrong primary key", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      yield* sql`CREATE TABLE malformed_provider_fences (
        chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, epoch INTEGER NOT NULL,
        start_id TEXT NOT NULL, PRIMARY KEY(instance_id))`
      expect(yield* Effect.flip(make({ prefix: "malformed" }))).toMatchObject({
        operation: "UnknownFormat",
      })
    }).pipe(Effect.provide(database({ prefix: "namespace_malformed" }))),
  )
})

it("rejects a colliding fence even when a caller skips initialize, preserving the first grant", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const actual = new ProviderFence(db.sql, { prefix: "Fence_A" })
      const alias = new ProviderFence(db.sql, { prefix: "FENCE_A" })
      const fresh = { ...target, epoch: 1, startId: "a" }
      const other = { ...fresh, epoch: 2 }
      yield* actual.initialize()
      yield* actual.install(fresh)
      expect(yield* open(alias.initialize())).toBe(expected)
      expect(yield* open(alias.install(other))).toBe(expected)
      expect(yield* open(alias.mutate(other, Effect.void))).toBe(expected)
      expect(yield* actual.mutate(fresh, Effect.succeed("original"))).toBe("original")
      const reopened = new ProviderFence(db.sql, { prefix: "FENCE_A" })
      expect(yield* open(reopened.install(other))).toBe(expected)
      expect(yield* open(reopened.mutate(other, Effect.void))).toBe(expected)
    }).pipe(Effect.provide(database({ prefix: "namespace_fence" }))),
  )
})

it("rejects a SQLite case collision on an inspector opened before the writer starts", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const earlyAlias = yield* Effect.provide(
        StatechartInspect,
        StatechartInspect.layerWith({ prefix: "cold_start" }),
        { local: true },
      )
      const earlyExact = yield* Effect.provide(
        StatechartInspect,
        StatechartInspect.layerWith({ prefix: "Cold_Start" }),
        { local: true },
      )
      const writer = yield* make({ prefix: "Cold_Start" })
      const grant = yield* writer.reserve(target)
      yield* writer.commit(target, {
        epoch: grant.epoch,
        startId: grant.startId,
        previous: 0,
        encoded: "{}",
        status: "running",
        through: 0,
        put: [],
        remove: [],
        step: {
          seq: 1,
          occurred_at: 1,
          event_json: "null",
          provenance_json: "{}",
          trace_json: "[]",
          undo_json: "[]",
        },
      })
      const expectedEarly = postgres ? /StorageError/ : /SQLiteNamespaceCaseCollision/
      expect(yield* open(earlyAlias.headCheckpoint(target))).toMatch(expectedEarly)
      expect(yield* open(earlyAlias.members(target))).toMatch(expectedEarly)
      expect(yield* open(earlyAlias.steps(target))).toMatch(expectedEarly)
      expect((yield* earlyExact.headCheckpoint(target))?.seq).toBe(1)
    }).pipe(Effect.provide(database({ prefix: "namespace_early" }))),
  )
})

it("refuses uninitialized SQLite inspection before reading a case-colliding namespace", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const earlyAlias = yield* Effect.provide(
        StatechartInspect,
        StatechartInspect.layerWith({ prefix: "cold_race" }),
        { local: true },
      )
      const queries: string[] = []
      const capture = Statement.CurrentTransformer.of((stmt) =>
        Effect.sync(() => {
          queries.push(stmt.compile()[0]!.replace(/\s+/g, " "))
          return stmt
        }),
      )
      const first = yield* Effect.exit(
        earlyAlias
          .headCheckpoint(target)
          .pipe(Effect.provideService(Statement.CurrentTransformer, capture)),
      )
      expect(Exit.isFailure(first)).toBe(true)
      expect(queries).toHaveLength(postgres ? 1 : 2)
      expect(queries[0]).toContain(postgres ? "pg_class" : "sqlite_schema")
      const writer = yield* make({ prefix: "Cold_Race" })
      const grant = yield* writer.reserve(target)
      yield* writer.commit(target, {
        epoch: grant.epoch,
        startId: grant.startId,
        previous: 0,
        encoded: "{}",
        status: "running",
        through: 0,
        put: [],
        remove: [],
        step: {
          seq: 1,
          occurred_at: 1,
          event_json: "null",
          provenance_json: "{}",
          trace_json: "[]",
          undo_json: "[]",
        },
      })
      const expectedAfter = postgres ? /StorageError/ : /SQLiteNamespaceCaseCollision/
      expect(yield* open(earlyAlias.headCheckpoint(target))).toMatch(expectedAfter)
    }).pipe(Effect.provide(database({ prefix: "namespace_cold_race" }))),
  )
})

it("refuses an incompatible store before Cluster installs tables or starts a runner", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      yield* sql`CREATE TABLE blocked_version (version INTEGER PRIMARY KEY)`
      yield* sql`INSERT INTO blocked_version VALUES(1)`
      const result = yield* Effect.flip(
        runner("blocked_worker").pipe(
          Effect.provide(StatechartStorage.layerWith({ prefix: "blocked" }), { local: true }),
        ),
      )
      expect(result).toMatchObject({ operation: "UnknownFormat", phase: "BeforeCommit" })
      expect(result.message).toContain("found 1.")
      expect(result.message).toContain("This release cannot convert it.")
      const tables = postgres
        ? yield* sql`SELECT tablename FROM pg_tables WHERE starts_with(tablename,'blocked_worker_')`
        : yield* sql`SELECT name FROM sqlite_schema WHERE name GLOB 'blocked_worker_*'`
      expect(tables).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "namespace_guard" }))),
  )
})

const schema = (search_path: string, prefix: string) =>
  StatechartStorage.layerPostgres({ ...pgConfig(), startupParameters: { search_path } }, { prefix })

it.runIf(postgres)("refuses a visible foreign queue before a tenant can consume its commands", async () => {
  const Put = Schema.TaggedStruct("Put", { text: Schema.String })
  const rules = Rules.of<typeof Document>()
  class Document extends State.Atomic<Document>()("Document", { text: Schema.optionalKey(Schema.String) }) {
    static rules = rules(this, ({ on }) => [
      on(Put).update(Document, ({ event }) => ({ text: event.text })),
    ])
  }
  const chart = Statechart.make(Document, { accepts: [Put] })
  const live = (path: string, clusterPrefix = "mc_shared", documents = "mc_documents") =>
    layerSingle({ clusterPrefix }).pipe(Layer.provideMerge(schema(path, documents)))
  const start = Effect.gen(function* () {
    yield* chart.register()
    return yield* (yield* Engine.StatechartEngine).start(chart.name, "same")
  })
  const tenant = "mc_tenant, public"
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      yield* sql`CREATE SCHEMA mc_tenant`
      yield* Effect.gen(function* () {
        yield* start
        const engine = yield* Engine.StatechartEngine
        const { sql } = (yield* driverStorage).db
        // Leave a real command in the queue for the next runner.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* engine.send(chart.name, "same", Put.make({ text: "public" }), { discard: true })
            expect(
              yield* sql`UPDATE mc_shared_messages SET deliver_at=${Date.now() + 60000}
            WHERE tag='Apply' AND NOT processed RETURNING id`,
            ).toHaveLength(1)
          }),
        )
      }).pipe(Effect.provide(live("public"), { local: true }))
      yield* sql`UPDATE mc_shared_messages SET deliver_at=NULL WHERE NOT processed`
      const result = yield* open(start.pipe(Effect.provide(live(tenant), { local: true })))
      expect(result).toContain("public.mc_shared_messages")
      expect(result).toContain("clusterPrefix")
      expect(result).toContain('current schema "mc_tenant"')
      expect(result).toContain("put their schema first in search_path")
      const unique = live(tenant, "mc_unique", "mc_unique_documents")
      expect(yield* start.pipe(Effect.provide(unique, { local: true }))).toMatchObject({
        outcome: "Started",
      })
      expect(
        yield* sql`SELECT id FROM mc_shared_messages WHERE NOT processed AND tag='Apply'`,
      ).toHaveLength(1)
      // Once the first schema owns its own tables it can safely shadow public.
      for (const path of ["mc_tenant", tenant])
        yield* start.pipe(Effect.provide(live(path), { local: true }))
      yield* Effect.gen(function* () {
        yield* chart.register()
        const engine = yield* Engine.StatechartEngine
        yield* engine
          .snapshot(chart.name, "same")
          .pipe(
            Effect.repeat({ until: (frame) => frame.seq === 2, schedule: Schedule.spaced(20) }),
            Effect.timeout("5 seconds"),
          )
      }).pipe(Effect.provide(live("public"), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_schema_probe" }))),
  )
})

it.runIf(postgres)("checks each visible SQL runner and message table before either migration", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      yield* sql`CREATE SCHEMA mc_guard`
      for (const suffix of ["migrations", "messages", "replies", "runner_migrations", "runners", "locks"]) {
        const table = "Guard_" + suffix
        yield* sql`CREATE TABLE ${sql(table)} (id INT)`
        expect(
          yield* open(
            runner("Guard").pipe(Effect.provide(schema("mc_guard, public", "mc_store"), { local: true })),
          ),
        ).toContain("public." + table)
        yield* sql`DROP TABLE ${sql(table)}`
      }
      expect(
        yield* sql`SELECT tablename FROM pg_tables WHERE schemaname='mc_guard' AND starts_with(tablename,'Guard_')`,
      ).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "mc_table_probe" }))),
  )
})

it.runIf(postgres)("serializes first starts in different schemas on the same Cluster prefix", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      yield* sql`CREATE SCHEMA mc_racing`
      const [first, second] = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('motive/cluster/mc_race',0))`
          const start = (path: string) =>
            open(
              runner("mc_race").pipe(Effect.provide(schema(path, "mc_competing"), { local: true })),
            ).pipe(Effect.forkChild)
          const waiting = (n: number) =>
            sql`SELECT w.pid FROM pg_locks w JOIN pg_locks held USING(locktype,database,classid,objid,objsubid)
            WHERE held.pid=pg_backend_pid() AND held.locktype='advisory' AND NOT w.granted`.pipe(
              Effect.repeat({ until: (rows) => rows.length === n, schedule: Schedule.spaced(20) }),
              Effect.timeout("10 seconds"),
            )
          const first = yield* start("public")
          yield* waiting(1)
          const second = yield* start("mc_racing, public")
          yield* waiting(2)
          return [first, second] as const
        }),
      )
      expect(yield* Fiber.join(first)).toBe("independent")
      expect(yield* Fiber.join(second)).toContain("public.mc_race_messages")
    }).pipe(Effect.provide(database({ prefix: "mc_race_probe" }))),
  )
})

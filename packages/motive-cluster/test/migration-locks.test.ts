import { describe, expect, it } from "@effect/vitest"
import { DatabaseSync } from "node:sqlite"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Logger, Schedule, Schema } from "effect"
import { SqlError } from "effect/sql"
import { Migration, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  openFences,
  StatechartMigration,
  StatechartStorage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { losing } from "./losing.js"

class Page extends State.Atomic<Page>()("Page", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("draft"))),
}) {}
const page = Statechart.make(Page)
const instanceId = "one"
const target = { chartName: page.name, instanceId }
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {}) {}

/** `during` runs while the machine is fenced, just before the migration commits. */
const publish = (during: Effect.Effect<void, Refused>) =>
  Migration.make({
    from: page,
    to: page,
    migrationId: "publish",
    rejection: Refused,
    migrate: () =>
      Effect.andThen(
        during,
        page.restore({
          _tag: "Running",
          configuration: [new Page({ text: "published" })],
          dispositions: [],
        }),
      ),
  })
const calls = {
  migrate: (during: Effect.Effect<void, Refused>) =>
    StatechartMigration.migrate({ instanceId, declaration: publish(during) }),
  migrateTree: (during: Effect.Effect<void, Refused>) =>
    Effect.map(
      StatechartMigration.migrateTree({
        rootId: instanceId,
        declaration: publish(during),
        child: StatechartMigration.noChildren,
      }),
      ({ root }) => root,
    ),
}

/** A database error of the author's own. */
const theirs = new SqlError.SqlError({
  // @effect-diagnostics-next-line unstableApiUsage:off
  reason: new SqlError.SqlSyntaxError({ cause: "theirs" }),
})
/** Migrate with a participant that adds this to what it writes. */
const writing = <A, E, R>(body: Effect.Effect<A, E, R>, own: Partial<StatechartMigration.PreparedWrite>) =>
  Effect.flatMap(StatechartMigration.MigrationParticipant, (participant) =>
    Effect.provideService(body, StatechartMigration.MigrationParticipant, {
      ...participant,
      decode: (read) =>
        Effect.map(participant.decode(read), (decoded) => ({
          ...decoded,
          prepare: (plan) => Effect.map(decoded.prepare(plan), (write) => ({ ...write, ...own })),
        })),
    }),
  )

const started = Effect.gen(function* () {
  yield* page.register()
  yield* Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(page.name, instanceId))
  const { db } = yield* driverStorage
  const { sql } = db
  const table = (name: string) => db.table(name)
  return {
    db,
    rename: (from: string, to: string) =>
      sql`ALTER TABLE ${table(from)} RENAME TO ${table(to)}`.pipe(Effect.orDie, Effect.asVoid),
    /** Acquire on demand from a separate connection, after the fence is open. */
    lock: (name: string) =>
      Effect.gen(function* () {
        const start = yield* Deferred.make<void>()
        const locked = yield* Deferred.make<number>()
        const release = yield* Deferred.make<void>()
        const holder = yield* Effect.forkChild(
          Deferred.await(start).pipe(
            Effect.andThen(
              sql.withTransaction(
                Effect.gen(function* () {
                  yield* sql`LOCK TABLE ${table(name)} IN EXCLUSIVE MODE`
                  const [row] = yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`
                  yield* Deferred.succeed(locked, row!.pid)
                  yield* Deferred.await(release)
                }),
              ),
            ),
          ),
        )
        const acquire = Effect.andThen(Deferred.succeed(start, undefined), Deferred.await(locked))
        const blocked = Effect.gen(function* () {
          const pid = yield* Deferred.await(locked)
          const attempts = new Set<string>()
          // Five attempts exhaust one database transaction's retry budget. The
          // next blocked UPDATE witnesses a retry by migration cleanup itself.
          yield* sql<{ attempt: string }>`SELECT xact_start::text AS attempt FROM pg_stat_activity
            WHERE application_name=${db.prefix} AND ${pid}=ANY(pg_blocking_pids(pid))
            AND query LIKE ${"UPDATE %" + db.prefix + "_" + name + "%"}`.pipe(
            Effect.repeat({
              until: (rows) => {
                for (const row of rows) attempts.add(row.attempt)
                return attempts.size > 5
              },
              schedule: Schedule.spaced("10 millis"),
            }),
            Effect.timeout("8 seconds"),
          )
        })
        return {
          acquire: Effect.asVoid(acquire),
          blocked,
          unlock: Effect.andThen(Deferred.succeed(release, undefined), Fiber.join(holder)),
        }
      }),
  }
})

describe.each(["migrate", "migrateTree"] as const)("%s", (name) => {
  const run = calls[name]
  const logs: unknown[] = []
  const logger = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel === "Error") logs.push(message)
    }),
  ])
  const layer = (test: string) =>
    Layer.merge(
      layerSingle({ clusterPrefix: `${test}_${name}_c` }).pipe(
        Layer.provideMerge(database({ prefix: `${test}_${name}`.toLowerCase() })),
      ),
      logger,
    )

  it.live("keeps its own error and names the fence that it could not close", () =>
    Effect.gen(function* () {
      logs.length = 0
      const { db, rename } = yield* started
      const error = yield* Effect.flip(
        run(Effect.andThen(rename("migration_fences", "away"), Effect.fail(new Refused()))),
      )
      expect(error).toBeInstanceOf(Refused)
      yield* rename("away", "migration_fences")
      const [fence] = yield* openFences(db, [target])
      expect(String(logs)).toContain(
        `StatechartMigration.abort({ epoch: ${JSON.stringify(fence!.migration_epoch)} })`,
      )
      yield* StatechartMigration.abort({ epoch: fence!.migration_epoch })
      expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
    }).pipe(Effect.provide(layer("open_fence"))),
  )

  it.live("reports a failed commit as StorageError", () =>
    Effect.gen(function* () {
      const { db, rename } = yield* started
      const error = yield* Effect.flip(run(rename("migration_receipts", "away")))
      expect(error).toMatchObject({ _tag: "StorageError", phase: "BeforeCommit" })
      yield* rename("away", "migration_receipts")
      expect(yield* openFences(db, [target])).toEqual([])
      expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
    }).pipe(Effect.provide(layer("commit"))),
  )

  it.live("reports a table that it cannot read before it fences anything", () =>
    Effect.gen(function* () {
      const { db, rename } = yield* started
      yield* rename("migration_receipts", "away")
      expect(yield* Effect.flip(run(Effect.void))).toMatchObject({ _tag: "StorageError", phase: "Read" })
      yield* rename("away", "migration_receipts")
      expect(yield* openFences(db, [target])).toEqual([])
    }).pipe(Effect.provide(layer("unreadable"))),
  )

  for (const [what, end] of [
    ["rejection", Effect.fail(new Refused())],
    ["defect", Effect.die(new Error("mine"))],
    ["interruption", Effect.interrupt],
  ] as const)
    it.live(`keeps its ${what} when the logger throws`, () =>
      Effect.gen(function* () {
        const { db, rename } = yield* started
        const expected = yield* Effect.exit(run(end))
        let told = 0
        const broken = Logger.make(({ logLevel }) => {
          if (logLevel !== "Error") return
          told++
          throw new Error("The logger is broken")
        })
        const exit = yield* Effect.exit(
          Effect.provide(
            run(Effect.andThen(rename("migration_fences", "away"), end)),
            Logger.layer([broken]),
          ),
        )
        expect(told).toBe(1)
        const reasons = (all: typeof exit) =>
          Exit.isFailure(all) &&
          all.cause.reasons.map((r) =>
            Cause.isFailReason(r) ? r.error : Cause.isDieReason(r) ? r.defect : r._tag,
          )
        expect(reasons(exit)).toEqual(reasons(expected))
        yield* rename("away", "migration_fences")
        expect(yield* openFences(db, [target])).toHaveLength(1)
      }).pipe(Effect.provide(layer("logger_" + what.slice(0, 3)))),
    )

  it.live("gives a participant's own database error back as it is", () =>
    Effect.gen(function* () {
      const { db } = yield* started
      for (const own of [{ writeSidecars: Effect.fail(theirs) }, { lockProviders: Effect.fail(theirs) }]) {
        const error = yield* Effect.flip(writing(run(Effect.void), own))
        expect(error).toBe(theirs)
        expect(yield* openFences(db, [target])).toEqual([])
      }
      expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
    }).pipe(Effect.provide(layer("participant"))),
  )

  for (const whose of ["storage", "a participant"] as const)
    it.live(`leaves nothing in a caller's transaction when a statement of ${whose} fails`, () =>
      Effect.gen(function* () {
        logs.length = 0
        const { db, rename } = yield* started
        const store = yield* driverStorage
        const before = yield* store.head(target)
        const failing = Effect.asVoid(db.sql`SELECT * FROM ${db.table("missing")}`)
        yield* db.sql.withTransaction(
          Effect.gen(function* () {
            if (whose === "storage") {
              yield* Effect.flip(run(rename("migration_receipts", "away")))
              yield* rename("away", "migration_receipts")
            } else yield* Effect.flip(writing(run(Effect.void), { writeSidecars: failing }))
          }),
        )
        expect((yield* store.head(target))?.seq).toBe(before?.seq)
        expect(yield* openFences(db, [target])).toEqual([])
        expect(logs).toEqual([])
        expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
      }).pipe(Effect.provide(layer(whose === "storage" ? "outer_own" : "outer_theirs"))),
    )

  it.live("preserves a participant's errors together with a defect", () =>
    Effect.gen(function* () {
      const { db } = yield* started
      const problem = new Engine.StorageError({
        ...target,
        operation: "MigrationFenceActive",
        phase: "BeforeCommit",
        evidence: [],
      })
      const defect = new Error("participant")
      const cause = Cause.combine(Cause.combine(Cause.fail(problem), Cause.die(defect)), Cause.fail(theirs))
      const exit = yield* Effect.exit(writing(run(Effect.void), { writeSidecars: Effect.failCause(cause) }))
      expect(Exit.isFailure(exit) && exit.cause.reasons).toEqual(cause.reasons)
      expect(yield* openFences(db, [target])).toEqual([])
    }).pipe(Effect.provide(layer("compound"))),
  )

  it.live("a caught read failure leaves the caller's transaction usable", () =>
    Effect.gen(function* () {
      const { db, rename } = yield* started
      yield* rename("migration_receipts", "away")
      yield* db.sql.withTransaction(
        Effect.gen(function* () {
          expect(yield* Effect.flip(run(Effect.void))).toMatchObject({
            _tag: "StorageError",
            phase: "Read",
          })
          yield* db.sql`SELECT 1`
        }),
      )
      yield* rename("away", "migration_receipts")
    }).pipe(Effect.provide(layer("outer_read"))),
  )

  // Both calls read the same time on the test clock.
  it.effect("leaves the fence of the next try alone after an operator closed its own", () =>
    Effect.gen(function* () {
      const { db } = yield* started
      const paused = Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const end = yield* Deferred.make<void, Refused>()
        const migration = yield* Effect.forkChild(
          run(Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(end))),
        )
        yield* Deferred.await(entered)
        return { migration, end }
      })
      const first = yield* paused
      const [fence] = yield* openFences(db, [target])
      yield* StatechartMigration.abort({ epoch: fence!.migration_epoch })
      const second = yield* paused
      yield* Deferred.fail(first.end, new Refused())
      expect(yield* Effect.flip(Fiber.join(first.migration))).toBeInstanceOf(Refused)
      expect(yield* openFences(db, [target])).toHaveLength(1)
      yield* Deferred.succeed(second.end, undefined)
      expect(yield* Fiber.join(second.migration)).toMatchObject({ _tag: "Migrated" })
    }).pipe(Effect.provide(layer("given_up"))),
  )

  // SQLite waits for another process itself, and nothing else can run meanwhile.
  describe.runIf(!postgres)("on SQLite", () => {
    it.live("waits for a busy database once", () => {
      const filename = join(tmpdir(), `busy-${name}-${process.pid}.sqlite`)
      return Effect.gen(function* () {
        logs.length = 0
        const { db } = yield* started
        const other = yield* Effect.acquireRelease(
          Effect.sync(() => new DatabaseSync(filename)),
          (db) => Effect.sync(() => db.close()),
        )
        const busy = Effect.sync(() => other.exec("BEGIN IMMEDIATE"))
        const error = yield* Effect.flip(run(Effect.andThen(busy, Effect.fail(new Refused()))))
        expect(error).toBeInstanceOf(Refused)
        other.exec("ROLLBACK")
        expect(yield* openFences(db, [target])).toHaveLength(1)
        expect(logs).toHaveLength(1)
      }).pipe(
        Effect.provide(
          Layer.merge(
            layerSingle({ clusterPrefix: `busy_${name}_c` }).pipe(
              Layer.provideMerge(
                StatechartStorage.layerSqlite(
                  { filename, busyTimeout: "25 millis" },
                  { prefix: `busy_${name}`.toLowerCase() },
                ),
              ),
            ),
            logger,
          ),
        ),
      )
    })
  })

  // SQLite has one writer, in this process.
  describe.runIf(postgres)("while another transaction holds a lock", () => {
    it.live(
      "closes its fence when the lock is gone",
      () =>
        Effect.gen(function* () {
          const { db, lock } = yield* started
          const { acquire, blocked, unlock } = yield* lock("migration_fences")
          const migration = yield* Effect.forkChild(
            run(Effect.andThen(acquire, Effect.fail(new Refused()))),
          )
          yield* blocked
          yield* unlock
          const error = yield* Effect.flip(Fiber.join(migration))
          expect(error).toBeInstanceOf(Refused)
          expect(yield* openFences(db, [target])).toEqual([])
          expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
        }).pipe(Effect.provide(layer("fence_lock"))),
      15_000,
    )

    it.live(
      "reports a commit that could not get it as StorageError",
      () =>
        Effect.gen(function* () {
          const { lock } = yield* started
          const { acquire, unlock } = yield* lock("migration_receipts")
          expect(yield* Effect.flip(run(acquire))).toMatchObject({
            _tag: "StorageError",
            operation: "SQL/LockTimeoutError",
          })
          yield* unlock
          expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
        }).pipe(Effect.provide(layer("commit_lock"))),
      15_000,
    )
  })

  describe.runIf(postgres)("when the connection is lost", () => {
    /** The answer to one COMMIT is lost. `during` runs before the migration hears of it. */
    const losingAnswer = <A, E, R>(
      test: string,
      body: (server: {
        readonly fences: string
        /** Migrate, and lose the answer to the COMMIT of the transaction with this text. */
        readonly lose: <A1, E1, R1, A2, E2, R2>(
          text: string,
          migration: Effect.Effect<A1, E1, R1>,
          during: Effect.Effect<A2, E2, R2>,
        ) => Effect.Effect<readonly [Exit.Exit<A1, E1>, A2], E2, R1 | R2>
      }) => Effect.Effect<A, E, R>,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          logs.length = 0
          const wire = yield* losing
          const prefix = `${test}_${name}`.toLowerCase()
          const lost = yield* Deferred.make<() => void>()
          wire.lose = (drop) => Deferred.doneUnsafe(lost, Effect.succeed(drop))
          const storage = StatechartStorage.layerPostgres(
            { ...pgConfig(), port: wire.port, prepare: false },
            { prefix },
          )
          return yield* body({
            fences: `"${prefix}_migration_fences"`,
            lose: (text, migration, during) =>
              Effect.gen(function* () {
                wire.text = text
                const first = yield* Effect.forkChild(migration)
                const drop = yield* Effect.timeout(Deferred.await(lost), "5 seconds").pipe(Effect.orDie)
                const seen = yield* Effect.ensuring(during, Effect.sync(drop))
                expect(wire.cuts).toBe(1)
                return [yield* Fiber.await(first), seen] as const
              }),
          }).pipe(
            Effect.provide(
              Layer.merge(
                Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" }), storage),
                logger,
              ),
            ),
          )
        }),
      )
    const unknown = { _tag: "Fail", error: { _tag: "StorageError", phase: "Unknown" } }

    it.live("leaves the fence of the next caller alone", () =>
      losingAnswer("lost_release", ({ fences, lose }) =>
        Effect.gen(function* () {
          const { db } = yield* started
          const [exit, next] = yield* lose(
            `UPDATE ${fences}`,
            run(Effect.fail(new Refused())),
            Effect.gen(function* () {
              const entered = yield* Deferred.make<void>()
              const go = yield* Deferred.make<void>()
              const second = yield* Effect.forkChild(
                run(Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(go))),
              )
              yield* Deferred.await(entered)
              return { second, go }
            }),
          )
          expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([{ error: { _tag: "Refused" } }])
          expect(yield* openFences(db, [target])).toHaveLength(1)
          yield* Deferred.succeed(next.go, undefined)
          expect(yield* Fiber.join(next.second)).toMatchObject({ _tag: "Migrated" })
        }),
      ),
    )

    it.live("names the fence that it may have left", () =>
      losingAnswer("lost_reserve", ({ fences, lose }) =>
        Effect.gen(function* () {
          const { db } = yield* started
          const [exit, [fence]] = yield* lose(
            `INSERT INTO ${fences}`,
            run(Effect.void),
            openFences(db, [target]),
          )
          expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([unknown])
          expect(String(logs)).toContain(`abort({ epoch: ${JSON.stringify(fence!.migration_epoch)} })`)
          yield* StatechartMigration.abort({ epoch: fence!.migration_epoch })
          expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
        }),
      ),
    )

    it.live("says that it may have been saved", () =>
      losingAnswer("lost_commit", ({ fences, lose }) =>
        Effect.gen(function* () {
          yield* started
          const receipts = fences.replace("fences", "receipts")
          const [exit] = yield* lose(`INSERT INTO ${receipts}`, run(Effect.void), Effect.void)
          expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([unknown])
          expect(yield* run(Effect.void)).toMatchObject({ _tag: "AlreadyMigrated" })
          expect(logs).toEqual([])
        }),
      ),
    )

    it.live("reports a commit that PostgreSQL cut off as StorageError", () =>
      Effect.gen(function* () {
        const { db } = yield* started
        const { sql } = db
        const cut = db.table("cut_off")
        const receipts = db.table("migration_receipts")
        yield* sql`CREATE FUNCTION ${cut}() RETURNS trigger LANGUAGE plpgsql AS
          'BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NEW; END'`
        yield* sql`CREATE TRIGGER cut BEFORE INSERT ON ${receipts} FOR EACH ROW EXECUTE FUNCTION ${cut}()`
        const exit = yield* Effect.exit(run(Effect.void))
        yield* sql`DROP TRIGGER cut ON ${receipts}`
        expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([
          { _tag: "Fail", error: { _tag: "StorageError" } },
        ])
        expect(yield* openFences(db, [target])).toEqual([])
        expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
      }).pipe(Effect.provide(layer("cut_off"))),
    )
  })
})

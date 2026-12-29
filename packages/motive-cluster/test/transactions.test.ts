import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Deferred, Effect, Fiber, Layer, Option, PrimaryKey, Schedule, Schema } from "effect"
import { MessageStorage } from "effect/cluster"
import { expect, it } from "vitest"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Tap = Schema.TaggedStruct("Tap", {})
const rules = Rules.of<typeof Counter>()
class Counter extends State.Atomic<Counter>()("Counter", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Tap).update(Counter, ({ state }) => ({ count: state.count + 1 })),
  ])
}
const counter = Statechart.make(Counter, { accepts: [Tap] })

// A sequence witnesses real rollback attempts. The trigger runs at the end
// of the domain writes, so retrying the last statement alone cannot pass.
for (const code of ["40001", "40P01", "55P03"])
  for (const deferred of [false, true]) {
    it.runIf(postgres)(
      "rolls back and recomputes the whole persisted request on PostgreSQL " +
        code +
        (deferred ? " at COMMIT" : " at INSERT"),
      async () => {
        const prefix = (deferred ? "y" : "x") + code.toLowerCase()
        const layer = layerSingle({ clusterPrefix: prefix + "c" }).pipe(
          Layer.provideMerge(database({ prefix })),
        )
        await Effect.runPromise(
          Effect.gen(function* () {
            const store = yield* driverStorage
            const engine = yield* Engine.StatechartEngine
            const { db } = store
            const { sql } = db
            const seq = prefix + "_calls"
            yield* counter.register()
            yield* engine.start(counter.name, "one")
            yield* sql`CREATE SEQUENCE ${sql(seq)}`
            yield* sql`CREATE FUNCTION ${sql(prefix + "_abort")}() RETURNS trigger AS ${sql.literal(`$$
        BEGIN
          IF current_setting('lock_timeout') <> '250ms' OR current_setting('statement_timeout') <> '5s' THEN
            RAISE EXCEPTION 'transaction budgets missing';
          END IF;
          IF nextval('${seq}') = 1 THEN
            RAISE EXCEPTION 'first attempt' USING ERRCODE='${code}';
          END IF;
          RETURN NEW;
        END $$`)} LANGUAGE plpgsql`
            yield* sql`CREATE CONSTRAINT TRIGGER reject_first AFTER INSERT ON ${db.table("receipts")}
        ${sql.literal(deferred ? "DEFERRABLE INITIALLY DEFERRED" : "NOT DEFERRABLE")} FOR EACH ROW EXECUTE FUNCTION ${sql(prefix + "_abort")}()`
            const result = yield* engine.send(counter.name, "one", Tap.make({}), { messageId: "key" })
            expect(result).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
            expect((yield* sql<{ n: number }>`SELECT last_value::int AS n FROM ${sql(seq)}`)[0]?.n).toBe(2)
            const frame = yield* engine.snapshot(counter.name, "one")
            expect(Option.getOrThrow(frame.at(Counter)).count).toBe(1)
            expect(
              (yield* store.inspect.steps({ chartName: counter.name, instanceId: "one" })).map(
                (s) => s.seq,
              ),
            ).toEqual([1, 2])
            expect(
              yield* engine.send(counter.name, "one", Tap.make({}), { messageId: "key" }),
            ).toMatchObject({ key: "key", position: { seq: 2 } })
          }).pipe(Effect.provide(layer), Effect.timeout("8 seconds")),
        )
      },
      12000,
    )
  }
it.runIf(postgres)(
  "applies a discarded send that has to wait for the machine's row",
  async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        yield* counter.register()
        yield* engine.start(counter.name, "one")
        const held = yield* Deferred.make<number>()
        const release = yield* Deferred.make<void>()
        const { sql } = db
        const holder = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<{
                pid: number
              }>`SELECT pg_backend_pid() AS pid FROM ${db.table("heads")} FOR SHARE`
              yield* Deferred.succeed(held, row!.pid)
              yield* Deferred.await(release)
            }),
          ),
        )
        const pid = yield* Deferred.await(held)
        yield* engine.send(counter.name, "one", Tap.make({}), { discard: true })
        // Only the discarded Apply is in flight. See its head read block again
        // in a new transaction after the first lock timeout.
        const attempts = new Set<string>()
        yield* sql<{ attempt: string }>`SELECT xact_start::text AS attempt FROM pg_stat_activity
          WHERE application_name=${db.prefix} AND ${pid}=ANY(pg_blocking_pids(pid))
          AND query LIKE '%manifest_digest%row_wait_heads%FOR UPDATE%'`.pipe(
          Effect.repeat({
            until: (rows) => {
              for (const row of rows) attempts.add(row.attempt)
              return attempts.size >= 2
            },
            schedule: Schedule.spaced("10 millis"),
          }),
          Effect.timeout("4 seconds"),
        )
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(holder)
        yield* engine.send(counter.name, "one", Tap.make({}))
        const frame = yield* engine.snapshot(counter.name, "one")
        expect(Option.getOrThrow(frame.at(Counter)).count).toBe(2)
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: "row_wait_c" }).pipe(
            Layer.provideMerge(database({ prefix: "row_wait" })),
          ),
        ),
        Effect.timeout("8 seconds"),
      ),
    )
  },
  12000,
)
it("retries only the outermost transaction, and only on PostgreSQL", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const messages = yield* MessageStorage.MessageStorage
      const attempts = postgres ? 5 : 1
      let count = 0
      const busy = Effect.suspend(() => {
        count++
        return new Engine.StorageError({
          chartName: counter.name,
          instanceId: "one",
          operation: "SQL/LockTimeoutError",
          phase: "BeforeCommit",
          evidence: [],
        })
      })
      for (const unit of [
        db.transaction(busy),
        messages.withTransaction(busy),
        db.transaction(db.transaction(busy)),
        db.transaction(messages.withTransaction(busy)),
      ]) {
        count = 0
        expect((yield* Effect.exit(unit))._tag).toBe("Failure")
        expect(count).toBe(attempts)
      }
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "outermost_c" }).pipe(
          Layer.provideMerge(database({ prefix: "outermost" })),
        ),
      ),
    ),
  )
})
it.skipIf(postgres)("waits once for a busy SQLite database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "motive-busy-"))
  const filename = join(dir, "busy.sqlite")
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* driverStorage
        const other = new DatabaseSync(filename)
        other.exec("BEGIN IMMEDIATE")
        const start = performance.now()
        const error = yield* Effect.flip(db.transaction(db.sql`SELECT 1`))
        const waited = performance.now() - start
        other.close()
        expect(error).toMatchObject({ reason: { _tag: "LockTimeoutError" } })
        // Five waits would take at least 1500 ms.
        expect(waited).toBeLessThan(1200)
      }).pipe(Effect.provide(StatechartStorage.layerSqlite({ filename, busyTimeout: 300 }))),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
it("refuses two independent clients at construction", async () => {
  const storage = database({ prefix: "one_client" })
  const extra = database({ prefix: "two_clients" })
  const shared = layerSingle({ clusterPrefix: "shared" }).pipe(Layer.provide(storage))
  // Supply just the first Storage and override its SqlClient with another.
  const isolated = Layer.effect(StatechartStorage, StatechartStorage).pipe(Layer.provide(storage))
  const mismatched = layerSingle({ clusterPrefix: "mismatch" }).pipe(
    Layer.provide(Layer.merge(extra, isolated)),
  )
  await expect(Effect.runPromise(Effect.provide(Effect.void, mismatched))).rejects.toThrow(
    /SharedSqlClient/,
  )
  await Effect.runPromise(Effect.provide(Effect.void, shared))
})

const Note = Schema.TaggedStruct("Note", { text: Schema.NonEmptyString })
class KeyedNote
  extends Schema.TaggedClass<KeyedNote, { readonly brand: unique symbol }>()("KeyedNote", {
    id: Schema.NonEmptyString,
    text: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const noteRules = Rules.of<typeof Notebook>()
class Notebook extends State.Atomic<Notebook>()("Notebook", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = noteRules(this, ({ on }) => [
    on(Note).update(Notebook, ({ state, event }) => ({ log: state.log + event.text })),
    on(KeyedNote).update(Notebook, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
const notebook = Statechart.make(Notebook, { accepts: [Note, KeyedNote] })

it("replays raw symbol-keyed unkeyed events across awaited, discarded and restarted durable sends (I-ENG-037)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "motive-sym-"))
  const file = join(dir, "durable.sqlite")
  const prefix = "sym_key"
  const open = () =>
    layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }, file)))
  const withSym = (text: string, key: string) => ({
    _tag: "Note",
    text,
    [Engine.EventPrimaryKeyTypeId]: key,
  })
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* notebook.register()
        yield* engine.start(notebook.name, "doc")
        const first = yield* engine.send(notebook.name, "doc", withSym("A", "sym-awaited"))
        expect(first).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
        expect(yield* engine.send(notebook.name, "doc", withSym("A", "sym-awaited"))).toMatchObject({
          outcome: "Handled",
          key: "sym-awaited",
          position: { seq: 2 },
        })
        expect(
          (yield* Effect.flip(engine.send(notebook.name, "doc", withSym("B", "sym-awaited"))))._tag,
        ).toBe("Conflict")
        expect(
          (yield* Effect.flip(
            engine.send(notebook.name, "doc", withSym("A", "sym-awaited"), { messageId: "other" }),
          ))._tag,
        ).toBe("MalformedEvent")

        yield* engine.send(notebook.name, "doc", withSym("B", "sym-discard"), { discard: true })
        // Barrier: awaited send proves the preceding persisted discard has committed in order.
        const after = yield* engine.send(notebook.name, "doc", withSym("B", "sym-discard"))
        expect(after).toMatchObject({ outcome: "Handled", key: "sym-discard", position: { seq: 3 } })
        // Conflicting discard does not apply or park; awaited send observes Conflict directly.
        yield* engine.send(notebook.name, "doc", withSym("C", "sym-discard"), { discard: true })
        expect(
          (yield* Effect.flip(engine.send(notebook.name, "doc", withSym("C", "sym-discard"))))._tag,
        ).toBe("Conflict")

        const badKeyed = {
          _tag: "KeyedNote",
          id: "real-id",
          text: "X",
          [Engine.EventPrimaryKeyTypeId]: "wrong-id",
        }
        expect((yield* Effect.flip(engine.send(notebook.name, "doc", badKeyed)))._tag).toBe(
          "MalformedEvent",
        )
        expect(
          (yield* Effect.flip(engine.send(notebook.name, "doc", badKeyed, { discard: true })))._tag,
        ).toBe("MalformedEvent")
        const frame = yield* engine.snapshot(notebook.name, "doc")
        expect(frame.seq).toBe(3)
        expect(Option.getOrThrow(frame.at(Notebook)).log).toBe("AB")
      }).pipe(Effect.provide(open()), Effect.timeout("8 seconds")),
    )

    // Restart with a fresh runner over the same durable storage and verify both receipts replay.
    await Effect.runPromise(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* notebook.register()
        expect(yield* engine.send(notebook.name, "doc", withSym("A", "sym-awaited"))).toMatchObject({
          outcome: "Handled",
          key: "sym-awaited",
          position: { seq: 2 },
        })
        expect(yield* engine.send(notebook.name, "doc", withSym("B", "sym-discard"))).toMatchObject({
          outcome: "Handled",
          key: "sym-discard",
          position: { seq: 3 },
        })
        expect(
          (yield* Effect.flip(engine.send(notebook.name, "doc", withSym("Z", "sym-discard"))))._tag,
        ).toBe("Conflict")
        const frame = yield* engine.snapshot(notebook.name, "doc")
        expect(frame.seq).toBe(3)
        expect(Option.getOrThrow(frame.at(Notebook)).log).toBe("AB")
      }).pipe(Effect.provide(open()), Effect.timeout("8 seconds")),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

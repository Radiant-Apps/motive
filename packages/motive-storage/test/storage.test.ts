import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PgClient } from "@effect/sql-pg"
import { DateTime, Option, Deferred, Effect, Exit, Fiber, Layer, Schedule } from "effect"
import { Statement } from "effect/sql"
import { expectTypeOf } from "expect-type"
import { expect, it } from "vitest"
import { Delivery, Identity } from "@radiantops/motive/driver"
import {
  Births,
  Purge,
  StatechartStorage,
  StatechartInspect,
  Steps,
  rawSteps,
  identifier,
  make,
  projections,
  ProviderFence,
  type Commit,
  type Reserved,
  type Target,
  driverStorage,
} from "../src/internal.js"
import { database, pgConfig, postgres } from "./backend.js"

const target = { chartName: "Ticket", instanceId: "42" }
const config = { prefix: "test_storage", redeliveryWindowMs: 0, stepRetention: 1 }
function change({ epoch, startId }: Omit<Reserved, keyof Target>, seq: number): Commit {
  return {
    epoch,
    startId,
    previous: seq - 1,
    encoded: "{}",
    status: "running",
    through: 0,
    step: {
      seq,
      occurred_at: seq,
      event_json: "{}",
      provenance_json: '{"_tag":"ExternalAdmission","admissionId":"test"}',
      trace_json: "[]",
      undo_json: "[]",
    },
    put: [{ mount_id: "M", member_key: JSON.stringify("k"), member_json: JSON.stringify({ seq }) }],
    remove: [],
  }
}
it("rejects unsafe identifiers before a connection is used", () => {
  expect(identifier("x".repeat(32))).toHaveLength(32)
  for (const invalid of ["", "x".repeat(33), "1", "state; drop", "a\n", "🌠"])
    expect(() => identifier(invalid)).toThrow(/SQL identifier/)
})
it("installs once and fences writes before and after the first successor change", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const inspect = yield* StatechartInspect
      const second = yield* make(config)
      const a = yield* store.reserve(target)
      yield* store.fence.install(a)
      expect(yield* inspect.headCheckpoint(target)).toBeUndefined()
      yield* store.commit(target, change(a, 1))
      const b = yield* second.reserve(target)
      yield* store.fence.install(b)
      expect(b.epoch).toBe(a.epoch + 1)
      expect(b.startId).toBe(a.startId)
      let writes = 0
      for (const n of [2, 3]) {
        expect(Exit.isFailure(yield* Effect.exit(store.commit(target, change(a, n))))).toBe(true)
        expect(
          Exit.isFailure(
            yield* Effect.exit(
              store.fence.mutate(
                a,
                Effect.sync(() => writes++),
              ),
            ),
          ),
        ).toBe(true)
        yield* store.commit(target, change(b, n))
      }
      expect(writes).toBe(0)
      expect((yield* inspect.members(target)).map((x) => x.member)).toEqual([{ seq: 3 }])
      expect((yield* inspect.steps(target)).map((x) => x.seq)).toEqual([3])
      expect(
        (yield* inspect.instancesByStatus({ chartName: "Ticket", status: "running" })).map((x) => x.seq),
      ).toEqual([3])
      const receipt = {
        outcome: "Handled" as const,
        position: { chart: "Ticket", instance: "42", seq: 1 },
        key: "old",
        address: "Edit",
        contentDigest: "a".repeat(64),
        expiresAt: 50,
      }
      yield* store.record(receipt)
      expect(yield* store.receipt(target, "Edit", "old", receipt.contentDigest, 49)).toEqual(receipt)
      expect(yield* store.receipt(target, "Edit", "old", "b".repeat(64), 49)).toMatchObject({
        _tag: "Conflict",
      })
      for (const now of [50, 49])
        expect(yield* store.receipt(target, "Edit", "old", receipt.contentDigest, now)).toMatchObject({
          _tag: "ReceiptExpired",
        })
      const rollback = yield* Effect.exit(
        store.db.transaction(Effect.andThen(store.commit(target, change(b, 4)), Effect.fail("abort"))),
      )
      expect(Exit.isFailure(rollback)).toBe(true)
      expect((yield* inspect.headCheckpoint(target))?.seq).toBe(3)
    }).pipe(Effect.provide(database(config))),
  )
})

it("rejects unknown stored undo operations and reads fractional timer deadlines", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const inspect = yield* StatechartInspect
      const grant = yield* store.reserve(target)
      const next = change(grant, 1)
      const undo_json = JSON.stringify({
        fields: [{ path: ["states", "ticket", "note"], spliceV2: [1] }],
        removed: [],
        replaced: [],
        changed: [],
      })
      yield* store.commit(target, { ...next, step: { ...next.step, undo_json } })
      expect(yield* Effect.flip(inspect.steps(target))).toMatchObject({
        _tag: "StorageError",
        phase: "Read",
      })
      yield* store.duties.enqueue([
        {
          id: "timer",
          action_index: 0,
          chart_name: target.chartName,
          instance_id: target.instanceId,
          source: "Step",
          seq: 1,
          kind: "Timer",
          destination: "Reminder",
          lane: null,
          payload_json: "{}",
          next_deliver_at: 60_000.5,
        },
      ])
      const [timer] = yield* inspect.outboxPending(target)
      expect(DateTime.toEpochMillis(Option.getOrThrow(timer!.nextDeliverAt))).toBe(60_000.5)
    }).pipe(Effect.provide(database({ prefix: "inspect_timer" }))),
  ))

it("projects an existing namespace through a read-only client without registering or waking a chart", async () => {
  const options = { prefix: "audit_only" }
  await Effect.runPromise(
    Effect.gen(function* () {
      const storage = yield* driverStorage
      const { sql, pg } = storage.db
      const first = yield* storage.reserve(target)
      yield* storage.commit(target, change(first, 1))
      const queries: string[] = []
      const capture: Statement.Transformer = (stmt) =>
        Effect.sync(() => {
          queries.push(stmt.compile()[0])
          return stmt
        })
      const read = Effect.gen(function* () {
        const inspect = yield* StatechartInspect
        const absent = { ...target, instanceId: "absent" }
        expect(yield* inspect.headCheckpoint(absent)).toBeUndefined()
        expect((yield* inspect.headCheckpoint(target))?.seq).toBe(1)
        expect(yield* inspect.members(target)).toHaveLength(1)
        expect(yield* inspect.steps(target)).toHaveLength(1)
        expect(yield* inspect.outboxPending(target)).toEqual([])
        expect(yield* inspect.parkJournal(target)).toEqual([])
        expect(yield* inspect.instancesByStatus({ chartName: "Ticket", status: "running" })).toEqual([
          {
            ...target,
            status: "running",
            seq: 1,
            updatedAt: DateTime.makeUnsafe(1),
            incidentId: Option.none(),
          },
        ])
      }).pipe(
        Effect.provide(StatechartInspect.layerWith(options)),
        Effect.provideService(Statement.CurrentTransformer, capture),
      )
      if (pg) yield* sql.withTransaction(Effect.andThen(sql`SET TRANSACTION READ ONLY`, read))
      else {
        yield* sql`PRAGMA query_only=ON`
        yield* read
      }
      // Both check the catalog and marker. SQLite also checks identifier spelling.
      expect(queries).toHaveLength(pg ? 9 : 10)
      expect(queries[0]?.includes("sqlite_schema")).toBe(!pg)
      for (const query of queries) expect(query).toMatch(/^SELECT /)
      expect(yield* sql`SELECT instance_id FROM audit_only_heads`).toEqual([{ instance_id: "42" }])
    }).pipe(Effect.provide(database(options))),
  )
})

it("checks the exact child birth, shared ancestor lineage and closed parent fence in a direct checkpoint write", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const storage = yield* driverStorage
      const { db } = storage
      const root = yield* storage.reserve(target)
      yield* storage.commit(target, change(root, 1))
      function birth(owner: typeof target, ancestors: readonly (typeof target)[], chartName: string) {
        const ref = Delivery.ref(owner.chartName, owner.instanceId, "mount", "same", 1, 0, 1)
        const child = { chartName, instanceId: Identity.child({ ref, attempt: 1 }) }
        const row: Births.Birth = {
          parent_chart: owner.chartName,
          parent_instance: owner.instanceId,
          child_chart: child.chartName,
          child_instance: child.instanceId,
          mount_id: "mount",
          member_key: JSON.stringify("same"),
          generation: ref,
          attempt: 1,
          input_json: "null",
          delegations_json: "{}",
          ancestors_json: JSON.stringify(ancestors),
          depth: 0,
          parent_seq: 1,
        }
        return { child, row }
      }
      const a = birth(target, [target], "Child")
      const b = birth(a.child, [target, a.child], "Grandchild")
      yield* db.transaction(Births.create(db, [a.row, b.row], []))
      expect((yield* Effect.result(db.transaction(Births.create(db, [a.row], []))))._tag).toBe("Failure")
      yield* storage.commit(a.child, change(yield* storage.reserve(a.child), 1))
      const grant = yield* storage.reserve(b.child)
      yield* storage.commit(b.child, change(grant, 1))
      yield* db.transaction(Births.create(db, [], [a.child]))
      expect(yield* Effect.flip(storage.commit(b.child, change(grant, 2)))).toMatchObject({
        operation: "OwnershipFenceClosed",
      })
      const forged = change(grant, 2)
      expect(
        yield* Effect.flip(
          storage.commit(b.child, {
            ...forged,
            step: { ...forged.step, event_json: '{"_tag":"Expire"}' },
          }),
        ),
      ).toMatchObject({ operation: "OwnershipFenceClosed" })
      expect((yield* storage.head(b.child))?.seq).toBe(1)
      yield* storage.commit(b.child, { ...change(grant, 2), status: "cancelled" })
      expect((yield* storage.head(b.child))?.status).toBe("cancelled")
      const saved = { ...(yield* Births.lookup(db, b.child)), input_json: yield* Births.input(db, b.child) }
      expect(saved).toEqual(b.row)
    }).pipe(Effect.provide(database({ prefix: "lineage" }))),
  )
})

it("skips an ordered lane behind an exhausted delivery until the head is redriven", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const owner = yield* store.reserve(target)
      const { duties } = store
      yield* duties.enqueue(
        ["first", "second"].map((id, action_index) => ({
          id,
          action_index,
          chart_name: target.chartName,
          instance_id: target.instanceId,
          source: "Step" as const,
          seq: 1,
          kind: "Emit",
          destination: "Notify",
          lane: "Notify",
          payload_json: "{}",
          next_deliver_at: null,
        })),
      )
      const first = yield* duties.claim(owner, 0)
      expect(first.map((row) => row.id)).toEqual(["first"])
      yield* duties.release(owner, first[0]!, undefined, "[]")
      expect(yield* duties.live(target.chartName, "", 0)).toEqual([])
      expect(yield* duties.claim(owner, 0)).toEqual([])
      yield* duties.redrive(target, ["first"])
      expect(yield* duties.live(target.chartName, "", 0)).toMatchObject([
        { instance_id: target.instanceId },
      ])
      expect((yield* duties.claim(owner, 0)).map((row) => row.id)).toEqual(["first"])
    }).pipe(Effect.provide(database({ prefix: "lane_head" }))),
  ))

it("respects the sender's write lock while consuming a claimed emission and invalidates other claims on takeover", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const storage = yield* driverStorage
      const { db, duties } = storage
      const sender = { chartName: "Emitter", instanceId: "source" }
      const owner = yield* storage.reserve(sender)
      yield* storage.reserve(target)
      const pair = ["inflight", "late"].map((id, i) => ({
        id,
        chart_name: sender.chartName,
        instance_id: sender.instanceId,
        source: "Step" as const,
        seq: 1,
        action_index: i,
        kind: "ChildEmit",
        destination: "parent",
        lane: null,
        payload_json: "{}",
        next_deliver_at: null,
      }))
      yield* duties.enqueue(pair)
      expect(yield* duties.claim(owner, 0)).toHaveLength(2)
      const held = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let holding = false
      const writer = yield* Effect.forkChild(
        db.transaction(
          Effect.gen(function* () {
            yield* storage.head(sender, "write")
            holding = true
            yield* Deferred.succeed(held, undefined)
            yield* Deferred.await(release)
            holding = false
          }),
        ),
      )
      yield* Deferred.await(held)
      const consume = db.transaction(
        Effect.gen(function* () {
          expect(holding).toBe(postgres)
          yield* storage.head(target, "write")
          return yield* duties.take("inflight", owner.epoch, 1)
        }),
      )
      const reader = yield* Effect.forkChild(
        consume.pipe(Effect.ensuring(Deferred.succeed(release, undefined))),
        { startImmediately: true },
      )
      if (!postgres) yield* Deferred.succeed(release, undefined)
      const consumed = yield* Fiber.join(reader)
      yield* Fiber.join(writer)
      expect(consumed?.id).toBe("inflight")
      const next = yield* storage.reserve(sender)
      expect(yield* db.transaction(duties.take("late", owner.epoch, 1))).toBeUndefined()
      const [reclaimed] = yield* duties.claim(next, 0)
      expect(reclaimed).toMatchObject({ id: "late", attempts: 2, claim_epoch: next.epoch })
      expect(yield* db.transaction(duties.take("late", owner.epoch, 1))).toBeUndefined()
      expect((yield* db.transaction(duties.take("late", next.epoch, 2)))?.id).toEqual("late")
      expect(yield* duties.list(sender)).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "claim_race" })), Effect.timeout("6 seconds")),
  )
})

it("allows independent deliveries and child stops while a decision is parked", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const storage = yield* driverStorage
      const { db, duties } = storage
      const { sql } = db
      const old = yield* storage.reserve(target)
      const owner = yield* storage.reserve(target)
      const rows = [
        // The last runner stopped during one. Another met a database error.
        { id: "begun", kind: "Release", status: "delivering", attempts: 1, epoch: old.epoch },
        { id: "returned", kind: "Release", status: "pending", attempts: 1, epoch: null },
        { id: "running", kind: "Release", status: "delivering", attempts: 1, epoch: owner.epoch },
        { id: "new", kind: "Release", status: "pending", attempts: 0, epoch: null },
        { id: "held", kind: "Release", status: "deferred", attempts: 1, epoch: null },
        { id: "failed", kind: "Release", status: "failed", attempts: 1, epoch: old.epoch },
        { id: "other", kind: "Emit", status: "delivering", attempts: 1, epoch: old.epoch },
        { id: "stop", kind: "Stop", status: "pending", attempts: 0, epoch: null },
        // Its own parent has sent this one. It waits for an operator.
        {
          id: "received",
          kind: "Stop",
          source: "Held" as const,
          status: "pending",
          attempts: 0,
          epoch: null,
        },
      ]
      yield* duties.enqueue(
        rows.map(({ id, kind, source = "Step" as const }, i) => ({
          id,
          chart_name: target.chartName,
          instance_id: target.instanceId,
          source,
          seq: 1,
          action_index: i,
          kind,
          destination: "provider",
          lane: null,
          payload_json: "{}",
          next_deliver_at: null,
        })),
      )
      for (const { id, status, attempts, epoch } of rows)
        yield* sql`UPDATE ${db.table("duties")} SET status=${status},attempts=${attempts},claim_epoch=${epoch} WHERE id=${id}`
      // A delivery that waits for the machine keeps its turn.
      yield* sql`UPDATE ${db.table("duties")} SET source='Held' WHERE id='held'`
      yield* sql`UPDATE ${db.table("heads")} SET status='parked',incident_id='incident'
        WHERE chart_name=${target.chartName} AND instance_id=${target.instanceId}`
      const before = yield* duties.list(target)
      const claimed = yield* duties.claim(owner, 0)
      expect(claimed.toSorted((a, b) => a.id.localeCompare(b.id))).toMatchObject([
        { id: "begun", attempts: 2, claim_epoch: owner.epoch },
        { id: "new", attempts: 1, claim_epoch: owner.epoch },
        { id: "other", attempts: 2, claim_epoch: owner.epoch },
        { id: "returned", attempts: 2, claim_epoch: owner.epoch },
        { id: "stop", attempts: 1, claim_epoch: owner.epoch },
      ])
      const others = (jobs: readonly { readonly id: string }[]) =>
        jobs.filter((job) => !claimed.some(({ id }) => id === job.id))
      expect(others(yield* duties.list(target))).toEqual(others(before))
      expect(yield* duties.claim(owner, 0)).toEqual([])
    }).pipe(Effect.provide(database({ prefix: "parked_claim" }))),
  )
})

it("refuses a commit and a claim of a machine that a purge has replaced", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const old = yield* store.reserve(target)
      yield* store.commit(target, change(old, 1))
      yield* store.commit(target, { ...change(old, 2), status: "done" })
      yield* Purge.purgeEndedTree(store.db, target)
      const next = yield* store.reserve(target)
      expect(next).toEqual({ ...old, epoch: old.epoch + 1, startId: expect.any(String) })
      expect(next.startId).not.toBe(old.startId)
      yield* store.commit(target, change(next, 1))
      const before = yield* store.head(target)
      // Even matching the replacement epoch cannot authorize a different start.
      const wrongStart = { ...old, epoch: next.epoch }
      for (const late of [
        store.commit(target, change(wrongStart, 2)),
        store.compareAndSet(target, change(wrongStart, 2)),
        store.duties.claim(wrongStart, 0),
        store.commit(target, change(old, 2)),
        store.compareAndSet(target, change(old, 2)),
        store.duties.claim(old, 0),
      ])
        expect(yield* Effect.flip(late)).toMatchObject({ operation: "StaleEpochOrSequence" })
      expect(yield* store.head(target)).toEqual(before)
      yield* store.commit(target, change(next, 2))
    }).pipe(Effect.provide(database({ prefix: "replaced_start" }))),
  ))

it("installs the schema once, preserves the head and retention on reopen and rejects unknown formats", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const grant = yield* store.reserve(target)
      yield* store.commit(target, change(grant, 1))
      const head = yield* store.head(target)
      yield* sql`INSERT INTO reopen_provider_obligations(provider_id,obligation_id,kind,payload_json,next_deliver_at)
      VALUES('provider','key','Retention','{}',42)`
      const next = yield* make({ prefix: "reopen" })
      expect(yield* next.head(target)).toEqual(head)
      expect(yield* sql`SELECT * FROM reopen_preparations`).toEqual([])
      expect(yield* sql`SELECT next_deliver_at FROM reopen_provider_obligations`).toEqual([
        { next_deliver_at: 42 },
      ])
      yield* make({ prefix: "reopen" })
      expect(yield* sql`SELECT version FROM reopen_version`).toEqual([{ version: 0x4d4f5401 }])
      for (const version of [1, 999]) {
        yield* sql`INSERT INTO reopen_version VALUES(${version})`
        expect(yield* Effect.flip(projections(db).headCheckpoint(target))).toMatchObject({
          operation: "UnknownFormat",
          phase: "Read",
        })
        expect(yield* Effect.flip(make({ prefix: "reopen" }))).toMatchObject({
          operation: "UnknownFormat",
          phase: "BeforeCommit",
        })
        yield* sql`DELETE FROM reopen_version WHERE version = ${version}`
      }
    }).pipe(Effect.provide(database({ prefix: "reopen" }))),
  )
})

it("refuses old, empty, missing and misleading markers without repairing a partial store", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql, prefix } = db
      const refused = (found: string) =>
        Effect.gen(function* () {
          const reader = yield* Effect.flip(projections(db).members(target))
          const writer = yield* Effect.flip(make({ prefix }))
          for (const error of [reader, writer]) {
            expect(error).toMatchObject({ operation: "UnknownFormat" })
            expect(error.message).toContain(found)
            expect(error.message).toContain(prefix)
            expect(error.message).toContain("1297044481")
          }
        })
      yield* sql`UPDATE incompatible_version SET version=1`
      yield* refused("found 1.")
      if (!postgres) {
        yield* sql`UPDATE incompatible_version SET version=9223372036854775807`
        yield* refused("found 9223372036854775807.")
      }
      yield* sql`DELETE FROM incompatible_version`
      yield* refused("no marker")
      yield* sql`INSERT INTO incompatible_version VALUES(1297044481)`
      yield* sql`ALTER TABLE incompatible_head_fields RENAME COLUMN digest TO broken`
      yield* refused("incompatible_head_fields")
      yield* sql`DROP TABLE incompatible_version`
      yield* sql`DROP TABLE incompatible_heads`
      yield* refused("no marker")
    }).pipe(Effect.provide(database({ prefix: "incompatible" }))),
  )
})

it.runIf(postgres)("installs in the first schema even when a store is visible behind it", async () => {
  const prefix = "local_store"
  await Effect.runPromise(
    Effect.gen(function* () {
      const shared = yield* driverStorage
      const { sql } = shared.db
      const grant = yield* shared.reserve(target)
      yield* shared.commit(target, { ...change(grant, 1), encoded: JSON.stringify({ tenant: "shared" }) })
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`CREATE SCHEMA "New-Tenant"`
          yield* sql`SET LOCAL search_path TO "New-Tenant", public`
          // Before installation a read-only client really does see the shared store.
          const reader = projections(shared.db)
          expect(yield* reader.headCheckpoint(target)).toMatchObject({ head: { tenant: "shared" } })
          expect(yield* reader.members(target)).toHaveLength(1)
          const local = yield* make({ prefix })
          expect(yield* local.head(target)).toBeUndefined()
          expect(yield* local.members(target)).toEqual([])
          expect(yield* projections(shared.db).headCheckpoint(target)).toBeUndefined()
          yield* local.reserve(target)
        }),
      )
      expect(yield* shared.head(target)).toMatchObject({ start_id: grant.startId, epoch: grant.epoch })
    }).pipe(Effect.provide(database({ prefix }))),
  )
})

it.runIf(postgres)("reopens the visible store and refuses a mix of schemas", async () => {
  const prefix = "visible_store"
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`CREATE SCHEMA visible_tenant`
          yield* sql`SET LOCAL search_path TO visible_tenant`
          const local = yield* make({ prefix })
          const grant = yield* local.reserve(target)
          yield* local.commit(target, {
            ...change(grant, 1),
            encoded: JSON.stringify({ tenant: "visible" }),
          })
          yield* sql`SET LOCAL search_path TO visible_tenant, public`
          expect(yield* projections(db).headCheckpoint(target)).toMatchObject({
            head: { tenant: "visible" },
          })
          expect(yield* (yield* make({ prefix })).head(target)).toMatchObject({ start_id: grant.startId })
          yield* sql`DROP TABLE visible_store_head_fields`
          expect(yield* Effect.flip(projections(db).headCheckpoint(target))).toMatchObject({
            operation: "UnknownFormat",
          })
          expect(yield* Effect.flip(make({ prefix }))).toMatchObject({ operation: "UnknownFormat" })
        }),
      )
    }).pipe(Effect.provide(database({ prefix }))),
  )
})

it.runIf(postgres)(
  "reads quote-heavy fields in one snapshot without escaping their JSON twice",
  async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const grant = yield* store.reserve(target)
        const encoded = JSON.stringify({
          states: { S: { text: '"'.repeat(4500000), other: "a".repeat(2048) } },
        })
        yield* store.commit(target, { ...change(grant, 1), encoded })
        expect(JSON.stringify((yield* store.inspect.headCheckpoint(target))?.head) === encoded).toBe(true)
        expect((yield* store.head(target, "read"))?.head_json === encoded).toBe(true)
      }).pipe(Effect.provide(database({ prefix: "quoted_fields" }))),
    )
  },
  30000,
)

it.runIf(postgres)(
  "keeps the last good step when a field exceeds the configured PostgreSQL reply limit",
  async () => {
    // One full piece of a long value, less two bytes.
    const maxMessageSize = 16384 * 3 - 2 + 134
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const grant = yield* store.reserve(target)
        const write = (seq: number, text: string) =>
          store.commit(target, {
            ...change(grant, seq),
            encoded: JSON.stringify({ states: { S: { text, other: "a".repeat(40000) } } }),
          })
        // The limit is per protocol message. A longer value fits, because each of its pieces does.
        const text = (last: string) => "雪".repeat(2 * 16383) + last
        yield* write(1, text("a"))
        const before = yield* store.head(target, "read")
        expect(yield* Effect.flip(write(2, text("雪")))).toMatchObject({
          _tag: "StorageError",
          operation: "PostgresCheckpointExceedsMaxMessageSize",
          phase: "BeforeCommit",
        })
        expect(yield* store.head(target)).toEqual(before)
        expect(yield* store.inspect.steps(target)).toHaveLength(1)
        yield* write(2, "ok")
        expect((yield* store.head(target, "read"))?.seq).toBe(2)
      }).pipe(
        Effect.provide(
          StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize }, { prefix: "limited" }),
        ),
      ),
    )
  },
)

it("saves the description of a chart version once for all its machines, and refuses only the machines that lose it", async () => {
  const options = { prefix: "shared" }
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const [old, one, two] = ["{}", '{"name":"Ticket"}', '{"name":"Ticket","slots":["Seat"]}'] as const
      const machine = (n: number) => ({ chartName: "Ticket", instanceId: "ticket-" + n })
      const [a, b] = [machine(0), machine(2)]
      const statements: string[] = []
      const capture: Statement.Transformer = (stmt) =>
        Effect.sync(() => {
          if (stmt.compile()[0].includes("shared_manifests")) statements.push(stmt.compile()[0])
          return stmt
        })
      const rows = sql<{ digest: string; manifest_json: string }>`SELECT * FROM shared_manifests
        ORDER BY length(manifest_json)`
      // Many machines of two versions can start at the same time.
      const [grant] = yield* Effect.forEach(
        Array.from({ length: 12 }, (_, n) => n),
        (n) =>
          Effect.tap(store.reserve(machine(n)), (grant) =>
            store.commit(machine(n), { ...change(grant, 1), lineage: n % 2 ? old : one }),
          ),
        { concurrency: "unbounded" },
      )
      expect(yield* rows).toEqual(
        [old, one].map((text) => ({ digest: Identity.digest(text), manifest_json: text })),
      )
      expect(yield* store.head(a)).toMatchObject({ lineage_json: one })
      // A step neither writes the description nor reads it again.
      yield* store
        .commit(a, change(grant!, 2))
        .pipe(Effect.provideService(Statement.CurrentTransformer, capture))
      const head = store.head(a, "write")
      expect(yield* head.pipe(Effect.provideService(Statement.CurrentTransformer, capture))).toMatchObject({
        seq: 2,
        lineage_json: one,
      })
      expect(statements).toEqual([])
      // A migration that rolls back leaves nothing. The next one writes the new version again.
      const migrate = store.commit(a, { ...change(grant!, 3), lineage: two })
      expect(yield* Effect.flip(db.transaction(Effect.andThen(migrate, Effect.fail("stop"))))).toBe("stop")
      expect(yield* rows).toHaveLength(2)
      yield* migrate
      expect((yield* rows).map((row) => row.manifest_json)).toEqual([old, one, two])
      for (const damage of [
        sql`UPDATE shared_manifests SET manifest_json='{}' WHERE digest=${Identity.digest(one)}`,
        sql`DELETE FROM shared_manifests WHERE digest=${Identity.digest(one)}`,
      ]) {
        yield* damage
        const other = yield* make(options)
        expect(yield* Effect.flip(other.head(b, "write"))).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: "Head",
          phase: "BeforeCommit",
        })
        expect(yield* Effect.flip(other.inspect.headCheckpoint(b))).toMatchObject({
          _tag: "StorageError",
          operation: "headCheckpoint",
          phase: "Read",
        })
        expect(yield* other.head(a)).toMatchObject({ seq: 3, lineage_json: two })
      }
    }).pipe(Effect.provide(database(options))),
  )
})

it("refuses a head whose request ID is not in the spelling that a redrive saves", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const grant = yield* store.reserve(target)
      yield* store.commit(target, change(grant, 1))
      const heads = store.db.table("heads")
      yield* store.db.sql`UPDATE ${heads} SET resolving=${JSON.stringify("job-\ud800")}`
      expect(yield* store.head(target)).toMatchObject({ resolving: "job-\ud800" })
      for (const raw of ["job", '""', "1"]) {
        yield* store.db.sql`UPDATE ${heads} SET resolving=${raw}`
        expect(yield* Effect.flip(store.head(target))).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: "Head",
          seq: 1,
        })
      }
    }).pipe(Effect.provide(database({ prefix: "request_id" }))),
  ))

it.runIf(postgres)("counts all head columns at the PostgreSQL reply limit", async () => {
  const maxMessageSize = 65536
  const who = { chartName: "旅行", instanceId: "départ" }
  const lineage = JSON.stringify({ parent: "車".repeat(1000) })
  const birthDigest = "b".repeat(64)
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const grant = yield* store.reserve(who)
      const encode = (padding: number) => JSON.stringify({ padding: "x".repeat(padding) })
      const base = change(grant, 1)
      // Message length, column count, 16 length words, an int4 and three float8s.
      const fixed = 4 + 2 + 16 * 4 + 4 + 3 * 8
      // An incident changes these three without a step, so each step leaves
      // room for the longest status and for the longest ID of a request. The
      // body can name the status too, and an interrupt makes it longer.
      const status = "interrupted"
      const longer = status.length - "running".length
      const incident = "incident-" + "0".repeat(36)
      const request = "r".repeat(1_098)
      const text =
        who.chartName +
        who.instanceId +
        grant.startId +
        status +
        incident +
        JSON.stringify(request) +
        "m".repeat(64) +
        birthDigest +
        encode(0)
      const room = maxMessageSize - fixed - longer - Buffer.byteLength(text)
      const encoded = encode(room)
      yield* store.commit(who, { ...base, lineage, birthDigest, encoded })
      const before = yield* store.head(who, "read")
      expect(before?.head_json === encoded).toBe(true)
      expect(yield* store.inspect.headCheckpoint(who)).toMatchObject({
        ...who,
        head: JSON.parse(encoded),
        lineage: JSON.parse(lineage),
        seq: 1,
      })
      const next = change(grant, 2)
      for (const overflow of [
        { encoded: encode(room + 1) },
        { encoded: "{}", lineage: " ".repeat(maxMessageSize - 9) },
        { encoded, birthDigest: birthDigest + "!" },
      ])
        expect(yield* Effect.result(store.commit(who, { ...next, ...overflow }))).toMatchObject({
          _tag: "Failure",
          failure: { operation: "PostgresCheckpointExceedsMaxMessageSize", phase: "BeforeCommit" },
        })
      expect(yield* store.head(who)).toEqual(before)
      const { sql } = store.db
      const heads = store.db.table("heads")
      const overlay = (value: string, id: string | null, resolving: string | null) =>
        sql`UPDATE ${heads} SET status=${value},incident_id=${id},resolving=${resolving}`
      yield* overlay(status, incident, JSON.stringify(request))
      expect(yield* store.head(who)).toEqual({
        ...before,
        status,
        incident_id: incident,
        resolving: request,
      })
      // A step during a redrive counts them once.
      yield* overlay("parked", incident, JSON.stringify(request))
      expect(yield* Effect.flip(store.commit(who, { ...next, encoded: encode(room + 1) }))).toMatchObject({
        operation: "PostgresCheckpointExceedsMaxMessageSize",
      })
      yield* store.commit(who, { ...next, encoded })
      expect(yield* store.head(who)).toMatchObject({ seq: 2, status: "parked", resolving: request })
      yield* overlay("running", null, null)
      yield* store.commit(who, {
        ...change(grant, 3),
        encoded: encode(room + 1),
        birthDigest: birthDigest.slice(1),
      })
      // The step of an interrupt may be longer, and then an incident of the
      // ended machine fills the reply to the last byte.
      const last = { ...change(grant, 4), status, birthDigest }
      expect(
        yield* Effect.flip(store.commit(who, { ...last, encoded: encode(room + longer + 1) })),
      ).toMatchObject({ operation: "PostgresCheckpointExceedsMaxMessageSize" })
      yield* store.commit(who, { ...last, encoded: encode(room + longer) })
      yield* overlay(status, incident, JSON.stringify(request))
      expect(yield* store.head(who)).toMatchObject({ seq: 4, status, resolving: request })
      yield* overlay(status + "!", incident, JSON.stringify(request))
      expect(yield* Effect.result(store.head(who))).toMatchObject({ _tag: "Failure" })
      yield* overlay(status, null, null)
      // A driver can save a status of its own, and a longer one takes the room of an incident.
      const own = "ü".repeat(600)
      const beside = Buffer.byteLength(own) - status.length - incident.length - 1_100
      const own5 = { ...change(grant, 5), status: own }
      expect(
        yield* Effect.flip(store.commit(who, { ...own5, encoded: encode(room + longer - beside + 1) })),
      ).toMatchObject({ operation: "PostgresCheckpointExceedsMaxMessageSize" })
      yield* store.commit(who, { ...own5, encoded: encode(room + longer - beside) })
      expect(yield* store.head(who)).toMatchObject({ seq: 5, status: own })
      // The longest description that fits is read back. It is the only column of its row.
      const longest = " ".repeat(maxMessageSize - 10)
      yield* store.commit(who, { ...change(grant, 6), encoded: "{}", lineage: longest })
      expect((yield* store.head(who))?.lineage_json === longest).toBe(true)
    }).pipe(
      Effect.provide(
        StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize }, { prefix: "limited_head" }),
      ),
    ),
  )
})

it("rejects a shadowing temporary table before using the namespace", async () => {
  const prefix = "shadowed"
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`CREATE TEMP TABLE shadowed_head_fields(chart_name TEXT, instance_id TEXT, digest TEXT,
          value_json TEXT, PRIMARY KEY(chart_name, instance_id, digest))`
          for (const error of [
            yield* Effect.flip(make({ prefix })),
            yield* Effect.flip(projections(db).members(target)),
          ])
            expect(error.message).toContain("Ambiguous namespace")
        }),
      )
    }).pipe(Effect.provide(database({ prefix }))),
  )
})

it.runIf(postgres)("counts all member columns at the PostgreSQL reply limit", async () => {
  const maxMessageSize = 8192
  const place = { mount_id: "mount:訪問", member_key: JSON.stringify("départ") }
  // Message length, column count, five length words, the place and the key.
  const room = maxMessageSize - (4 + 2 + 5 * 4) - Buffer.byteLength(place.mount_id + place.member_key)
  const digest = 64
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const grant = yield* store.reserve(target)
      const write = (seq: number, member: object) =>
        store.commit(target, {
          ...change(grant, seq),
          put: [{ ...place, member_json: JSON.stringify(member) }],
        })
      let seq = 0
      // A note stays in the body of the member. A large input gets a row of its own.
      for (const [member, longest] of [
        [(note: string) => ({ note }), room - '{"note":""}'.length],
        [(input: string) => ({ input }), room - digest - '""'.length],
      ] as const) {
        const last = member("x".repeat(longest))
        yield* write(++seq, last)
        const before = yield* store.members(target)
        expect(before.map((row) => JSON.parse(row.member_json))).toEqual([last])
        // A caller can catch the refusal and commit its own transaction.
        const refused = write(seq + 1, member("x".repeat(longest + 1)))
        expect(yield* store.db.transaction(Effect.flip(refused))).toMatchObject({
          operation: "PostgresCheckpointExceedsMaxMessageSize",
          phase: "BeforeCommit",
        })
        expect(yield* store.head(target)).toMatchObject({ seq })
        expect(yield* store.members(target)).toEqual(before)
      }
    }).pipe(
      Effect.provide(
        StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize }, { prefix: "limited_member" }),
      ),
    ),
  )
})

it("checks primary key order even when every column matches", async () => {
  const prefix = "key_order"
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      yield* db.sql`DROP TABLE key_order_head_fields`
      yield* db.sql`CREATE TABLE key_order_head_fields(chart_name TEXT NOT NULL, instance_id TEXT NOT NULL,
        digest TEXT NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(digest, chart_name, instance_id))`
      for (const error of [
        yield* Effect.flip(make({ prefix })),
        yield* Effect.flip(projections(db).members(target)),
      ])
        expect(error.message).toContain("key_order_head_fields")
    }).pipe(Effect.provide(database({ prefix }))),
  )
})

it("rolls back large fields with the head and retires only unreferenced values", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const grant = yield* store.reserve(target)
      const text = 'a"\\☃'.repeat(2048)
      const frame = (blob: string, n: number) =>
        JSON.stringify({
          states: { "S/1": { n, ["__proto__"]: blob, optional: null } },
          history: n < 3 ? { saved: { A: { blob: text } } } : {},
          work: {},
        })
      const put = (seq: number, blob: string) =>
        store.commit(target, { ...change(grant, seq), encoded: frame(blob, seq) })
      const values = sql`SELECT digest FROM large_field_head_fields`
      yield* put(1, text)
      expect(yield* values).toHaveLength(1)
      const verify = (seq: number, blob: string) =>
        Effect.gen(function* () {
          const row = yield* store.inspect.headCheckpoint(target)
          expect(JSON.stringify(row?.head)).toEqual(frame(blob, seq))
          expect(row?.seq).toBe(seq)
        })
      yield* verify(1, text)
      expect(
        yield* Effect.flip(
          store.db.transaction(Effect.andThen(put(2, text + "!"), Effect.fail("rollback"))),
        ),
      ).toBe("rollback")
      yield* verify(1, text)
      expect(yield* values).toHaveLength(1)
      yield* put(2, text + "!")
      yield* verify(2, text + "!")
      expect(yield* values).toHaveLength(2)
      yield* store.compareAndSet(target, { ...change(grant, 3), encoded: frame("", 3) })
      yield* verify(3, "")
      expect(yield* values).toHaveLength(0)
      yield* store.compareAndSet(target, { ...change(grant, 4), encoded: frame(text, 4) })
      expect(yield* store.inspect.steps(target)).toEqual([])
      const newer = yield* store.reserve(target)
      expect(newer.epoch).toBeGreaterThan(grant.epoch)
      expect(yield* Effect.flip(put(5, ""))).toMatchObject({ operation: "StaleEpochOrSequence" })
      expect(
        yield* Effect.flip(
          store.compareAndSet(target, { ...change(grant, 5), encoded: frame(text + "?", 5) }),
        ),
      ).toMatchObject({ operation: "StaleEpochOrSequence" })
      yield* verify(4, text)
      yield* sql`UPDATE large_field_head_fields SET value_json='null'`
      expect(yield* Effect.flip(store.inspect.headCheckpoint(target))).toMatchObject({
        _tag: "StorageError",
        phase: "Read",
      })
      yield* sql`DELETE FROM large_field_head_fields`
      expect(yield* Effect.flip(store.head(target))).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: "Head",
        phase: "Read",
        seq: 4,
      })
    }).pipe(Effect.provide(database({ prefix: "large_field", redeliveryWindowMs: 0, stepRetention: 0 }))),
  )
})

it("reads the committed head and its fields together while another transaction replaces them", async () => {
  const directory = mkdtempSync(join(tmpdir(), "motive-fields-"))
  const options = { prefix: "replace" }
  const open = () => database(options, join(directory, "test.db"))
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const grant = yield* store.reserve(target)
      const encode = (seq: number) => JSON.stringify({ states: { S: { text: String(seq).repeat(2048) } } })
      const write = (seq: number) => store.commit(target, { ...change(grant, seq), encoded: encode(seq) })
      yield* write(1)
      yield* Effect.gen(function* () {
        const inspect = (yield* StatechartInspect).headCheckpoint(target)
        const changed = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const writer = yield* db
          .transaction(
            Effect.gen(function* () {
              yield* write(2)
              yield* Deferred.succeed(changed, undefined)
              yield* Deferred.await(release)
            }),
          )
          .pipe(Effect.forkChild)
        yield* Deferred.await(changed)
        const locked = yield* store.head(target, "read").pipe(Effect.forkChild)
        // The independent reader still sees the old pair. The lock waiter
        // must use the new field even if its statement started before commit.
        expect(yield* inspect).toMatchObject({ seq: 1, head: JSON.parse(encode(1)) })
        if (postgres) {
          // Forking alone does not guarantee the reader has started its statement.
          yield* db.sql`SELECT 1 FROM pg_locks WHERE relation='replace_heads'::regclass
            AND mode='RowShareLock' AND cardinality(pg_blocking_pids(pid))>0`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 0 }),
          )
        }
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(writer)
        expect(yield* Fiber.join(locked)).toMatchObject({ seq: 2, head_json: encode(2) })
        expect(yield* inspect).toMatchObject({ seq: 2, head: JSON.parse(encode(2)) })
      }).pipe(Effect.provide(open(), { local: true }))
    }).pipe(
      Effect.provide(open()),
      Effect.timeout("6 seconds"),
      Effect.ensuring(Effect.sync(() => rmSync(directory, { recursive: true, force: true }))),
    ),
  )
})

it("reuses only a committed value matching the exact locked head and takes live metadata from SQL", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const owner = { ...target }
      const grant = yield* store.reserve(owner)
      const text = "a".repeat(2048)
      const frame = (blob: string | null, n = 0) => JSON.stringify({ states: { S: { blob, n } } })
      const first = frame(text)
      const next = frame(text + "!")
      const write = (seq: number, encoded: string) =>
        store.commit(owner, { ...change(grant, seq), encoded })
      const reads: string[] = []
      const capture: Statement.Transformer = (stmt) =>
        Effect.sync(() => {
          if (stmt.compile()[0].includes("resident_head_fields")) reads.push(stmt.compile()[0])
          return stmt
        })
      const read = store
        .head(owner, "write")
        .pipe(Effect.provideService(Statement.CurrentTransformer, capture))
      yield* write(1, first)
      expect(yield* read).toMatchObject({ head_json: first })
      expect(yield* Effect.flip(db.transaction(Effect.andThen(write(2, next), Effect.fail("stop"))))).toBe(
        "stop",
      )
      expect(yield* read).toMatchObject({ head_json: first, seq: 1 })
      // Force the journal insert to fail after both the deletion and the new
      // field insert. This time the writer itself owns the transaction.
      yield* sql`INSERT INTO resident_steps SELECT chart_name,instance_id,2,2,'{}','{}','[]','[]',NULL FROM resident_heads`
      expect(yield* Effect.flip(write(2, next))).toMatchObject({ _tag: "SqlError" })
      expect(yield* store.inspect.headCheckpoint(target)).toMatchObject({ head: JSON.parse(first), seq: 1 })
      yield* sql`DELETE FROM resident_steps WHERE seq=2`
      yield* write(2, next)
      yield* sql`UPDATE resident_heads SET incident_id='incident',status='parked'`
      expect(yield* read).toMatchObject({ head_json: next, incident_id: "incident", status: "parked" })
      expect(reads).toHaveLength(0)
      const index = (yield* sql<{ fields_json: string }>`SELECT fields_json FROM resident_heads`)[0]!
        .fields_json
      // Each of these changes just one component of the candidate key.
      yield* sql`UPDATE resident_heads SET head_json=${frame(null, 1)}`
      expect(yield* read).toMatchObject({ head_json: frame(text + "!", 1) })
      expect(reads).toHaveLength(1)
      yield* sql`UPDATE resident_heads SET head_json=${frame(null)},seq=3`
      expect(yield* read).toMatchObject({ head_json: next, seq: 3 })
      expect(reads).toHaveLength(2)
      yield* sql`UPDATE resident_heads SET seq=2,fields_json='[]'`
      expect(yield* Effect.flip(read)).toMatchObject({
        _tag: "CheckpointIncompatible",
        phase: "BeforeCommit",
      })
      yield* sql`UPDATE resident_heads SET fields_json=${index}`
      yield* store.reserve(owner)
      expect(yield* read).toMatchObject({ head_json: next, epoch: grant.epoch + 1 })
      expect(reads).toHaveLength(4)
    }).pipe(Effect.provide(database({ prefix: "resident" }))),
  )
})

it("takes the pool options of a PostgreSQL client", () => {
  expectTypeOf<
    Parameters<typeof StatechartStorage.layerPostgres>[0]
  >().toEqualTypeOf<PgClient.PgPoolConfig>()
})

it("keeps distinct work names across JSON and SQL, including a cut emoji", async () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const grant = yield* store.reserve(target)
      const ids = ["\ud800", "\ud801", "\udc00", "%ud800", "�", "💡", "a/b", "a%2fb"].map(
        (name) => "mount:" + Identity.join("state:Ticket/", "Activity", name),
      )
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toContain("mount:state:Ticket%2f/Activity/💡")
      const put = ids.map((mount_id) => ({ mount_id, member_key: "k", member_json: "{}" }))
      yield* store.commit(target, { ...change(grant, 1), put })
      expect((yield* store.members(target)).map((row) => row.mount_id).sort()).toEqual(ids.sort())
    }).pipe(Effect.provide(database({ prefix: "name_round_trip" }))),
  ))

it("reads a field of JSON whose texts PostgreSQL refuses, and keeps every other text", async () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const inner = JSON.stringify(["\0", "\ud83d"])
      const kept = "\u0001 \\u0000 \\ud83d \\\\ 💡"
      const document = JSON.stringify({ text: "a\0b\ud83dc\udca1", inner, kept })
      const json = db.readable(sql`document`)
      const field = (name: string) =>
        db.pg ? sql`(${json})::jsonb->>${name}` : sql`json_extract(${json},${"$." + name})`
      const [row] = yield* sql`SELECT ${field("inner")} AS inner_json,
        ${field("kept")} AS kept FROM (SELECT CAST(${document} AS TEXT) AS document) AS saved`
      expect(row).toEqual({ inner_json: inner, kept })
    }).pipe(Effect.provide(database({ prefix: "readable" }))),
  ))

// Servers of two releases can share a database, so both have to take these locks.
it.runIf(postgres)("names the lock of a machine as every release does", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const [row] = yield* db.transaction(
        Effect.andThen(
          Births.lockBelow(db, target),
          db.sql`SELECT (classid::bigint<<32|objid::bigint)=hashtextextended('motive/test_names/["Ticket","42"]',0) AS same
            FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()`,
        ),
      )
      expect(row).toEqual({ same: true })
    }).pipe(Effect.provide(database({ prefix: "test_names" }))),
  )
})

// The second server waits for the first and has to see its tables after that.
it.runIf(postgres)("installs for two servers at once, where repeatable read is the default", async () => {
  const prefix = "test_pair"
  const server = () =>
    Layer.build(
      StatechartStorage.layerPostgres(
        {
          ...pgConfig(),
          applicationName: prefix,
          startupParameters: { default_transaction_isolation: "repeatable read" },
        },
        { prefix },
      ),
    )
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      const [locked, done] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const other = yield* Effect.forkChild(
        sql.withTransaction(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${"motive/" + prefix},0))`.pipe(
            Effect.andThen(Deferred.succeed(locked, undefined)),
            Effect.andThen(Deferred.await(done)),
          ),
        ),
      )
      yield* Deferred.await(locked)
      const starting = yield* Effect.forkChild(
        Effect.all([server(), server()], { concurrency: "unbounded" }),
      )
      yield* sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND application_name=${prefix}`.pipe(
        Effect.repeat({ until: (rows) => rows.length === 2, schedule: Schedule.spaced("10 millis") }),
        Effect.timeout("10 seconds"),
      )
      yield* Deferred.succeed(done, undefined)
      yield* Fiber.join(other)
      expect(yield* Fiber.join(starting)).toHaveLength(2)
    }).pipe(Effect.scoped, Effect.provide(database({ prefix: "test_other" }))),
  )
})

// Neither count sees the other's row, and the rows have different keys. Only a
// serializable transaction finds out, so a provider that relies on it must keep it.
it.runIf(postgres)("books a provider's last place once, where serializable is the default", async () => {
  const prefix = "test_last_place"
  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      const places = sql(prefix + "_places")
      yield* sql`CREATE TABLE ${places}(id TEXT PRIMARY KEY)`
      const fence = new ProviderFence(sql, { prefix })
      const grants = ["a", "b"].map((instanceId) => ({
        chartName: "Order",
        instanceId,
        epoch: 1,
        startId: "start-" + instanceId,
      }))
      for (const grant of grants) yield* fence.install(grant)
      const counted = [yield* Deferred.make<void>(), yield* Deferred.make<void>()] as const
      const book = (grant: (typeof grants)[number], i: number) =>
        fence.mutate(
          grant,
          Effect.gen(function* () {
            const [row] = yield* sql`SELECT count(*)::int AS taken,
              current_setting('statement_timeout') AS statement, current_setting('lock_timeout') AS lock
              FROM ${places}`
            expect(row).toMatchObject({ statement: "5s", lock: "250ms" })
            yield* Deferred.succeed(counted[i]!, undefined)
            yield* Effect.forEach(counted, Deferred.await)
            if (row!.taken) return "full"
            yield* sql`INSERT INTO ${places} VALUES (${grant.instanceId})`
            return "booked"
          }),
        )
      const answers = yield* Effect.forEach(grants, book, { concurrency: 2 })
      expect(answers.sort()).toEqual(["booked", "full"])
      expect(yield* sql`SELECT id FROM ${places}`).toHaveLength(1)
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.provide(
        StatechartStorage.layerPostgres(
          { ...pgConfig(), startupParameters: { default_transaction_isolation: "serializable" } },
          { prefix },
        ),
      ),
    ),
  )
})

it("reads a page of large steps in at most two statements, keeping their pieces together", async () => {
  const maxMessageSize = 65536
  // What fits into one row, and what one piece holds.
  const room = maxMessageSize - 8192
  const piece = room / 4
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const steps = store.db.table("steps")
      const owner = yield* store.reserve(target)
      const read = Effect.map(rawSteps(store.db, target), (rows) =>
        rows.map(({ seq, event_json, undo_json }) => ({ seq, event_json, undo_json })),
      )
      const save = (seq: number, event_json: string, undo_json: string) =>
        sql`INSERT INTO ${steps}(chart_name,instance_id,seq,occurred_at,event_json,undo_json,provenance_json,trace_json)
          VALUES(${target.chartName},${target.instanceId},${seq},${seq},${event_json},${undo_json},'','')`
      // Letters of one to four bytes, and an escape, at the end of a row and of a piece.
      const texts = ["a", "é", "語", "😀", '\\"', "a😀"].flatMap((letter) =>
        [room - 1, room, room + 1, room * 2, piece * 4, piece * 8 + 4].map((bytes) => {
          const times = Math.floor(bytes / Buffer.byteLength(letter))
          return letter.repeat(times) + "x".repeat(bytes - times * Buffer.byteLength(letter))
        }),
      )
      const saved = texts.map((text, i) => ({ seq: i + 1, event_json: text, undo_json: i % 2 ? text : "" }))
      for (const row of saved) yield* save(row.seq, row.event_json, row.undo_json)
      const statements: string[] = []
      const count: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          statements.push(statement.compile()[0])
          return statement
        })
      expect(yield* Effect.provideService(read, Statement.CurrentTransformer, count)).toEqual(saved)
      expect(statements).toHaveLength(postgres ? 2 : 1)
      statements.length = 0
      const columns = sql.literal(
        ["seq", "occurred_at", "undo_json"].map((name) => Steps.column(store.db, name, true)).join(","),
      )
      // A reader that only goes back in time gets no event, not even in pieces.
      const rewind = sql<Steps.Row>`SELECT ${columns} FROM ${steps} ORDER BY seq DESC`.pipe(
        Effect.flatMap((rows) => Steps.page(store.db, target, rows, owner.startId)),
      )
      const back = yield* Effect.provideService(rewind, Statement.CurrentTransformer, count)
      expect(back.map((row) => row?.undo_json)).toEqual(saved.map((row) => row.undo_json).reverse())
      expect(back.filter((row) => row?.event_json)).toEqual([])
      expect(statements).toHaveLength(postgres ? 2 : 1)
      if (!postgres) return

      // Take the second and third row away, and replace the fourth, between the query and
      // its pieces. The query has already read the first.
      let changed = false
      const change: Statement.Transformer = (statement) =>
        Effect.gen(function* () {
          if (!changed && statement.compile()[0].includes("generate_series")) {
            changed = true
            yield* sql`DELETE FROM ${steps} WHERE seq IN (2,3)`
            yield* sql`UPDATE ${steps} SET occurred_at=0,event_json='other' WHERE seq=4`
          }
          return statement
        }).pipe(Effect.orDie)
      expect(yield* Effect.provideService(read, Statement.CurrentTransformer, change)).toEqual([
        saved[0],
        ...saved.slice(4),
      ])
    }).pipe(
      Effect.provide(
        postgres
          ? StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize }, { prefix: "pieces" })
          : database({ prefix: "pieces" }),
      ),
    ),
  )
})

it.runIf(postgres)("does not splice oversized history across a same-millisecond restart after purge", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const save = (owner: Reserved, name: string) => {
        const commit = change(owner, 1)
        return store.commit(target, {
          ...commit,
          status: "done",
          step: {
            ...commit.step,
            event_json: JSON.stringify({ name, text: "x".repeat(65536) }),
            provenance_json: JSON.stringify({ _tag: "ExternalAdmission", admissionId: name }),
          },
        })
      }
      const old = yield* store.reserve(target)
      yield* save(old, "old")
      let replacement: string | undefined
      const replace: Statement.Transformer = (statement) =>
        Effect.gen(function* () {
          if (!replacement && statement.compile()[0].includes("generate_series")) {
            yield* Purge.purgeEndedTree(store.db, target)
            const next = yield* store.reserve(target)
            replacement = next.startId
            yield* save(next, "new")
          }
          return statement
        }).pipe(Effect.orDie)
      const read = rawSteps(store.db, target)
      expect(yield* Effect.provideService(read, Statement.CurrentTransformer, replace)).toHaveLength(0)
      expect(replacement).toBeDefined()
      expect(replacement).not.toBe(old.startId)
      const [current] = yield* read
      expect(current).toMatchObject({ seq: 1, occurred_at: 1 })
      expect(JSON.parse(current!.event_json)).toMatchObject({ name: "new" })
      expect(JSON.parse(current!.provenance_json)).toMatchObject({ admissionId: "new" })
    }).pipe(
      Effect.provide(
        StatechartStorage.layerPostgres(
          { ...pgConfig(), maxMessageSize: 65536 },
          { prefix: "pieces_reborn" },
        ),
      ),
    ),
  ),
)

it.runIf(postgres)("refuses a reservation in a transaction with a fixed snapshot", async () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      for (const level of ["REPEATABLE READ", "SERIALIZABLE"]) {
        const error = yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SET TRANSACTION ISOLATION LEVEL ${sql.literal(level)}`
            return yield* Effect.flip(store.reserve(target))
          }),
        )
        expect(error).toMatchObject({ operation: "ReserveRequiresReadCommitted", phase: "BeforeCommit" })
        expect(yield* store.head(target)).toBeUndefined()
      }
      expect((yield* store.reserve(target)).epoch).toBe(1)
    }).pipe(Effect.provide(database({ prefix: "reserve_level" }))),
  ),
)

it("retains the union of recent evidence, live arming positions and newest steps", async () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const grant = yield* store.reserve(target)
      const write = (seq: number, at: number, oldestActivitySeq?: number) => {
        const commit = change(grant, seq)
        return store.commit(target, {
          ...commit,
          step: { ...commit.step, occurred_at: at },
          ...(oldestActivitySeq && { oldestActivitySeq }),
        })
      }
      const diary = Effect.map(store.inspect.steps(target), (rows) => rows.map((row) => row.seq))
      yield* write(1, 0)
      yield* write(2, 50, 2)
      yield* write(3, 100, 2)
      expect(yield* diary).toEqual([1, 2, 3])
      yield* write(4, 500, 2)
      expect(yield* diary).toEqual([2, 3, 4])
      yield* write(5, 1000)
      expect(yield* diary).toEqual([4, 5])
      expect((yield* store.head(target))?.seq).toBe(5)
    }).pipe(
      Effect.provide(database({ prefix: "retention_floor", stepRetention: 2, redeliveryWindowMs: 100 })),
    ),
  ))

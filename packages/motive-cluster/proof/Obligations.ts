import assert from "node:assert/strict"
import { Effect, Option, Schema } from "effect"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { RecoveryReadiness } from "@radiantops/motive-cluster"
import { CurrentGrant, type Storage } from "@radiantops/motive-storage/internal"
import { type makeSink, required, until } from "./Lab.js"

type Sink = Effect.Success<ReturnType<typeof makeSink>>
type Stop = (data: object) => never
export const groups = {
  first: ["first", "first-cleanup", "first-resume"],
  later: ["later", "later-cleanup", "later-resume"],
  replay: ["replay", "replay-resume"],
  expiry: ["expiry", "expiry-resume"],
}

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const fields = Schema.Struct({ keys: Schema.Array(File.Output) })
const Save = Activity.make("Save", { success: fields })
const Reject = Activity.make("Reject", { success: Schema.Never, error: fields })
const writing = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writing(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
const refusing = Rules.of<typeof Refusal>()
class Refusal extends State.Atomic<Refusal>()("Refusal") {
  static rules = refusing(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Reject),
    on(Reject.Error),
  ])
}
const refusal = Statechart.make(Refusal)

function staging(name: string, store: Storage, sink: Sink, stop: Stop) {
  return Effect.gen(function* () {
    const { db } = store
    const { sql } = db
    const external = sink.sql
    const staged = external(db.prefix + "_staged")
    const cleaned = external(db.prefix + "_cleaned")
    yield* external`CREATE TABLE IF NOT EXISTS ${staged}(id TEXT NOT NULL, path TEXT NOT NULL, material TEXT NOT NULL, PRIMARY KEY(id,path))`
    yield* external`CREATE TABLE IF NOT EXISTS ${cleaned}(id TEXT PRIMARY KEY, first_epoch INTEGER NOT NULL, last_epoch INTEGER NOT NULL, calls INTEGER NOT NULL)`
    const markers = sql<{
      disposition: string
      obligation_id: string | null
    }>`SELECT * FROM ${db.table("preparations")}`
    const pending = sql`SELECT * FROM ${db.table("provider_obligations")} WHERE kind='Abandon'`
    const material = external`SELECT * FROM ${staged}`
    const receipts = external<{
      first_epoch: number
      last_epoch: number
      calls: number
    }>`SELECT first_epoch,last_epoch,calls FROM ${cleaned}`
    const later = name.startsWith("later")
    const cut = later ? 2 : 1
    const start = name === "first" || name === "later"
    const cleanup = name.endsWith("-cleanup")
    const target = { chartName: later ? refusal.name : writer.name, instanceId: "owner" }
    const engine = yield* Engine.StatechartEngine
    const values = { keys: ["private-first", "private-later"] }
    const grant = Effect.gen(function* () {
      assert(Option.isNone(yield* Effect.serviceOption(sql.transactionService)))
      return Option.getOrThrow(yield* Effect.serviceOption(CurrentGrant))
    })
    // Inspect the previous process's database before registration can reclaim anything.
    if (!start) {
      const paths = yield* markers
      assert.equal(paths.length, cut, "missing preparation marker before provider call")
      assert(paths.every((r) => r.disposition === (cleanup ? "Preparing" : "Abandoning")))
      assert.equal((yield* material).length, cleanup ? cut : 0)
      assert.equal((yield* pending).length, cleanup ? 0 : 1)
      assert.equal((yield* receipts).length, cleanup ? 0 : 1)
      if (!cleanup) {
        const jobs = yield* store.duties.list(target)
        const job = required(jobs[0])
        assert.equal(jobs.length, 1)
        assert.equal(job.kind, "Abandon")
        assert.equal(job.status, "delivering")
        assert(paths.every((r) => r.obligation_id === job.id))
        assert(!JSON.stringify([paths, jobs, yield* pending]).includes("private-"))
      }
    }
    let calls = 0
    const binding = File.toLayer(
      File.of({
        prepare: ({ grant: scope, path, material }) =>
          Effect.gen(function* () {
            const owner = yield* grant
            assert(start)
            const field = ++calls
            yield* sink.fence
              .mutate(
                owner,
                external`INSERT INTO ${staged} VALUES(${scope.id},${JSON.stringify(path)},${material})`,
              )
              .pipe(Effect.orDie)
            if (field === cut) stop({ field, errorOnly: later, epoch: owner.epoch })
            return "key-" + field
          }),
        abandon: (scope) =>
          Effect.gen(function* () {
            assert.deepEqual(scope.path, [])
            assert(!("key" in scope || "material" in scope))
            const owner = yield* grant
            const id = scope.grant.id
            // The provider accepts at most one deletion for the attempt. Lose the
            // reply after its transaction, before the chart can mark it settled.
            const removed = yield* sink.fence
              .mutate(
                owner,
                Effect.gen(function* () {
                  yield* external`INSERT INTO ${cleaned} VALUES(${id},${owner.epoch},${owner.epoch},1)
            ON CONFLICT(id) DO UPDATE SET last_epoch=excluded.last_epoch,calls=${cleaned}.calls+1`
                  return yield* external`DELETE FROM ${staged} WHERE id=${id} RETURNING path`
                }),
              )
              .pipe(Effect.orDie)
            assert.equal(removed.length, cleanup ? cut : 0)
            if (cleanup) stop({ removed: removed.length, epoch: owner.epoch, keyless: true })
          }),
        settle: () => Effect.die("partial publication"),
      }),
    )
    if (later)
      yield* refusal
        .register({ activities: { Reject: () => (start ? Effect.fail(values) : Effect.never) } })
        .pipe(Effect.provide(binding))
    else
      yield* writer
        .register({ activities: { Save: () => (start ? Effect.succeed(values) : Effect.never) } })
        .pipe(Effect.provide(binding))
    if (start) {
      yield* engine.start(target.chartName, target.instanceId)
      return yield* Effect.never
    }
    if (cleanup) {
      yield* engine.interrupt(target.chartName, target.instanceId)
      return yield* Effect.never
    }
    yield* (yield* RecoveryReadiness).awaitReady
    yield* until(store.duties.list(target), (rows) => !rows.length)
    const head = required(yield* store.head(target))
    assert.equal(head.status, "interrupted")
    const rows = yield* receipts
    assert.equal(rows.length, 1)
    const row = required(rows[0])
    assert.equal(row.calls, 2)
    assert(row.last_epoch > row.first_epoch)
    assert.equal(head.epoch, row.last_epoch)
    assert.equal((yield* markers).length, 0)
    assert.equal((yield* pending).length, 0)
    assert.equal((yield* material).length, 0)
    return {
      status: head.status,
      epochs: [row.first_epoch, row.last_epoch],
      calls: row.calls,
      deletions: rows.length,
      remaining: 0,
    }
  })
}

const Notice = Schema.TaggedStruct("Notice", {})
const notify = Rules.of<typeof Notifier>()
class Notifier extends State.Atomic<Notifier>()("Notifier") {
  static rules = notify(this, ({ entry }) => [entry().emit(Notice)])
}
const notifier = Statechart.make(Notifier)
const supervise = Rules.of<typeof Supervisor>()
class Supervisor extends State.Atomic<Supervisor>()("Supervisor") {
  static rules = supervise(this, ({ spawn }) => [spawn(notifier)])
}
const supervisor = Statechart.make(Supervisor)

function childOf(store: Storage, chartName: string) {
  const { db } = store
  return Effect.map(
    db.sql<{
      child_instance: string
    }>`SELECT child_instance FROM ${db.table("births")} WHERE child_chart=${chartName}`,
    (rows) => ({ chartName, instanceId: required(rows[0]).child_instance }),
  )
}
// An unhandled Activity defect parks a root. A failed child emit instead
// exhausts its outbox row and is still owed after the child is cancelled.
const Check = Activity.make("Check", { success: Schema.Void })
class Review extends State.Atomic<Review>()("Review") {
  static rules = Rules.of<typeof Review>()(this, ({ invoke, on }) => [invoke(Check), on(Check.Done)])
}
const review = Statechart.make(Review)
function replay(name: string, store: Storage, sink: Sink, stop: Stop) {
  return Effect.gen(function* () {
    const sql = sink.sql
    const messages = sql(store.db.prefix + "_notices")
    yield* sql`CREATE TABLE IF NOT EXISTS ${messages}(id TEXT PRIMARY KEY, calls INTEGER NOT NULL)`
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const requestId = "redrive"
    const resume = name.endsWith("-resume")
    const root = { chartName: review.name, instanceId: "review" }
    let fail = !resume
    if (resume) {
      const child = yield* childOf(store, notifier.name)
      assert.equal((yield* ops.disposition(root, requestId))?.outcome, "Queued")
      assert.equal((yield* store.head(root))?.resolving, requestId)
      assert.equal((yield* store.head(child))?.status, "cancelled")
      assert((yield* store.duties.list(child)).some((r) => r.kind === "Emit" && r.status === "delivering"))
    }
    yield* review.register({
      activities: { Check: () => (fail ? Effect.die("offline") : resume ? Effect.void : Effect.never) },
    })
    yield* notifier.register(
      {
        emits: {
          Notice: ({ idempotencyKey }) =>
            Effect.gen(function* () {
              if (fail) return yield* Effect.die("offline")
              const grant = Option.getOrThrow(yield* Effect.serviceOption(CurrentGrant))
              yield* sink.fence
                .mutate(
                  grant,
                  sql`INSERT INTO ${messages} VALUES(${idempotencyKey},1)
        ON CONFLICT(id) DO UPDATE SET calls=${messages}.calls+1`,
                )
                .pipe(Effect.orDie)
              if (!resume) stop({ replaying: true, epoch: grant.epoch })
            }),
        },
      },
      { redelivery: { maxAttempts: 1 } },
    )
    yield* supervisor.register()
    if (!resume) {
      yield* engine.start(supervisor.name, "owner")
      const child = yield* childOf(store, notifier.name)
      const [emit] = yield* until(store.duties.list(child), (rows) => rows[0]?.status === "exhausted")
      assert(emit?.kind === "Emit")
      yield* engine.interrupt(supervisor.name, "owner")
      yield* until(store.head(child), (row) => row?.status === "cancelled")
      yield* engine.start(root.chartName, root.instanceId)
      const [incident] = yield* until(ops.listParked(root.chartName), (rows) => !!rows.length)
      fail = false
      const queued = yield* ops.redriveParked({
        target: root,
        expectedIncidentId: required(incident).incidentId,
        requestId,
      })
      assert.equal(queued.outcome, "Queued")
      yield* ops.redriveOutbox(child.chartName, child.instanceId, [emit.id])
      return yield* Effect.never
    }
    const target = yield* childOf(store, notifier.name)
    const head = required(yield* until(store.head(target), (row) => row?.status === "cancelled"))
    yield* until(store.duties.list(target), (rows) => !rows.length)
    const final = required(yield* until(ops.disposition(root, requestId), (r) => r?.outcome !== "Queued"))
    assert.equal((yield* store.head(root))?.resolving, null)
    assert.deepEqual(yield* ops.listParked(root.chartName), [])
    assert.equal(final.outcome, "ReplayCommitted")
    assert.deepEqual(final.pending, [])
    assert.equal(head.resolving, null)
    assert.equal(head.seq, 2)
    const rows = yield* sql<{ calls: number }>`SELECT calls FROM ${messages}`
    assert.deepEqual(
      rows.map((r) => r.calls),
      [2],
    )
    assert.deepEqual(yield* ops.listParked(notifier.name), [])
    return {
      status: head.status,
      epoch: head.epoch,
      outcome: final.outcome,
      emits: rows.length,
      deliveries: rows[0]?.calls,
    }
  })
}

const Lifetime = Timer.relative("Lifetime", { input: Schema.String }).each("Expiry")
const Key = Resource.make("Key", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Lifetime),
)
const Write = Activity.make("Write", { success: Schema.Struct({ key: Key.Output }) })
const archiveRules = Rules.of<typeof Archive>()
class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = archiveRules(this, ({ provide, invoke, on }) => [
    provide(Key),
    invoke(Write),
    on(Write.Done),
    on(Write.Error),
  ])
}
const archive = Statechart.make(Archive)
const parentRules = Rules.of<typeof Parent>()
class Parent extends State.Atomic<Parent>()("Parent") {
  static rules = parentRules(this, ({ spawn }) => [spawn(archive)])
}
const parent = Statechart.make(Parent)

function expiry(name: string, store: Storage, stop: Stop) {
  return Effect.gen(function* () {
    const { db } = store
    const { sql } = db
    const jobs = sql<{
      next_deliver_at: number
    }>`SELECT next_deliver_at FROM ${db.table("duties")} WHERE kind='Expiry'`
    const other = sql`SELECT id FROM ${db.table("duties")} WHERE kind<>'Expiry'`
    const held = sql`SELECT obligation_id FROM ${db.table("provider_obligations")} WHERE kind='Retention'`
    const engine = yield* Engine.StatechartEngine
    const resume = name.endsWith("-resume")
    const calls: string[] = []
    if (resume) {
      assert.equal((yield* jobs).length, 1)
      assert.equal((yield* held).length, 1)
    }
    const binding = Key.toLayer(
      Key.of({
        prepare: () => Effect.succeed("saved"),
        abandon: () => Effect.die("unexpected cleanup"),
        settle: ({ _tag, key }) =>
          Effect.sync(() => {
            assert.equal(key, "saved")
            calls.push(_tag)
          }),
      }),
    )
    yield* archive
      .register({
        activities: { Write: () => Effect.succeed({ key: "staged" }) },
        timers: {
          Lifetime: () => {
            assert(!resume)
            return 60000
          },
        },
      })
      .pipe(Effect.provide(binding))
    yield* parent.register()
    if (!resume) {
      yield* engine.start(parent.name, "owner")
      const job = required((yield* until(jobs, (rows) => !!rows.length))[0])
      assert.equal(job.next_deliver_at, 60000)
      yield* until(other, (rows) => !rows.length)
      yield* engine.interrupt(parent.name, "owner")
      yield* until(other, (rows) => !rows.length)
      const child = yield* childOf(store, archive.name)
      const head = required(yield* store.head(child))
      assert.equal(head.status, "cancelled")
      assert.deepEqual(calls, ["Publish"])
      assert.equal((yield* held).length, 1)
      stop({ status: head.status, epoch: head.epoch, seq: head.seq, deadline: job.next_deliver_at })
    }
    const child = yield* childOf(store, archive.name)
    yield* until(jobs, (rows) => !rows.length)
    assert.equal((yield* held).length, 0, "expiry consumed without retiring the closed child generation")
    yield* until(other, (rows) => !rows.length)
    const head = required(yield* store.head(child))
    assert.equal(head.status, "cancelled")
    assert.deepEqual(calls, ["Expire"])
    return { status: head.status, epoch: head.epoch, seq: head.seq, settlements: calls, retained: 0 }
  })
}

export function runObligation(name: string, store: Storage, sink: Sink, stop: Stop) {
  return Effect.gen(function* () {
    if (groups.replay.includes(name)) return yield* replay(name, store, sink, stop)
    if (groups.expiry.includes(name)) return yield* expiry(name, store, stop)
    return yield* staging(name, store, sink, stop)
  })
}

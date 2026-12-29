import assert from "node:assert/strict"
import { Clock, Deferred, Effect, Layer, Option } from "effect"
import { Engine, Identity, ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { RecoveryReadiness } from "@radiantops/motive-cluster"
import { CurrentGrant, type Grant, type Storage } from "@radiantops/motive-storage/internal"
import * as Send from "../../motive/fixtures/Send.js"
import { type makeSink, required, until } from "./Lab.js"

type Sink = Effect.Success<ReturnType<typeof makeSink>>
type Stop = (data: object) => never
const target = { chartName: Send.SendChart.name, instanceId: "thread" }
function edit(id: string, text = "confidential-" + id) {
  return { _tag: "Submit", ...Send.staged({ editId: id, submission: "t/" + id }, text) }
}
const A = edit("A")
const B = edit("B")
export function sendCut(stage: string, stop: Stop) {
  return (grant: Grant, d: Decision) => {
    if (grant.chartName !== target.chartName) return
    const { seq } = d.snapshot
    const root = Option.getOrThrow(d.snapshot.at(Send.Send))
    const info = { seq, epoch: grant.epoch, head: root.head, queue: root.queue.map((row) => row.editId) }
    if (stage === "admission" && seq === 2) {
      assert.deepEqual(info.queue, ["A"])
      stop(info)
    }
    if (
      stage === "published" &&
      d.plan.some((i) => i._tag === "Settle" && i.operation._tag === "Publish")
    ) {
      assert.equal(root.head, 0)
      assert.deepEqual(info.queue, ["A", "B"])
      stop(info)
    }
    if (
      stage === "acknowledged" &&
      d.plan.some((i) => i._tag === "Settle" && i.operation._tag === "Acknowledge")
    ) {
      assert.equal(root.head, 1)
      assert.deepEqual(info.queue, ["B"])
      assert(
        d.plan.some(
          (i) => i._tag === "Start" && d.snapshot.program.mounts[i.member.mount]?.tag === "Write",
        ),
      )
      stop(info)
    }
  }
}

export function verifySend(stage: string, store: Storage, sink: Sink, clusterPrefix: string) {
  return Effect.gen(function* () {
    const { db } = store
    const { sql } = db
    const head = required(yield* store.head(target))
    const jobs = yield* store.duties.list(target)
    const prepared = yield* sink.sql<{
      attempts: number
    }>`SELECT attempts FROM ${sink.sql(db.prefix + "_prepared")} ORDER BY revision`
    const effects = yield* sink.sql<{
      commit_id: string
      kind: string
      object_key: string
      seq: number
    }>`SELECT * FROM ${sink.sql(db.prefix + "_mutations")} ORDER BY kind,object_key`
    const receipts = yield* sql`SELECT * FROM ${db.table("receipts")}`
    const paths = yield* sql<{
      disposition: string
      obligation_id: string | null
    }>`SELECT disposition,obligation_id FROM ${db.table("preparations")}`
    assert.equal(head.incident_id, null)
    assert.equal(paths.length, stage === "prepared" ? 0 : stage === "drained" ? 2 : 1)
    for (const path of paths) {
      if (stage === "published") {
        assert.equal(path.disposition, "Preparing")
        assert.equal(path.obligation_id, null)
      } else {
        assert.equal(path.disposition, "Committed", "lost committed publication disposition")
        assert(path.obligation_id)
        if (stage === "persisted" || stage === "acknowledged")
          assert(jobs.some((j) => j.kind === "Publish" && j.id === path.obligation_id))
        if (stage === "erased" || stage === "drained")
          assert(!(yield* sql`SELECT 1 FROM ${db.table("publication_obligations")}`).length)
      }
    }
    if (stage === "prepared") {
      assert.equal(head.seq, 2)
      assert.equal(receipts.length, 1)
      assert.equal(prepared.length, 0)
      assert(
        jobs.some((j) => j.kind === "Activity") &&
          jobs.some((j) => j.kind === "Timer") &&
          jobs.some((j) => j.kind === "Birth"),
      )
      const dispatches = yield* sql<{
        tag: string
      }>`SELECT tag FROM ${sql(clusterPrefix + "_messages")} WHERE entity_id=${target.instanceId} AND processed=false`
      assert(
        dispatches.some((row) => row.tag === "Perform") && dispatches.some((row) => row.tag === "Due"),
        "joint dispatch missing after committed admission",
      )
    } else {
      // Only the crash before the key was committed can repeat preparation.
      assert.deepEqual(
        prepared.map((row) => row.attempts),
        stage === "drained" ? [2, 1] : [stage === "published" ? 1 : 2],
      )
      assert.equal(receipts.length, 2)
      if (stage === "published") {
        assert(!jobs.some((j) => j.kind === "Publish"))
        assert.equal(effects.length, 0)
      }
      if (stage === "persisted" || stage === "acknowledged") {
        const publication = required(jobs.find((j) => j.kind === "Publish"))
        assert.equal((yield* sql`SELECT * FROM ${db.table("publication_obligations")}`).length, 1)
        assert.equal(effects.length, stage === "persisted" ? 0 : 1)
        if (stage === "acknowledged") {
          assert.equal(publication.status, "delivering")
          assert.equal(effects[0]?.commit_id, publication.id)
          assert.equal(effects[0]?.object_key, "1")
        }
      }
      if (stage === "erased" || stage === "drained") {
        const ack = required(jobs.find((j) => j.kind === "Acknowledge"))
        if (stage === "erased") {
          assert(jobs.some((j) => j.kind === "Activity" && j.seq === ack.seq))
          assert.equal(effects.length, 1)
          assert.equal(effects[0]?.kind, "Publish")
        } else {
          assert.equal(jobs.length, 1)
          assert.equal(effects.length, 4)
          assert.equal(ack.status, "delivering")
          assert.equal(effects[0]?.commit_id, ack.id)
          assert.equal(effects[0]?.object_key, "t/A")
        }
      }
    }
  })
}

export function runSend(stage: string, store: Storage, sink: Sink, stop: Stop) {
  return Effect.gen(function* () {
    const { sql, fence } = sink
    const db = store.db
    const staging = sql(db.prefix + "_prepared")
    const changes = sql(db.prefix + "_mutations")
    const calls = sql(db.prefix + "_calls")
    const driver = yield* Engine.StatechartEngine
    const allowA = yield* Deferred.make<void>()
    const erasingA = yield* Deferred.make<void>()
    const finishA = yield* Deferred.make<void>()
    const erasedB = yield* Deferred.make<void>()
    yield* sql`CREATE TABLE IF NOT EXISTS ${staging} (id TEXT PRIMARY KEY, material_digest TEXT NOT NULL, revision INTEGER NOT NULL, attempts INTEGER NOT NULL)`
    yield* sql`CREATE TABLE IF NOT EXISTS ${changes} (commit_id TEXT PRIMARY KEY, kind TEXT NOT NULL, object_key TEXT NOT NULL, seq INTEGER NOT NULL)`
    yield* sql`CREATE TABLE IF NOT EXISTS ${calls} (commit_id TEXT NOT NULL, kind TEXT NOT NULL, object_key TEXT NOT NULL, seq INTEGER NOT NULL)`
    function external<A, E>(operation: Effect.Effect<A, E>) {
      return Effect.gen(function* () {
        assert(Option.isNone(yield* Effect.serviceOption(db.sql.transactionService)))
        const grant = Option.getOrThrow(yield* Effect.serviceOption(CurrentGrant))
        return yield* fence.mutate(grant, operation).pipe(Effect.orDie)
      })
    }
    function persist(id: string, kind: string, key: string, seq: number) {
      return external(
        Effect.andThen(
          sql`INSERT INTO ${calls} VALUES (${id},${kind},${key},${seq})`,
          sql`INSERT INTO ${changes} VALUES (${id},${kind},${key},${seq}) ON CONFLICT(commit_id) DO NOTHING`,
        ),
      ).pipe(
        Effect.map(() => {
          // The provider committed independently. Do not let the handler return a confirmation.
          if ((stage === "persisted" && kind === "Publish") || (stage === "erased" && key === "t/A"))
            stop({ id, kind, key, seq })
        }),
      )
    }
    const submission = Send.Submission.toLayer(
      Send.Submission.of({
        acquire: ({ key }) => Effect.succeed({ text: "confidential-" + key.slice(2) }),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        settle: ({ _tag, key, evidence, commit }) =>
          Effect.gen(function* () {
            assert.equal(_tag, "Acknowledge")
            assert.equal(evidence?.editId, key.slice(2))
            if (key === "t/A" && stage === "erased") {
              yield* Deferred.succeed(erasingA, undefined)
              yield* Deferred.await(finishA)
            }
            yield* persist(commit.id, _tag, key, commit.seq)
            if (key === "t/B") yield* Deferred.succeed(erasedB, undefined)
          }),
      }),
    )
    const transcript = Send.Transcript.toLayer(
      Send.Transcript.of({
        prepare: ({ grant, material }) =>
          Effect.gen(function* () {
            const revision = material.base + 1
            assert.equal(material.append, revision === 1 ? "confidential-A" : "confidential-B")
            const rows = yield* external(sql<{
              attempts: number
            }>`INSERT INTO ${staging} VALUES (${grant.id},${Identity.digest(material.append)},${revision},1)
          ON CONFLICT(id) DO UPDATE SET attempts=${staging}.attempts+1 WHERE ${staging}.material_digest=excluded.material_digest
          AND ${staging}.revision=excluded.revision RETURNING attempts`)
            assert.equal(rows.length, 1)
            if (stage === "prepared") stop({ revision, attempts: rows[0]?.attempts })
            return revision
          }),
        abandon: () => Effect.die("committed material abandoned"),
        settle: ({ _tag, key, commit }) => persist(commit.id, _tag, String(key), commit.seq),
      }),
    )
    const services = Layer.mergeAll(
      submission,
      transcript,
      Layer.succeed(Send.DecodeRevision)(Number),
      Layer.succeed(Send.EncodeRevision)(String),
    )
    yield* Send.AuditChart.register({ activities: { Scan: () => Effect.void } })
    yield* Send.SendChart.register({
      activities: {
        Write: (args) =>
          Effect.andThen(
            stage === "prepared"
              ? Deferred.await(allowA)
              : stage === "erased"
                ? Deferred.await(erasingA)
                : Effect.void,
            Send.write(args),
          ),
      },
      timers: { Deadline: ({ input }) => input.milliseconds },
      retries: { Backoff: ({ input }) => ({ times: input.limit }) },
    }).pipe(Effect.provide(services))
    const { chartName, instanceId } = target
    const submit = (raw: typeof A) =>
      driver.send(chartName, instanceId, raw, { messageId: raw.edit.editId })
    if (stage === "admission") {
      yield* driver.start(chartName, instanceId, { _tag: "Input", input: { thread: "t", head: "0" } })
      yield* submit(A)
      return yield* Effect.die("admission cut missed")
    }
    yield* (yield* RecoveryReadiness).awaitReady
    if (stage === "prepared") {
      yield* submit(B)
      yield* Deferred.succeed(allowA, undefined)
    }
    if (stage === "erased") {
      // B only starts once A is blocked in its first erasure. Wait until B
      // has even confirmed its own erasure before letting A touch the sink.
      yield* Deferred.await(erasedB)
      const [pending] = yield* until(store.duties.list(target), (rows) => rows.length === 1)
      assert(pending?.kind === "Acknowledge" && pending.payload_json.includes("t/A"))
      const root = Option.getOrThrow((yield* driver.snapshot(chartName, instanceId)).at(Send.Send))
      assert.equal(root.head, 2)
      assert.deepEqual(root.queue, [])
      const erased = yield* sql<{
        object_key: string
      }>`SELECT object_key FROM ${changes} WHERE kind='Acknowledge'`
      assert.deepEqual(
        erased.map((row) => row.object_key),
        ["t/B"],
      )
      yield* Deferred.succeed(finishA, undefined)
    }
    if (stage !== "drained") return yield* Effect.never
    yield* until(db.sql`SELECT id FROM ${db.table("duties")}`, (r) => !r.length)
    const frame = yield* driver.snapshot(chartName, instanceId)
    const root = Option.getOrThrow(frame.at(Send.Send))
    assert.equal(root.head, 2)
    assert.deepEqual(root.queue, [])
    const attempts = yield* sql<{ attempts: number }>`SELECT attempts FROM ${staging} ORDER BY revision`
    assert.deepEqual(
      attempts.map((r) => r.attempts),
      [2, 1],
    )
    const effects = yield* sql<{
      kind: string
      object_key: string
    }>`SELECT kind,object_key FROM ${changes} ORDER BY kind,object_key`
    assert.deepEqual(
      effects.map((r) => r.kind + " " + r.object_key),
      ["Acknowledge t/A", "Acknowledge t/B", "Publish 1", "Publish 2"],
    )
    // Compare every delivery with the one external write for that path, including its sequence.
    const deliveries = yield* sql<{
      kind: string
      object_key: string
      attempts: number
    }>`SELECT kind,object_key,CAST(count(*) AS INTEGER) AS attempts FROM ${calls}
       GROUP BY kind,object_key ORDER BY kind,object_key`
    assert.deepEqual(
      deliveries.map((r) => [r.kind, r.object_key, r.attempts]),
      [
        ["Acknowledge", "t/A", 2],
        ["Acknowledge", "t/B", 1],
        ["Publish", "1", 2],
        ["Publish", "2", 1],
      ],
    )
    assert.equal((yield* sql`SELECT * FROM ${calls} EXCEPT SELECT * FROM ${changes}`).length, 0)
    const replayB = yield* submit(B)
    assert("contentDigest" in replayB)
    assert.equal(replayB.key, "B")
    assert.equal(replayB.contentDigest, Identity.digest(ResourceProtocol.canonical(B)))
    const births = yield* db.sql`SELECT * FROM ${db.table("births")} WHERE parent_chart='Send'`
    assert.equal(births.length, 2)
    const diary = yield* db.sql<{
      seq: number
    }>`SELECT seq FROM ${db.table("steps")} WHERE chart_name='Send' ORDER BY seq`
    assert(diary.length <= 3 && diary.every((s) => s.seq > 2))
    const replay = yield* submit(A)
    assert("contentDigest" in replay)
    assert.equal(replay.position.seq, 2)
    assert.equal(replay.contentDigest, Identity.digest(ResourceProtocol.canonical(A)))
    const conflict = yield* Effect.result(submit(edit("A", "changed")))
    assert(
      conflict._tag === "Failure" && conflict.failure._tag === "Conflict",
      "receipt content mismatch must conflict",
    )
    const now = yield* Clock.currentTimeMillis
    const left = required(replay.expiresAt) - now
    assert(
      left > 0 && left < required(db.options.receiptTtlMs),
      "a receipt has to live for its receiptTtlMs",
    )
    // Let the receipt expire now. Until here it has to outlast the start of every process above, and a busy
    // machine can need long for those.
    yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=${now} WHERE receipt_key=${JSON.stringify("A")}`
    const expired = yield* Effect.flip(submit(A))
    assert.equal(expired._tag, "ReceiptExpired")
    const tombstone =
      yield* db.sql`SELECT content_digest,position_seq,expires_at FROM ${db.table("receipts")} WHERE receipt_key=${JSON.stringify("A")}`
    assert.deepEqual(Object.values(required(tombstone[0])), [null, null, null])
    assert.equal((yield* Effect.flip(submit(edit("A", "late"))))._tag, "ReceiptExpired")
    assert.equal((yield* driver.snapshot(chartName, instanceId)).seq, frame.seq)
    const committed =
      yield* db.sql`SELECT DISTINCT obligation_id FROM ${db.table("preparations")} WHERE disposition='Committed'`
    assert.equal(committed.length, 2)
    for (const table of [
      "preparations",
      "heads",
      "members",
      "receipts",
      "steps",
      "duties",
      "provider_obligations",
      "publication_obligations",
      "births",
    ]) {
      const rows = yield* db.sql`SELECT * FROM ${db.table(table)}`
      assert(!JSON.stringify(rows).includes("confidential-"))
    }
    return {
      head: root.head,
      seq: frame.seq,
      preparations: attempts.map((row) => row.attempts),
      settlements: effects.length,
      committedPaths: committed.length,
      auditBirths: births.length,
      secondFinishedBeforeFirstErase: true,
      deliveries,
      replay: replay.position,
      conflict: conflict.failure._tag,
      expired: expired._tag,
      tombstone: true,
      retained: diary.map((s) => s.seq),
    }
  })
}

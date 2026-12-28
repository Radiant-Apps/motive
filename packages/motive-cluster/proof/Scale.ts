import assert from "node:assert/strict"
import { Clock, Effect, Exit, Layer, Schema } from "effect"
import { Statement } from "effect/sql"
import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Delivery, Kernel, Snapshot, type Stimulus } from "@radiantops/motive/driver"
import { type Storage, driverStorage } from "@radiantops/motive-storage/internal"
import { TimelySqlMessageStorage } from "@radiantops/motive-cluster/internal"
import * as Expiry from "../src/Expiry.js"
import * as Staging from "../src/Staging.js"
import * as Book from "../src/Book.js"
import { load, write, type Resident } from "../src/Checkpoint.js"
import { fold } from "../src/Fold.js"
import { Registry } from "../src/Runtime.js"
import { plan } from "../src/Plan.js"
import { database, postgres, record, required } from "./Lab.js"

const Add = Schema.TaggedStruct("Add", {})
const Restart = Schema.TaggedStruct("Restart", {})
const Jobs = Activity.make("Job", { success: Schema.Void }).each("Workers")
const rules = Rules.of<typeof Coordinator>()
const key = (n: number) => "m" + String(n).padStart(5, "0")
class Coordinator extends State.Atomic<Coordinator>()("Coordinator", { size: Schema.Int }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Jobs, ({ state }) => Array.from({ length: state.size }, (_, i) => key(i))),
    on(Restart).restart(Jobs, () => key(0)),
    on(Add).update(Coordinator, ({ target }) => ({ size: target.size + 1 })),
    on(Jobs.MemberDone),
  ])
}
const chart = Statechart.make(Coordinator, {
  input: Schema.Struct({ size: Schema.Int }),
  accepts: [Add, Restart],
  init: ({ input }) => [new Coordinator(input)],
})

function counter() {
  const data: { table: string; bytes: number }[] = []
  const count: Statement.Transformer = (stmt) =>
    Effect.sync(() => {
      const [text, values] = stmt.compile()
      // The write first locks its head and reads the size of the saved checkpoint.
      if (/^\s*SELECT /i.test(text)) return stmt
      const match = /^\s*(?:INSERT INTO|UPDATE|DELETE FROM) "scale_(\w+)"/i.exec(text)
      assert(match, "Unexpected data statement " + text.slice(0, 60))
      // Sum the actual scalar binds. Serializing the parameter array a second
      // time would count escape characters never sent to either database.
      let bytes = 0
      for (const v of values) {
        assert(v === null || typeof v === "string" || typeof v === "number")
        if (v !== null) bytes += Buffer.byteLength(String(v))
      }
      data.push({ table: required(match[1]), bytes })
      return stmt
    })
  return {
    count,
    summary: () => ({
      statements: data.length,
      bindBytes: data.reduce((sum, d) => sum + d.bytes, 0),
      tables: data.map((d) => d.table),
    }),
  }
}

/** Run the actual planner and checkpoint writer, independently counting
 * destination work (outside the checkpoint budget). No mock SQL executor. */
function testSize(store: Storage, size: number) {
  return Effect.gen(function* () {
    const { db } = store
    const owner = { chartName: chart.name, instanceId: "test-" + String(size).padStart(5, "0") }
    const reg = yield* chart.registration({ activities: { Job: () => Effect.never } })
    const uses = yield* Effect.scope
    const registry = new Registry(uses)
    registry.register(reg)
    const act = yield* registry.get(owner, uses)
    const { epoch } = yield* store.reserve(owner)
    const domain = {
      owner,
      epoch,
      act,
      uses,
      registry,
      options: { maximumDynamicOccurrencesPerInstance: 20000, trace: true },
    }
    const provenance = { _tag: "ExternalAdmission" as const, admissionId: "bench" }
    const resident: Resident = {}
    const trials = []
    for (const kind of ["birth", "update", "complete", "add"] as const) {
      const result = yield* db.transaction(
        Effect.gen(function* () {
          const head = required(yield* store.head(owner, "write"))
          let rosterReads = 0
          const read: Statement.Transformer = (stmt) =>
            Effect.sync(() => {
              if (stmt.compile()[0].includes("scale_members")) rosterReads++
              return stmt
            })
          const prior = yield* load(store, registry, reg, owner, head, true, {}, resident).pipe(
            Effect.provideService(Statement.CurrentTransformer, read),
          )
          assert.equal(rosterReads, 0, "hot checkpoint reloaded the family")
          const { frame } = prior
          let stimulus: Stimulus | undefined
          if (kind === "update") stimulus = { _tag: "Event", address: "Restart", event: Restart.make({}) }
          if (kind === "add") stimulus = { _tag: "Event", address: "Add", event: Add.make({}) }
          if (kind === "complete") {
            const item = required(Snapshot.member(required(frame), 0, key(0)))
            stimulus = {
              ...item,
              _tag: "Outcome",
              exit: Exit.succeed(undefined),
              finish: Delivery.finish(required(item.delivery)),
            }
          }
          const d = yield* fold(
            domain,
            frame,
            stimulus,
            { size },
            frame?.facets ?? Snapshot.empty,
            prior.book,
            yield* Clock.currentTimeMillis,
            kind,
            provenance,
          )
          assert(d.committed)
          const deltas =
            frame && stimulus ? Kernel.memberDeltas(d, frame, stimulus) : Kernel.memberDeltas(d)
          assert.equal(deltas.length, kind === "birth" ? size : 1)
          const work = counter()
          const checkpoint = counter()
          const start = yield* Clock.currentTimeNanos
          yield* plan(store, domain, d, stimulus, undefined, 0, provenance).pipe(
            Effect.provideService(Statement.CurrentTransformer, work.count),
          )
          yield* write(
            store,
            registry,
            reg,
            prior,
            epoch,
            d,
            stimulus,
            { _tag: kind },
            provenance,
            0,
            undefined,
            resident,
          ).pipe(Effect.provideService(Statement.CurrentTransformer, checkpoint.count))
          const elapsedMs = Number((yield* Clock.currentTimeNanos) - start) / 1e6
          const delta = checkpoint.summary()
          // However large the family, one statement each. The one on "member_fields" removes values no longer used.
          if (kind === "birth") assert(delta.statements <= 5)
          else {
            assert.deepEqual(delta.tables, ["heads", "member_fields", "members", "steps"])
            assert(delta.bindBytes < 4096)
          }
          return { kind, elapsedMs, rosterReads, changed: deltas.length, delta, work: work.summary() }
        }),
      )
      trials.push(result)
    }
    const { sql } = db
    const head = required(yield* store.head(owner))
    const members = yield* store.members(owner)
    assert.equal(members.length, size + 1)
    const [stored] = yield* sql<{
      n: string | number
    }>`SELECT count(*) AS n FROM ${db.table("duties")} WHERE instance_id=${owner.instanceId}`
    assert.equal(Number(stored?.n), size)
    const steps = yield* store.inspect.steps(owner)
    assert.deepEqual(
      steps.map((step) => step.seq),
      [1, 2, 3, 4],
      "the redelivery window keeps every step during this measurement",
    )
    assert(!head.head_json.includes(key(0)))
    const after = yield* load(store, registry, reg, owner, head, false)
    const frame = required(after.frame)
    assert.equal(Snapshot.member(frame, 0, key(0))?.status, "Settled")
    assert.equal(Snapshot.member(frame, 0, key(size))?.status, "Running")
    assert.equal(required(Snapshot.member(frame, 0, key(size))?.delivery).epoch, epoch)
    return { size, headBytes: Buffer.byteLength(head.head_json), trials }
  })
}

const scale = Effect.gen(function* () {
  const store = yield* driverStorage
  const sizes = yield* Effect.forEach([1, 100, 10000], (n) => testSize(store, n))
  for (let i = 1; i <= 3; i++) {
    const samples = sizes.map((row) => required(row.trials[i]).delta)
    assert.equal(new Set(samples.map((s) => s.statements)).size, 1)
    const bytes = samples.map((s) => s.bindBytes)
    assert(Math.max(...bytes) - Math.min(...bytes) < 64)
  }
  record("scaling", {
    sizes,
    stepRetention: store.db.retention,
    redeliveryWindowMs: store.db.redeliveryWindowMs,
    counts: "SQL data writes and UTF-8 text bind bytes inside the checkpoint and planner",
  })
  if (postgres) yield* plans(store)
})

interface Node {
  readonly "Node Type": string
  readonly "Index Name"?: string
  readonly "Relation Name"?: string
  readonly Plans?: readonly Node[]
}
function nodes(node: Node): readonly Node[] {
  return [node, ...(node.Plans ?? []).flatMap(nodes)]
}
function plans(store: Storage) {
  return Effect.gen(function* () {
    const { sql } = store.db
    yield* sql`INSERT INTO scale_heads(chart_name,instance_id,start_id,seq,epoch,status,head_json,updated_at)
      SELECT 'History','i'||i,'s'||i,1,1,CASE WHEN i%90=0 THEN 'parked' ELSE 'running' END,'{}',i/10 FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_steps(chart_name,instance_id,seq,occurred_at,event_json,provenance_json,trace_json,undo_json)
      SELECT 'History','diary',i,i,'{}','{}','[]','{}' FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_receipts (chart_name,instance_id,address,receipt_key,content_digest,position_seq,expires_at)
      SELECT 'History','diary','Append',i::text,repeat('a',64),i,CASE WHEN i%10=0 THEN i END FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_duties (id,chart_name,instance_id,seq,action_index,source,kind,destination,payload_json,status,next_deliver_at)
      SELECT 'd'||i,'History','i'||i,i,1,'Step','Timer','clock','{}',
        CASE WHEN i%100=0 THEN 'pending' ELSE 'deferred' END,CASE WHEN i%100=0 THEN i END FROM generate_series(1,20000) i`
    // Exercise the real Effect message DDL and the partial index installed by
    // TimelySqlMessageStorage. Close the test sharding layer before seeding.
    yield* Effect.scoped(
      Layer.build(TimelySqlMessageStorage.layerWith({ clusterPrefix: "scale_rpc" })).pipe(Effect.asVoid),
    )
    yield* sql`INSERT INTO scale_rpc_messages (id,shard_id,entity_type,entity_id,kind,request_id,processed,deliver_at)
      SELECT i,'default:1','History','i'||i,0,i,i%100<>0,i FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_provider_changes (provider_id,revision,undo_json)
      SELECT 'p'||(i/100),i,'{}' FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_provider_ledgers (provider_id,chart_name,instance_id,revision,ledger_json)
      SELECT 'p'||i,'History','i'||i,1,'{}' FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_provider_obligations (provider_id,obligation_id,kind,payload_json,next_deliver_at)
      SELECT 'p'||i,'d'||i,'Retention','{}',i FROM generate_series(1,20000) i`
    yield* sql`INSERT INTO scale_preparations (run_id,provider_id,path_id,disposition,obligation_id)
      SELECT md5((i/2)::text),'p'||(i/2),md5(i::text),'Committed','d'||i FROM generate_series(1,40000) i`
    const [run] = yield* sql<{ id: string }>`SELECT md5('18001') AS id`
    for (const table of [
      "provider_ledgers",
      "provider_obligations",
      "preparations",
      "heads",
      "steps",
      "receipts",
      "members",
      "duties",
      "rpc_messages",
      "provider_changes",
    ])
      yield* sql`ANALYZE ${store.db.table(table)}`
    const statements = {
      manifest: Staging.manifest(store.db, required(run).id),
      paths: Staging.lockPaths(store.db, [required(run).id]),
      expiry: Expiry.page(store.db, 18500, {
        next_deliver_at: 18000,
        provider_id: "p18000",
        obligation_id: "d18000",
      }),
      matching: Expiry.matching(
        store.db,
        Array.from({ length: 128 }, (_, i) => ({ id: "d" + (18001 + i) })),
      ),
      alarm: sql`SELECT deliver_at FROM scale_rpc_messages
        WHERE processed=false AND deliver_at IS NOT NULL AND deliver_at>17999 ORDER BY deliver_at,shard_id LIMIT 1`,
      ledger: Book.history(store.db, [
        { provider_id: "p180", after_revision: 18093, through_revision: 18099 },
      ]),
      head: sql`SELECT * FROM scale_heads WHERE chart_name='History' AND instance_id='i9000' FOR UPDATE`,
      member: sql`SELECT member_json FROM scale_members WHERE chart_name='Coordinator' AND instance_id='test-10000'
        AND mount_id=(SELECT mount_id FROM scale_members ORDER BY chart_name,instance_id,mount_id,member_key LIMIT 1) AND member_key=${JSON.stringify(key(999))}`,
      diary: sql`SELECT * FROM scale_steps WHERE chart_name='History' AND instance_id='diary' AND seq>=18000 ORDER BY seq LIMIT 51`,
      receipt: sql`SELECT content_digest,position_seq,expires_at FROM scale_receipts WHERE chart_name='History' AND instance_id='diary'
        AND address='Append' AND receipt_key='15001'`,
      scheduled: sql`SELECT next_deliver_at FROM scale_duties WHERE next_deliver_at IS NOT NULL AND next_deliver_at>=1000
        ORDER BY next_deliver_at,chart_name,instance_id LIMIT 1`,
      live: sql`SELECT instance_id, MIN(CASE WHEN status='pending' THEN 0 ELSE claim_epoch END) AS oldest
        FROM scale_duties WHERE chart_name='History' AND instance_id>'i4900' AND status IN ('pending','delivering')
        AND (next_deliver_at IS NULL OR next_deliver_at<=20000) GROUP BY instance_id ORDER BY instance_id LIMIT 32`,
      parked: sql`SELECT instance_id,updated_at,seq,incident_id FROM scale_heads WHERE chart_name='History' AND status='parked'
        AND (updated_at,instance_id)>(1000,'i10000') ORDER BY updated_at,instance_id LIMIT 32`,
    }
    const results: Record<string, object> = {}
    for (const [name, query] of Object.entries(statements)) {
      const [result] = yield* sql<{
        "QUERY PLAN": readonly { Plan: Node }[]
      }>`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) ${query}`
      const plan = required(result?.["QUERY PLAN"][0])
      assert(Number(Reflect.get(plan.Plan, "Actual Rows")) > 0, name + " query returned no rows")
      const scans = nodes(plan.Plan)
      assert(!scans.some((n) => n["Node Type"].includes("Seq Scan")), name + " sequential scan")
      assert(
        scans.some((n) => n["Index Name"]),
        name + " index missing",
      )
      results[name] = { query: query.compile()[0], plan }
    }
    record("plans", { server: required((yield* sql`SHOW server_version_num`)[0]), results })
  })
}
await Effect.runPromise(
  Effect.scoped(scale).pipe(
    Effect.provide(database({ prefix: "scale", stepRetention: 1 })),
    Effect.timeout("3 minutes"),
  ),
)

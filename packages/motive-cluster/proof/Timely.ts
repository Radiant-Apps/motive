import assert from "node:assert/strict"
import { Clock, Context, DateTime, Deferred, Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import { ClusterSchema, DeliverAt, Entity, EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { layerSingle } from "@radiantops/motive-cluster"
import { StatechartStorage, driver as storageDriver } from "@radiantops/motive-storage/internal"
import { database, postgres, record, required, until } from "./Lab.js"
import { countdown } from "./Recovery.js"

class Delivery extends Schema.Class<Delivery, { readonly brand: unique symbol }>("Delivery")({
  at: Schema.Finite,
}) {
  [DeliverAt.symbol]() {
    return DateTime.makeUnsafe(this.at)
  }
}
const alarm = Entity.make("WakeProof", [
  Rpc.make("Ring", { payload: Delivery }).annotate(ClusterSchema.Persisted, true),
])
const Mark = Schema.TaggedStruct("Mark", {})
// Fail decoding on the caller after the owning runner has committed.
let rejectReply = false
const Marked = Schema.TaggedStruct("Marked", {
  n: Schema.FiniteFromString.check(Schema.makeFilter(() => !rejectReply)),
})
const rules = Rules.of<typeof Counter>()
class Counter extends State.Atomic<Counter>()("Counter", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Mark)
      .update(Counter, ({ target }) => ({ count: target.count + 1 }))
      .emit(Marked, ({ state }) => ({ n: state.count })),
  ])
}
const counter = Statechart.make(Counter, { accepts: [Mark] })
type Driver = Engine.Driver
function causal(writer: Driver, reader: Driver, id: string) {
  return Effect.gen(function* () {
    const frames: number[] = []
    const ready = yield* Deferred.make<void>()
    const allow = yield* Deferred.make<void>()
    const denied = Schema.TaggedStruct("Denied", {})
    const surface = View.make(counter).withView("visible", counter.select(Query.of("constant")), {
      schema: Schema.String,
      error: denied,
      authorize: ({ position }) =>
        Effect.gen(function* () {
          frames.push(position.seq)
          yield* Deferred.succeed(ready, undefined)
          if (position.seq === 2) yield* Deferred.await(allow)
          if (position.seq === 3) return yield* Effect.fail(denied.make({}))
        }),
    })
    yield* writer.start(counter.name, id)
    const send = writer.send(counter.name, id, { _tag: "Mark" })
    const reply = yield* send
    assert.equal(reply.outcome, "Handled")
    assert("result" in reply)
    assert.equal(reply.result.plan.length, 1)
    const emit = required(reply.result.plan[0])
    assert.equal(emit._tag, "Emit")
    assert.deepEqual(emit.event, { _tag: "Marked", n: 1 })
    const { position } = reply
    assert.equal(position.seq, 2)
    const stream = yield* Effect.forkScoped(
      reader.observeView(surface, id, "visible", { after: position }).pipe(Stream.runDrain, Effect.flip),
    )
    yield* Deferred.await(ready)
    yield* send
    yield* send
    yield* Deferred.succeed(allow, undefined)
    const denial = yield* Fiber.join(stream)
    assert.equal(denial._tag, "ViewRefused")
    assert.deepEqual(frames, [2, 3])
    const future = yield* Effect.forkScoped(
      reader.readView(surface, id, "visible", { after: { ...position, seq: 5 } }),
    )
    yield* send
    const result = yield* Fiber.join(future)
    assert.equal(result.position.seq, 5)
    const terminal = yield* writer.interrupt(counter.name, id)
    const impossible = yield* Effect.flip(
      reader.readView(surface, id, "visible", { after: { ...position, seq: terminal.seq + 1 } }),
    )
    assert.equal(impossible._tag, "PositionMismatch")
    const resumed = yield* reader.changes(counter.name, id, { after: { seq: 4 } }).pipe(
      Stream.map((x) => x.cursor.seq),
      Stream.runCollect,
    )
    assert.deepEqual(resumed, [5, 6])
    const gaps: string[] = []
    for (const seq of [1, 7]) {
      const fault = yield* reader
        .changes(counter.name, id, { after: { seq } })
        .pipe(Stream.runHead, Effect.flip)
      assert.equal(fault._tag, "ChangesHistoryGap")
      gaps.push(fault._tag)
    }
    return {
      frames,
      remotePlan: emit._tag,
      denied: denial._tag,
      unreachable: impossible._tag,
      resumed,
      gaps,
    }
  })
}

const run = Effect.scoped(
  Effect.gen(function* () {
    const delays = new Map<string, number>()
    const clock = yield* Clock.Clock
    const done = yield* Deferred.make<void>()
    const chart = new Map<string, { deadline: number; runner: string; fired?: number }>()
    const probes: { at: number; delayMs: number; runner: string }[] = []
    function check() {
      if (probes.length === 5 && [...chart.values()].filter((v) => v.fired !== undefined).length === 5)
        Deferred.doneUnsafe(done, Effect.void)
    }
    let brokenId: string | undefined
    function runner(role: "A" | "B") {
      return Effect.gen(function* () {
        const layer = layerSingle({
          runnerStorage: "sql",
          clusterPrefix: "wake_rpc",
          rediscoverMillis: 30000,
          recoveryIntervalMillis: 30000,
          shardingConfig: {
            runnerAddress: Option.some(RunnerAddress.make("localhost", role === "A" ? 43001 : 43002)),
            shardsPerGroup: 16,
            refreshAssignmentsInterval: "100 millis",
            entityMessagePollInterval: "30 seconds",
            entityReplyPollInterval: "10 millis",
          },
          onCommit: (grant, d) => {
            if (grant.chartName === counter.name && grant.instanceId === brokenId && d.meta.seq === 2)
              rejectReply = true
            if (grant.chartName !== countdown.name) return
            const { instanceId: id } = grant
            if (d.snapshot._tag === "Running")
              chart.set(id, { deadline: required(d.snapshot.timers[0]?.deadline), runner: role })
            else {
              const row = required(chart.get(id))
              assert.equal(row.runner, role)
              row.fired = clock.currentTimeMillisUnsafe()
              check()
            }
          },
        }).pipe(
          Layer.provideMerge(database({ prefix: "wake", stepRetention: 3, redeliveryWindowMs: 0 })),
          Layer.fresh,
        )
        const ctx = yield* Layer.build(layer)
        const sharding = Context.get(ctx, Sharding.Sharding)
        const driver = Context.get(ctx, Engine.StatechartEngine)
        const store = storageDriver(Context.get(ctx, StatechartStorage).db)
        yield* sharding.registerEntity(
          alarm,
          Effect.succeed(
            alarm.of({
              Ring: ({ payload }) =>
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis
                  probes.push({ at: payload.at, delayMs: now - payload.at, runner: role })
                  check()
                }),
            }),
          ),
        )
        yield* countdown
          .register({ timers: { Bell: ({ meta }) => required(delays.get(meta.instanceId)) } })
          .pipe(Effect.provideContext(ctx))
        yield* counter.register().pipe(Effect.provideContext(ctx))
        return { sharding, driver, store }
      })
    }
    const a = yield* runner("A")
    const b = yield* runner("B")
    const { sql } = a.store.db
    assert.notEqual(sql, b.store.db.sql)
    const assignments = yield* until(
      sql<{ address: string }>`SELECT address FROM wake_rpc_locks`,
      (r) => r.length === 16 && new Set(r.map((x) => x.address)).size === 2,
    )
    assert.equal(assignments.length, 16)
    const ids = yield* until(
      Effect.sync(() =>
        Array.from({ length: 128 }, (_, i) => "remote-" + i).filter((id) => {
          const shard = b.sharding.getShardId(EntityId.make(id), "default")
          return b.sharding.hasShardId(shard) && !a.sharding.hasShardId(shard)
        }),
      ),
      (ids) => ids.length >= 7,
    )
    const views = yield* causal(a.driver, b.driver, ids[5]!)
    brokenId = required(ids[6])
    yield* a.driver.start(counter.name, brokenId)
    const request = a.driver.send(counter.name, brokenId, { _tag: "Mark" }, { messageId: "reply" })
    const failed = yield* Effect.flip(request)
    assert.equal(failed._tag, "CheckpointIncompatible")
    assert.equal(failed.artifact, "Plan")
    assert.equal(failed.phase, "Reply")
    assert.equal(failed.seq, 2)
    rejectReply = false
    const receipt = yield* request
    assert("key" in receipt)
    assert.equal(receipt.position.seq, 2)
    assert.equal((yield* b.driver.snapshot(counter.name, brokenId)).seq, 2)
    const reply = { fault: failed._tag, phase: failed.phase, receiptSeq: receipt.position.seq }
    const client = yield* a.sharding.makeClient(alarm)
    for (const [i, delay] of [3800, 2300, 3400, 2600, 3000].entries()) {
      const id = ids[i]!
      delays.set(id, delay)
      yield* a.driver.start(countdown.name, id)
      assert.equal(chart.get(id)?.runner, "B")
    }
    const start = yield* Clock.currentTimeMillis
    for (const [i, delay] of [3600, 2000, 3200, 2450, 2800].entries())
      yield* client(ids[i]!).Ring(new Delivery({ at: start + delay }), { discard: true })
    yield* Deferred.await(done)
    const timerJitterMs = [...chart.values()].map((row) => required(row.fired) - row.deadline)
    const remoteJitterMs = probes.map((p) => p.delayMs)
    assert.deepEqual(
      probes.map((p) => p.at - start),
      [2000, 2450, 2800, 3200, 3600],
    )
    assert(probes.every((p) => p.runner === "B"))
    const worst = Math.max(...timerJitterMs, ...remoteJitterMs)
    assert(
      worst < 100 && Math.min(...timerJitterMs, ...remoteJitterMs) >= 0,
      "cross-runner deadline exceeded",
    )
    return {
      fallbackMs: 30000,
      origin: "A",
      owner: "B",
      remoteJitterMs,
      timerJitterMs,
      worst,
      views,
      reply,
    }
  }),
)
assert(postgres)
record("timely", await Effect.runPromise(run.pipe(Effect.timeout("20 seconds"))))

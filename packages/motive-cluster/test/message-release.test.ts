import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import {
  before,
  changed,
  child,
  one,
  order,
  parent,
  Poke,
  requiresInput,
  Stop,
  Submit,
  two,
  upgrade,
  upgradeChild,
  version,
  warnings,
} from "../../motive/test/message-release.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const poll = { schedule: Schedule.spaced("20 millis"), times: 150 }
const db = (prefix: string) => database({ prefix }).pipe(Layer.orDie)
const start = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(order.chartName, order.instanceId)
  return engine
})
const waiting = (target: { chartName: string; instanceId: string } = order, attempts = 0) =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    return yield* store.duties.list(target).pipe(
      Effect.repeat({
        ...poll,
        until: ([d]) =>
          !d || (d.attempts > attempts && d.status === "pending" && d.next_deliver_at !== null),
      }),
    )
  })
// The runner may take over the machine mid-migration, which refuses safely.
const settle = <A, E extends { readonly _tag: string }, R>(migrate: Effect.Effect<A, E, R>) =>
  Effect.retry(migrate, {
    while: (error) => error._tag === "MigrationSourceChanged",
    schedule: Schedule.spaced("50 millis"),
    times: 20,
  })
const locate = Effect.gen(function* () {
  const store = yield* driverStorage
  const [row] = yield* store.db.sql<{
    instance_id: string
  }>`SELECT instance_id FROM ${store.db.table("heads")} WHERE chart_name=${child.name} AND seq>=1`.pipe(
    Effect.repeat({ ...poll, until: (rows) => rows.length > 0 }),
  )
  return { chartName: child.name, instanceId: row!.instance_id }
})

it.live(
  "different builds deliver a readable birth, sends, subscribed event and outcome on day one",
  () =>
    Effect.gen(function* () {
      yield* child.register({}, version({ release: "1", build: "review-v1" }))
      yield* parent.register(undefined, version({ release: "1", build: "order-v1" }))
      const engine = yield* start
      yield* engine.send(parent.name, order.instanceId, Submit.make({}))
      expect(yield* waiting()).toEqual([])
      expect(yield* engine.awaitTerminal(parent.name, order.instanceId)).toMatchObject({
        _tag: "Done",
        value: true,
      })
    }).pipe(
      Effect.provide(layerSingle({ clusterPrefix: "builds_c" }).pipe(Layer.provideMerge(db("builds")))),
    ),
  15000,
)

for (const unreadable of [false, true]) {
  it.live(
    unreadable
      ? "after a parent migration a held Send cannot keep the child running past Stop"
      : "after a parent migration the old child receives a readable Send and stops",
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const original = yield* parent.registration(undefined, version(one))
        const runner = layerSingle({
          clusterPrefix: unreadable ? "held_c" : "mixed_c",
          recoveryIntervalMillis: 50,
          migrationSources: [original],
        })
        const loop = { activities: { Loop: () => Effect.never } }
        const target = yield* Effect.gen(function* () {
          yield* before.register(loop, version(one))
          yield* (yield* Engine.StatechartEngine).register(original)
          yield* start
          return yield* locate
        }).pipe(Effect.provide(runner, { local: true }))
        const held = yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* before.register(loop, version(one))
          yield* parent.register(undefined, version(two, one))
          yield* SM.migrate({ declaration: upgrade, instanceId: order.instanceId }).pipe(settle)
          yield* engine.send(parent.name, order.instanceId, unreadable ? Submit.make({}) : Poke.make({}))
          const jobs = yield* waiting()
          expect((yield* engine.snapshot(target.chartName, target.instanceId)).states[0]).toMatchObject({
            pings: 1,
          })
          if (!unreadable) {
            expect(jobs).toEqual([])
            return
          }
          expect(jobs).toMatchObject([{ kind: "Send", status: "pending" }])
          const first = jobs[0]!
          expect(JSON.parse(first.payload_json)).toMatchObject({ address: "Confirm", sender: two })
          yield* engine.send(parent.name, order.instanceId, Poke.make({}))
          return first
        }).pipe(Effect.provide(runner, { local: true }))
        if (held) {
          const { messages, logger } = warnings(two.build)
          // The runner above may have tried the Send again before it closed.
          const attempts = (yield* store.duties.list(order))[0]!.attempts
          yield* Effect.gen(function* () {
            // Roll back both registrations. The queued command still came from release 2.
            yield* before.register(loop, version(one))
            const engine = yield* Engine.StatechartEngine
            yield* engine.register(original)
            const jobs = yield* waiting(order, attempts)
            expect(jobs[0]!.attempts).toBeGreaterThan(attempts)
            expect(jobs).toMatchObject([
              { id: held.id, payload_json: held.payload_json },
              { kind: "Send", attempts: 0 },
            ])
            expect(yield* store.head(target)).toMatchObject({ status: "running", incident_id: null })
            expect((yield* engine.snapshot(target.chartName, target.instanceId)).states[0]).toMatchObject({
              pings: 1,
            })
            // Prove Stop can run before another retry becomes eligible.
            yield* store.db
              .sql`UPDATE ${store.db.table("duties")} SET next_deliver_at=9007199254740991 WHERE id=${held.id}`
          }).pipe(Effect.provide(runner, { local: true }), Effect.provide(logger))
          expect(messages).toHaveLength(1)
        }
        const started = yield* Deferred.make<void>()
        const stopped = yield* Deferred.make<void>()
        const install = before.register(
          {
            activities: {
              Loop: () =>
                Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
                  Effect.ensuring(Deferred.succeed(stopped, undefined)),
                ),
            },
          },
          version(one),
        )
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* install
          yield* parent.register(undefined, version(two, one))
          yield* Deferred.await(started)
          expect(yield* Deferred.isDone(stopped)).toBe(false)
          yield* engine.send(parent.name, order.instanceId, Stop.make({}))
          yield* Deferred.await(stopped)
          expect(
            yield* store
              .head(target)
              .pipe(Effect.repeat({ ...poll, until: (h) => h?.status === "cancelled" })),
          ).toMatchObject({ status: "cancelled" })
          if (held)
            yield* store.db
              .sql`UPDATE ${store.db.table("duties")} SET next_deliver_at=NULL WHERE id=${held.id}`
          expect(
            yield* store.duties.list(order).pipe(Effect.repeat({ ...poll, until: (rows) => !rows.length })),
          ).toEqual([])
          expect(yield* store.head(order)).toMatchObject({ status: "done", incident_id: null })
        }).pipe(Effect.provide(runner, { local: true }))
      }).pipe(Effect.provide(db(unreadable ? "held" : "mixed"))),
    20000,
  )
}

it.live(
  "migrating only the running child delivers the held Send",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const original = yield* parent.registration(undefined, version(one))
      const loop = { activities: { Loop: () => Effect.never } }
      const runner = layerSingle({
        clusterPrefix: "recover_c",
        recoveryIntervalMillis: 50,
        migrationSources: [original, yield* before.registration(loop, version(one))],
      })
      const target = yield* Effect.gen(function* () {
        yield* before.register(loop, version(one))
        yield* (yield* Engine.StatechartEngine).register(original)
        yield* start
        return yield* locate
      }).pipe(Effect.provide(runner, { local: true }))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* before.register(loop, version(one))
        yield* parent.register(undefined, version(two, one))
        yield* SM.migrate({ declaration: upgrade, instanceId: order.instanceId }).pipe(settle)
        yield* engine.send(parent.name, order.instanceId, Submit.make({}))
        expect(yield* waiting()).toMatchObject([{ kind: "Send", status: "pending" }])
      }).pipe(Effect.provide(runner, { local: true }))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* child.register({}, version(two))
        yield* parent.register(undefined, version(two, one))
        const head = yield* store.head(order)
        const fence = { target: order, epoch: "child-only", migrationId: upgradeChild.migrationId }
        yield* SM.beginMigrationFence({ ...fence, sourceSeq: head!.seq })
        yield* SM.migrate({
          declaration: upgradeChild,
          instanceId: target.instanceId,
          migrationEpoch: fence.epoch,
        }).pipe(settle)
        yield* SM.closeMigrationFence(fence)
        // Only the held Confirm can finish the child and set this value.
        expect(yield* engine.awaitTerminal(parent.name, order.instanceId)).toMatchObject({
          _tag: "Done",
          value: true,
        })
      }).pipe(Effect.provide(runner, { local: true }))
    }).pipe(Effect.provide(db("recover"))),
  20000,
)

it.live(
  "an unreadable birth waits at its sender until a compatible child can start",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const runner = layerSingle({ clusterPrefix: "birth_c", recoveryIntervalMillis: 50 })
      yield* Effect.gen(function* () {
        yield* requiresInput.register(undefined, version(two))
        yield* parent.register(undefined, version(one))
        const engine = yield* start
        yield* engine.send(parent.name, order.instanceId, Submit.make({}))
        const jobs = yield* waiting()
        expect(jobs).toMatchObject([{ kind: "Birth", status: "pending" }, { attempts: 0 }, { attempts: 0 }])
        expect(
          yield* store.head({ chartName: child.name, instanceId: jobs[0]!.destination }),
        ).toMatchObject({ seq: 0, incident_id: null })
      }).pipe(Effect.provide(runner, { local: true }))
      yield* Effect.gen(function* () {
        yield* child.register({}, version(two))
        yield* parent.register(undefined, version(one))
        expect(
          yield* store.duties.list(order).pipe(Effect.repeat({ ...poll, until: (rows) => !rows.length })),
        ).toEqual([])
        expect(
          yield* (yield* Engine.StatechartEngine).awaitTerminal(parent.name, order.instanceId),
        ).toMatchObject({ value: true })
      }).pipe(Effect.provide(runner, { local: true }))
    }).pipe(Effect.provide(db("birth_wait"))),
  15000,
)

it.live(
  "an unreadable outcome stays with the child without parking the parent",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      yield* changed.register(undefined, version(two))
      yield* parent.register(undefined, version(one))
      const engine = yield* start
      yield* engine.send(parent.name, order.instanceId, Submit.make({}))
      const target = yield* locate
      yield* store.head(target).pipe(Effect.repeat({ ...poll, until: (h) => h?.status === "done" }))
      expect(yield* waiting(target)).toMatchObject([{ kind: "ChildOutcome", status: "pending" }])
      expect(yield* store.head(order)).toMatchObject({ seq: 2, status: "running", incident_id: null })
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "outcome_c" }).pipe(Layer.provideMerge(db("outcome_wait"))),
      ),
    ),
  15000,
)

it.live(
  "a listed sender with an unknown event still causes a child contract mismatch",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      yield* before.register({ activities: { Loop: () => Effect.never } }, version(one, two))
      yield* parent.register(undefined, version(two))
      const engine = yield* start
      yield* engine.send(parent.name, order.instanceId, Submit.make({}))
      const target = yield* locate
      expect(
        yield* store.head(target).pipe(Effect.repeat({ ...poll, until: (h) => h?.status === "escalated" })),
      ).toMatchObject({ status: "escalated" })
    }).pipe(
      Effect.provide(layerSingle({ clusterPrefix: "listed_c" }).pipe(Layer.provideMerge(db("listed")))),
    ),
  15000,
)

it.live(
  "a decoding refusal rolls back take and a failed operator replay reports StillParked",
  () =>
    Effect.gen(function* () {
      let readable = false
      let broken = true
      const Append = Schema.TaggedStruct("Append", {
        n: Schema.Int.check(Schema.makeFilter(() => readable || "Unknown payload")),
      })
      class Inbox extends State.Atomic<Inbox>()("Inbox", {
        total: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
      }) {
        static rules = Rules.of<typeof Inbox>()(this, ({ on }) => [
          on(Append).update(Inbox, ({ event, target }) => {
            if (broken) throw new Error("Decision failed")
            return { total: target.total + event.n }
          }),
        ])
      }
      const inbox = Statechart.make(Inbox, { accepts: [Append] })
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const mailbox = yield* Mailbox
      const store = yield* driverStorage
      yield* inbox.register(undefined, version(one))
      const target = { chartName: inbox.name, instanceId: "inbox" }
      yield* engine.start(target.chartName, target.instanceId)
      const source = { chartName: "Producer", instanceId: "sender" }
      const grant = yield* store.reserve(source)
      const claim = (id: string, seq: number) =>
        Effect.gen(function* () {
          yield* store.duties.enqueue([
            {
              id,
              chart_name: source.chartName,
              instance_id: source.instanceId,
              seq,
              action_index: 0,
              kind: "Send",
              source: "Step",
              destination: target.instanceId,
              lane: null,
              next_deliver_at: null,
              payload_json: JSON.stringify({
                kind: "Send",
                target,
                sender: two,
                address: "Append",
                event: { _tag: "Append", n: 1 },
              }),
            },
          ])
          const [job] = yield* store.duties.claim(grant, 0)
          return {
            job,
            deliver: mailbox.request(target, {
              kind: "Work",
              id,
              epoch: grant.epoch,
              attempt: job!.attempts,
            }),
          }
        })
      const id = "append"
      const { job, deliver } = yield* claim(id, 1)
      expect(yield* Effect.flip(deliver)).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: expect.stringContaining(two.build),
      })
      expect(yield* store.duties.list(source)).toEqual([job])
      expect(yield* store.head(target)).toMatchObject({ seq: 1, incident_id: null })
      readable = true
      yield* deliver
      const [first] = yield* ops.listParked(inbox.name)
      expect(first?.duties).toMatchObject([{ id, state: "Failed" }])
      expect(yield* store.duties.list(source)).toEqual([])
      readable = false
      // A parked recipient must not take ownership of an unreadable packet either.
      const later = yield* claim("later", 2)
      expect(yield* Effect.flip(later.deliver)).toMatchObject({ _tag: "CheckpointIncompatible" })
      expect(yield* store.duties.list(source)).toEqual([later.job])
      const retry = (expectedIncidentId: string, requestId: string) =>
        Effect.gen(function* () {
          yield* ops.redriveParked({ target, expectedIncidentId, requestId })
          return yield* ops
            .disposition(target, requestId)
            .pipe(Effect.repeat({ ...poll, until: (d) => d?.outcome !== "Queued" }))
        })
      expect(yield* retry(first!.incidentId, "refused")).toMatchObject({ outcome: "StillParked" })
      const [next] = yield* ops.listParked(inbox.name)
      expect(next!.incidentId).not.toBe(first!.incidentId)
      readable = true
      broken = false
      expect(yield* retry(next!.incidentId, "fixed")).toMatchObject({ outcome: "ReplayCommitted" })
      expect((yield* deliver).answer.type).toBe("Stale")
      expect((yield* engine.snapshot(inbox.name, target.instanceId)).states[0]).toMatchObject({ total: 1 })
      yield* later.deliver
      expect((yield* later.deliver).answer.type).toBe("Stale")
      expect((yield* engine.snapshot(inbox.name, target.instanceId)).states[0]).toMatchObject({ total: 2 })
    }).pipe(
      Effect.provide(layerSingle({ clusterPrefix: "decode_c" }).pipe(Layer.provideMerge(db("decode")))),
    ),
  15000,
)

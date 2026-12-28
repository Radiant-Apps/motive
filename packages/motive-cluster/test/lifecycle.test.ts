import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Schedule, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Registry } from "../src/Runtime.js"
import { Pulse, wakeups } from "../src/TimelySqlMessageStorage.js"

const Bell = Timer.relative("Bell")
const Ping = Schema.TaggedStruct("Ping", {})
const rules = Rules.of<typeof Alarm>()
class Alarm extends State.Atomic<Alarm>()("Alarm") {
  static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done), on(Ping)])
}
const alarm = Statechart.make(Alarm, { accepts: [Ping] })
const target = { chartName: alarm.name, instanceId: "one" }
const live = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix })))
const peerRules = Rules.of<typeof Peer>()
class Peer extends State.Atomic<Peer>()("Peer") {
  static rules = peerRules(this, ({ on }) => [on(Ping)])
}
const peer = Statechart.make(Peer, { accepts: [Ping] })
const Worker = Activity.make("Worker", { success: Schema.Void, sends: [Ping] })
const workerRules = Rules.of<typeof Sender>()
class Sender extends State.Atomic<Sender>()("Sender") {
  static rules = workerRules(this, ({ invoke, on }) => [invoke(Worker), on(Ping), on(Worker.Done)])
}
const sender = Statechart.make(Sender, { accepts: [Ping] })
function refusal<A, E extends Engine.Fault>(body: Effect.Effect<A, E>) {
  return Effect.gen(function* () {
    const result = yield* Effect.result(body)
    if (result._tag !== "Failure" || result.failure._tag !== "RequestRoutingUnavailable")
      return yield* Effect.die(new Error("Expected a routing refusal before admission"))
    return result.failure.operation
  })
}
it("refuses self and peer waits before admission, leaving later turns and Activity progress usable", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const { db } = yield* driverStorage
      const peerCall = engine.send(peer.name, "one", Ping.make({}))
      const errors: string[] = []
      yield* peer.register()
      yield* engine.start(peer.name, "one")
      yield* alarm.register({
        timers: {
          Bell: () =>
            Effect.gen(function* () {
              expect(Option.isSome(yield* Effect.serviceOption(db.sql.transactionService))).toBe(true)
              errors.push(yield* refusal(engine.send(alarm.name, "one", Ping.make({}))))
              errors.push(yield* refusal(engine.send(alarm.name, "another", Ping.make({}))))
              errors.push(yield* refusal(peerCall))
              errors.push(yield* refusal(engine.start(peer.name, "later")))
              errors.push(yield* refusal(engine.interrupt(peer.name, "one")))
              errors.push(yield* refusal(engine.snapshot(peer.name, "one")))
              errors.push(yield* refusal(engine.awaitTerminal(peer.name, "one")))
              errors.push(yield* refusal(ops.listParked(peer.name)))
              return 60000
            }),
        },
      })
      yield* engine.start(alarm.name, "one")
      expect(errors).toEqual([
        "AwaitedOwnMailboxSend",
        "AwaitedPeerMailboxSendDuringTransaction",
        "AwaitedPeerMailboxSendDuringTransaction",
        "AwaitedPeerMailboxStartDuringTransaction",
        "AwaitedPeerMailboxInterruptDuringTransaction",
        "AwaitedSnapshotDuringTransaction",
        "AwaitedTerminalDuringTransaction",
        "AwaitedListParkedDuringTransaction",
      ])
      expect((yield* engine.snapshot(peer.name, "one")).seq).toBe(1)
      expect((yield* engine.snapshot(alarm.name, "one")).seq).toBe(1)
      expect(yield* peerCall).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      expect(yield* engine.send(alarm.name, "one", Ping.make({}))).toMatchObject({
        outcome: "Handled",
        position: { seq: 2 },
      })
      const complete = yield* Deferred.make<readonly string[]>()
      yield* sender.register({
        activities: {
          Worker: ({ send }) =>
            Effect.gen(function* () {
              expect(Option.isNone(yield* Effect.serviceOption(db.sql.transactionService))).toBe(true)
              const self = yield* refusal(engine.send(sender.name, "one", Ping.make({})))
              const other = yield* Effect.orDie(peerCall)
              yield* send(Ping.make({}))
              yield* engine.send(sender.name, "one", Ping.make({}), { discard: true }).pipe(Effect.orDie)
              yield* Deferred.succeed(complete, [self, other.outcome])
            }),
        },
      })
      yield* engine.start(sender.name, "one")
      expect(yield* Deferred.await(complete)).toEqual(["AwaitedOwnMailboxSend", "Handled"])
      expect((yield* engine.snapshot(peer.name, "one")).seq).toBe(3)
    }).pipe(Effect.provide(live("callback")), Effect.timeout("6 seconds")),
  )
}, 9000)

it("closes failed and interrupted initializers with their Exit and shares one successful allocation", async () => {
  const releases: string[][] = []
  let builds = 0
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const registry = new Registry(yield* Effect.scope)
        const blocked = yield* Deferred.make<void>()
        const retry = yield* Deferred.make<void>()
        const started = yield* Deferred.make<void>()
        const reg = yield* alarm.registration(
          Effect.gen(function* () {
            const n = yield* Effect.acquireRelease(
              Effect.sync(() => ++builds),
              (_, exit) =>
                Effect.sync(() => {
                  releases.push(Exit.isFailure(exit) ? exit.cause.reasons.map((r) => r._tag) : [])
                }),
            )
            if (n === 1) return yield* Effect.die(new Error("builder"))
            if (n === 2) {
              yield* Deferred.succeed(blocked, undefined)
              return yield* Effect.never
            }
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(retry)
            return { timers: { Bell: () => 60000 } }
          }),
        )
        registry.register(reg)
        const user = yield* Scope.make()
        const load = registry.get(target, user)
        expect(Exit.isFailure(yield* Effect.exit(load))).toBe(true)
        expect(releases).toEqual([["Die"]])
        const interrupted = yield* Effect.forkChild(load)
        yield* Deferred.await(blocked)
        yield* Fiber.interrupt(interrupted)
        expect(releases).toEqual([["Die"], ["Interrupt"]])
        const a = yield* Effect.forkChild(load)
        yield* Deferred.await(started)
        const b = yield* Effect.forkChild(load, { startImmediately: true })
        expect(builds).toBe(3)
        yield* Deferred.succeed(retry, undefined)
        const act = yield* Fiber.join(a)
        expect(yield* Fiber.join(b)).toBe(act)
        expect(yield* load).toBe(act)
        const other = yield* Scope.make()
        expect(yield* registry.get(target, other)).toBe(act)
        yield* Scope.close(user, Exit.void)
        expect(releases).toHaveLength(2)
        const later = yield* Scope.make()
        expect(yield* registry.get(target, later)).toBe(act)
        yield* Scope.close(other, Exit.void)
        yield* Scope.close(later, Exit.void)
        expect(releases).toHaveLength(3)
        expect(yield* registry.get(target, yield* Scope.make())).not.toBe(act)
        expect(builds).toBe(4)
      }).pipe(Effect.timeout("5 seconds")),
    ),
  )
  expect(releases).toEqual([["Die"], ["Interrupt"], [], []])
})
it("makes the handlers again after the first try died and closed what it had acquired", async () => {
  let builds = 0,
    closes = 0
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* alarm.register(
        Effect.gen(function* () {
          const n = yield* Effect.acquireRelease(
            Effect.sync(() => ++builds),
            () => Effect.sync(() => ++closes),
          )
          if (n === 1) return yield* Effect.die(new Error("first activation"))
          return { timers: { Bell: () => 60000 } }
        }),
      )
      const start = engine.start(alarm.name, "one")
      expect(yield* Effect.flip(start)).toMatchObject({ _tag: "InvalidRegistrable" })
      // The runner makes a short pause before it tries again.
      yield* Effect.retry(start, {
        while: (error) => error._tag === "InvalidRegistrable",
        schedule: Schedule.spaced("50 millis"),
      })
      expect((yield* engine.snapshot(alarm.name, "one")).seq).toBe(1)
      expect([builds, closes]).toEqual([2, 1])
    }).pipe(Effect.provide(live("rebuild")), Effect.timeout("8 seconds")),
  )
  expect(closes).toBe(builds)
}, 12000)

it.effect(
  "keeps a future wake during SQL failure, services it once and backs off until a notification",
  () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const pulse = new Pulse()
      const ticks = yield* Queue.unbounded<number>()
      const times: number[] = []
      const pollStorage = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        times.push(now)
        yield* Queue.offer(ticks, now)
      })
      const now = yield* Clock.currentTimeMillis
      yield* sql`CREATE TABLE delay_messages(deliver_at DOUBLE PRECISION, processed BOOLEAN, shard_id TEXT)`
      yield* sql`INSERT INTO delay_messages VALUES(${now + 500}, false, '1')`
      const loop = yield* Effect.forkScoped(
        wakeups(db, { pollStorage }, { clusterPrefix: "delay", rediscoverMillis: 30000 }, pulse),
      )
      expect(yield* Queue.take(ticks)).toBe(now)
      yield* sql`ALTER TABLE delay_messages RENAME TO delay_hidden`
      yield* pulse.notify
      expect(yield* Queue.take(ticks)).toBe(now)
      yield* TestClock.adjust(499)
      expect(times).toHaveLength(2)
      yield* TestClock.adjust(1)
      expect(yield* Queue.take(ticks)).toBe(now + 500)
      yield* TestClock.adjust(999)
      expect(times).toHaveLength(3)
      yield* TestClock.adjust(1)
      expect(yield* Queue.take(ticks)).toBe(now + 1500)
      yield* sql`ALTER TABLE delay_hidden RENAME TO delay_messages`
      yield* sql`INSERT INTO delay_messages VALUES(${now + 1700}, false, '1')`
      yield* pulse.notify
      expect(yield* Queue.take(ticks)).toBe(now + 1500)
      yield* TestClock.adjust(200)
      expect(yield* Queue.take(ticks)).toBe(now + 1700)
      yield* TestClock.adjust(5000)
      expect(times).toHaveLength(6)
      yield* Fiber.interrupt(loop)
    }).pipe(Effect.provide(database({ prefix: "backoff" }))),
  10000,
)

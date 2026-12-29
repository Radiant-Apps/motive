// One tab cannot make its worker hold more requests or streams than it allows.
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema, Stream } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, vi } from "vitest"
import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  BrowserInspect,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "../src/index.js"
import { makeLocks, makeSharedWorker } from "./sharedWorkers.js"

const Ring = Schema.TaggedStruct("Ring", {})
/** The handler that gives this timer its duration keeps a step busy. */
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Door>()
class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Quiet, Ringing])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ on }) => [on(Ring, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const door = Statechart.make(Door, { accepts: [Ring] })

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A worker that lets each tab wait for two requests and keep one stream open. */
const profile = (ring: () => Effect.Effect<number>) =>
  Effect.gen(function* () {
    const locks = makeLocks()
    const storage = IndexedDbStorage.layer({
      database: "door",
      namespace: "main",
      indexedDB: new IDBFactory(),
    })
    const worker = yield* makeSharedWorker(locks, (host) =>
      BrowserStatechartEngine.runResident(
        BrowserStatechartEngine.layer(door.toLayer({ timers: { Bell: ring } }), {
          beforeReady: Effect.void,
        }).pipe(Layer.provide(storage)),
        { ...host, lockName: "app", maximumRequestsPerTab: 2, maximumStreamsPerTab: 1 },
      ),
    )
    const tab = Effect.gen(function* () {
      vi.stubGlobal("navigator", { locks: locks.owner().locks })
      const services = yield* Layer.build(
        BrowserStatechartClient.layerResident({
          workerUrl: "/worker.js",
          workerName: "app",
          workerFactory: worker.open,
        }),
      )
      return {
        ...Context.get(services, Engine.StatechartEngine),
        inspect: Context.get(services, BrowserInspect),
      }
    })
    return { tab }
  })

it.live("a tab waits for at most its share of requests, and other tabs keep working", () =>
  Effect.gen(function* () {
    let rung = 0
    const ringing = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const { tab } = yield* profile(() =>
      Effect.suspend(() => {
        if (++rung === 2) Deferred.doneUnsafe(ringing, Effect.void)
        return Effect.as(Deferred.await(go), 3_600_000)
      }),
    )
    const [first, second] = [yield* tab, yield* tab]
    yield* first.declare(door)
    yield* second.declare(door)
    for (const instanceId of ["one", "two", "three"]) yield* first.start(door.name, instanceId)
    const held = yield* Effect.forEach(["one", "two"], (instanceId) =>
      Effect.forkChild(first.send(door.name, instanceId, Ring.make({}))),
    )
    yield* Deferred.await(ringing)
    const refused = yield* Effect.flip(first.snapshot(door.name, "three"))
    expect(refused).toBeInstanceOf(Engine.RequestCapacityExceeded)
    expect(refused).toMatchObject({ chartName: door.name, instanceId: "three", capacity: 2 })
    expect(refused.message).toContain("request capacity (2)")
    for (const error of [
      yield* Effect.flip(first.inspect.headCheckpoint({ chartName: door.name, instanceId: "three" })),
      yield* Effect.flip(first.inspect.instancesByStatus({ chartName: door.name, status: "running" })),
    ]) {
      expect(error).toBeInstanceOf(Engine.RequestCapacityExceeded)
      expect(error).toMatchObject({ chartName: door.name, capacity: 2 })
    }
    // The limit is the first tab's. The second one is still answered.
    expect(yield* second.snapshot(door.name, "three")).toMatchObject({ seq: 1 })
    yield* second.send(door.name, "three", Ring.make({})).pipe(Effect.forkChild)
    yield* Deferred.succeed(go, undefined)
    for (const fiber of held) expect(yield* Fiber.join(fiber)).toMatchObject({ outcome: "Handled" })
    // Its answers free its place.
    expect(yield* first.snapshot(door.name, "one")).toMatchObject({ seq: 2 })
  }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
)

it.live("a tab keeps open at most its share of streams, and can open another once one ends", () =>
  Effect.gen(function* () {
    const { tab } = yield* profile(() => Effect.succeed(3_600_000))
    const [first, second] = [yield* tab, yield* tab]
    yield* first.declare(door)
    yield* second.declare(door)
    yield* first.start(door.name, "one")
    const seen = yield* Deferred.make<void>()
    const open = yield* first.changes(door.name, "one").pipe(
      Stream.tap(() => Deferred.succeed(seen, undefined)),
      Stream.runDrain,
      Effect.forkChild,
    )
    yield* Deferred.await(seen)
    const refused = yield* Effect.flip(Stream.runHead(first.changes(door.name, "one")))
    expect(refused).toBeInstanceOf(Engine.RequestCapacityExceeded)
    expect(refused).toMatchObject({ chartName: door.name, instanceId: "one", capacity: 1 })
    expect(refused.message).toContain("open stream limit (1)")
    expect(yield* Stream.runHead(second.changes(door.name, "one"))).toMatchObject({ _tag: "Some" })
    yield* Fiber.interrupt(open)
    // The worker hears that the stream closed a moment later.
    const again = Stream.runHead(first.changes(door.name, "one")).pipe(
      Effect.retry({ while: (error) => error instanceof Engine.RequestCapacityExceeded, times: 50 }),
    )
    expect(yield* again).toMatchObject({ _tag: "Some" })
  }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
)

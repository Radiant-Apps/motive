import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { BrowserGeneration, IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

const Lock = Resource.make("Lock", { key: Schema.String, resource: Schema.String })
const Next = Schema.TaggedStruct("Next", {})
const Use = Activity.make("Use", {
  input: Schema.Struct({ slot: Lock.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
class Helper extends State.Atomic<Helper>()("Helper") {
  static rules = Rules.of<typeof Helper>()(this, ({ invoke, on }) => [
    invoke(Use, () => ({ slot: Lock.acquire("gpu") })),
    on(Use.Done),
    on(Use.Error),
  ])
}
const helper = Statechart.make(Helper)
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [First, Delegating, Idle])
  static rules = Rules.of<typeof Parent>()(this, ({ provide }) => [provide(Lock, { exclusive: true })])
}
class First extends State.Atomic<First>()("First") {
  static rules = Rules.of<typeof Parent>()(this, ({ on, invoke }) => [
    invoke(Use, () => ({ slot: Lock.acquire("gpu") })),
    on(Use.Done),
    on(Use.Error),
    on(Next, Delegating),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = Rules.of<typeof Parent>()(this, ({ on, spawn }) => [spawn(helper), on(Next, Idle)])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
const parent = Statechart.make(Parent, { accepts: [Next] })

it.live("a child whose parent leaves while it waits for a slot never starts its work", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const started = yield* Deferred.make<void>()
    const waiting = yield* Deferred.make<void>()
    const cleaned = yield* Deferred.make<void>()
    const resumed = yield* Deferred.make<void>()
    const log: string[] = []
    let holdStop = true
    let reads = 0
    // Hold the child's Stop back, and notice when its wait begins and ends.
    const paced: DatabaseService = {
      ...store,
      claimDuties: (grant, now, limit, include) =>
        store.claimDuties(
          grant,
          now,
          limit,
          (duty) => !(holdStop && duty.kind === "Stop") && (include?.(duty) ?? true),
        ),
      providerObligations: (provider) =>
        store.providerObligations(provider).pipe(
          Effect.tap((rows) => {
            if (!rows.some((row) => row.kind === "Release"))
              return reads > 1 ? Deferred.succeed(resumed, undefined) : Effect.void
            return ++reads === 2 ? Deferred.succeed(waiting, undefined) : Effect.void
          }),
        ),
    }
    const locks = Lock.toLayer(
      Lock.of({
        acquire: () => Effect.sync(() => (log.push("acquire"), "gpu")),
        release: () => Effect.void,
        releaseGrant: () => Deferred.await(cleaned),
      }),
    )
    const charts = Layer.merge(
      parent
        .toLayer({
          activities: { Use: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never) },
        })
        .pipe(Layer.provide(locks)),
      helper.toLayer({
        activities: {
          Use: () =>
            Effect.andThen(
              Effect.sync(() => log.push("child handler")),
              Effect.never,
            ),
        },
      }),
    )
    const worker = BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
      Layer.provide(Layer.succeed(IndexedDbStorageService, paced)),
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(parent.name, "p")
      yield* Deferred.await(started)
      yield* engine.send(parent.name, "p", Next.make({}))
      yield* Deferred.await(waiting)
      const [birth] = yield* births(store, { chartName: parent.name, instanceId: "p" })
      yield* engine.send(parent.name, "p", Next.make({}))
      expect((yield* store.ownership(birth!))?.open).toBe(false)
      log.push("parent left")
      yield* Deferred.succeed(cleaned, undefined)
      yield* Deferred.await(resumed)
      // Time enough for the child to go on, if it wrongly does.
      yield* Effect.sleep(100)
      holdStop = false
      yield* (yield* BrowserGeneration).nudgeDeadlines
      yield* store
        .head(birth!)
        .pipe(Effect.tap(Effect.sleep(5)), Effect.repeat({ until: (head) => head?.status === "cancelled" }))
      expect(log).toEqual(["acquire", "parent left"])
    }).pipe(Effect.timeout("6 seconds"), Effect.provide(worker, { local: true }))
  }).pipe(
    Effect.provide(
      IndexedDbStorage.layer({ database: "orphan-wait", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  ),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

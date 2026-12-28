import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schedule, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage, RecoveryReadiness } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const Ring = Schema.TaggedStruct("Ring", {})
const Rung = Schema.TaggedStruct("Rung", {})
const rules = Rules.of<typeof Door>()
class Door extends State.Atomic<Door>()("Door") {
  static rules = rules(this, ({ on }) => [on(Ring).emit(Rung)])
}
const door = Statechart.make(Door, { accepts: [Ring] })

it.live("work runs although the caller of awaitReady left just after claiming it", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const running = yield* Deferred.make<void>()
    const finish = yield* Deferred.make<void>()
    let rung = 0
    let holding = true
    let leave: (() => void) | undefined
    const paced: DatabaseService = {
      ...store,
      // Leave the work to the caller of awaitReady, who goes once it is claimed.
      claimDuties: (...args) =>
        holding && !leave
          ? Effect.succeed([])
          : Effect.tap(store.claimDuties(...args), (claimed) => {
              if (!claimed.length || !holding) return Effect.void
              holding = false
              leave?.()
              return Effect.yieldNow
            }),
    }
    const worker = BrowserStatechartEngine.layer(
      door.toLayer({
        emits: {
          Rung: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(running, undefined)
              yield* Deferred.await(finish)
              rung++
            }),
        },
      }),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { awaitReady } = yield* RecoveryReadiness
      yield* engine.start(door.name, "one")
      yield* engine.send(door.name, "one", Ring.make({}))
      yield* Effect.sleep("50 millis")
      const go = yield* Deferred.make<void>()
      const caller = yield* Effect.forkChild(Effect.andThen(Deferred.await(go), awaitReady))
      leave = () => caller.interruptUnsafe()
      yield* Deferred.succeed(go, undefined)
      // The caller is free at once and does not wait for the job.
      const left = yield* Fiber.await(caller).pipe(Effect.timeout("1 second"))
      expect(left._tag).toBe("Failure")
      yield* Deferred.await(running).pipe(Effect.timeout("1 second"))
      expect(rung).toBe(0)
      yield* Deferred.succeed(finish, undefined)
      expect(holding).toBe(false)
      yield* store
        .listDuties({ chartName: door.name, instanceId: "one" })
        .pipe(
          Effect.repeat({ until: (duties) => !duties.length, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("3 seconds"),
        )
      expect(rung).toBe(1)
    }).pipe(Effect.provide(worker, { local: true }), Effect.provideService(IndexedDbStorageService, paced))
  }).pipe(
    Effect.provide(
      IndexedDbStorage.layer({ database: "ready", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  ),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

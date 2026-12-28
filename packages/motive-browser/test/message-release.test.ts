import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Engine } from "@radiantops/motive/driver"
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
  version,
  warnings,
} from "../../motive/test/message-release.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

const storage = () =>
  IndexedDbStorage.layer({ database: "releases", namespace: "messages", indexedDB: new IDBFactory() })
const ready = { beforeReady: Effect.void }
const start = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(parent.name, order.instanceId)
  return engine
})
const locate = Effect.gen(function* () {
  const store = yield* IndexedDbStorageService
  const [birth] = yield* births(store, order)
  return { chartName: child.name, instanceId: birth!.instanceId }
})
const waiting = (target: { chartName: string; instanceId: string } = order, attempts = 0) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    return yield* store.listDuties(target).pipe(
      Effect.repeat({
        until: ([d]) => !d || (d.attempts > attempts && d.status === "pending" && d.nextDeliverAt !== null),
        times: 100,
      }),
    )
  })

it.effect("different builds deliver a readable birth, sends, subscribed event and outcome on day one", () =>
  Effect.gen(function* () {
    const engine = yield* start
    yield* engine.send(parent.name, order.instanceId, Submit.make({}))
    expect(yield* waiting()).toEqual([])
    expect(yield* engine.awaitTerminal(parent.name, order.instanceId)).toMatchObject({
      _tag: "Done",
      value: true,
    })
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(
        Layer.merge(
          child.toLayer({}, version({ release: "1", build: "review-v1" })),
          parent.toLayer(undefined, version({ release: "1", build: "order-v1" })),
        ),
        ready,
      ).pipe(Layer.provideMerge(storage())),
    ),
  ),
)

for (const unreadable of [false, true]) {
  it.effect(
    unreadable
      ? "after a parent migration a held Send cannot keep the child running past Stop"
      : "after a parent migration the old child receives a readable Send and stops",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        const store = yield* IndexedDbStorageService
        const original = BrowserStatechartEngine.layer(
          Layer.merge(
            before.toLayer({ activities: { Loop: () => Effect.never } }, version(one)),
            parent.toLayer(undefined, version(one)),
          ),
          ready,
        )
        const target = yield* Effect.gen(function* () {
          yield* start
          const target = yield* locate
          yield* store.head(target).pipe(Effect.repeat({ until: (h) => !!h?.seq, times: 100 }))
          return target
        }).pipe(Effect.provide(original, { local: true }))
        const started = yield* Deferred.make<void>()
        const stopped = yield* Deferred.make<void>()
        const next = BrowserStatechartEngine.layer(
          Layer.merge(
            before.toLayer(
              {
                activities: {
                  Loop: () =>
                    Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
                      Effect.ensuring(Deferred.succeed(stopped, undefined)),
                    ),
                },
              },
              version(one),
            ),
            parent.toLayer(undefined, version(two, one)),
          ),
          { ...ready, migrationSources: [yield* parent.registration(undefined, version(one))] },
        )
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* Deferred.await(started)
          yield* BrowserMigration.migrate({ declaration: upgrade, instanceId: order.instanceId })
          expect(yield* Deferred.isDone(stopped)).toBe(false)
          yield* engine.send(parent.name, order.instanceId, unreadable ? Submit.make({}) : Poke.make({}))
          const jobs = yield* waiting()
          expect((yield* engine.snapshot(target.chartName, target.instanceId)).states[0]).toMatchObject({
            pings: 1,
          })
          if (unreadable) {
            expect(jobs).toMatchObject([{ kind: "Send", status: "pending" }])
            const first = jobs[0]!
            expect(JSON.parse(first.payloadJson)).toMatchObject({ address: "Confirm", sender: two })
            yield* engine.send(parent.name, order.instanceId, Poke.make({}))
            yield* TestClock.adjust(201)
            const retried = yield* waiting(order, first.attempts)
            expect(retried[0]!.attempts).toBeGreaterThan(first.attempts)
            expect(retried).toMatchObject([
              { id: first.id, payloadJson: first.payloadJson },
              { kind: "Send", attempts: 0 },
            ])
            expect(yield* store.head(target)).toMatchObject({ status: "running", incidentId: null })
          } else expect(jobs).toEqual([])
          yield* engine.send(parent.name, order.instanceId, Stop.make({}))
          expect(
            yield* store
              .head(target)
              .pipe(Effect.repeat({ until: (h) => h?.status === "cancelled", times: 100 })),
          ).toMatchObject({ status: "cancelled" })
          yield* Deferred.await(stopped)
          yield* TestClock.adjust(1000)
          expect(
            yield* store
              .listDuties(order)
              .pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 })),
          ).toEqual([])
          expect(yield* store.head(order)).toMatchObject({ status: "done", incidentId: null })
        }).pipe(Effect.provide(next, { local: true }))
      }).pipe(Effect.provide(storage())),
  )
}

it.effect("an unreadable birth waits at its sender until a compatible child can start", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const source = parent.toLayer(undefined, version(one))
    const wrong = BrowserStatechartEngine.layer(
      Layer.merge(source, requiresInput.toLayer(undefined, version(two))),
      ready,
    )
    yield* Effect.gen(function* () {
      const engine = yield* start
      yield* engine.send(parent.name, order.instanceId, Submit.make({}))
      expect(yield* waiting()).toMatchObject([
        { kind: "Birth", status: "pending" },
        { attempts: 0 },
        { attempts: 0 },
      ])
      expect(yield* store.head(yield* locate)).toMatchObject({ seq: 0, incidentId: null })
      yield* engine.start(parent.name, "other")
      yield* engine.send(parent.name, "other", Stop.make({}))
      expect(yield* engine.awaitTerminal(parent.name, "other")).toMatchObject({ value: false })
    }).pipe(Effect.provide(wrong, { local: true }))
    yield* TestClock.adjust(1000)
    // Prior attempts on a different worker cannot suppress this worker's warning.
    const { messages, logger } = warnings(one.build)
    yield* Effect.gen(function* () {
      const [again] = yield* waiting(order, 1)
      yield* TestClock.adjust(1000)
      const [next] = yield* waiting(order, again!.attempts)
      expect(next!.attempts).toBeGreaterThan(again!.attempts)
      expect(messages).toHaveLength(1)
    }).pipe(Effect.provide(wrong, { local: true }), Effect.provide(logger))
    yield* TestClock.adjust(1000)
    const compatible = BrowserStatechartEngine.layer(
      Layer.merge(source, child.toLayer({}, version(two))),
      ready,
    )
    yield* Effect.gen(function* () {
      expect(yield* waiting()).toEqual([])
      expect(
        yield* (yield* Engine.StatechartEngine).awaitTerminal(parent.name, order.instanceId),
      ).toMatchObject({ value: true })
    }).pipe(Effect.provide(compatible, { local: true }))
  }).pipe(Effect.provide(storage())),
)

it.effect("an unreadable outcome stays with the child without parking the parent", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const engine = yield* start
    yield* engine.send(parent.name, order.instanceId, Submit.make({}))
    const target = yield* locate
    yield* store.head(target).pipe(Effect.repeat({ until: (h) => h?.status === "done", times: 100 }))
    expect(yield* waiting(target)).toMatchObject([{ kind: "ChildOutcome", status: "pending" }])
    expect(yield* store.head(order)).toMatchObject({ seq: 2, status: "running", incidentId: null })
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(
        Layer.merge(changed.toLayer(undefined, version(two)), parent.toLayer(undefined, version(one))),
        ready,
      ).pipe(Layer.provideMerge(storage())),
    ),
  ),
)

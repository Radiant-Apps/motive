// An upgrade stops an Activity, whose cleanup sends the machine one more event with `{ discard: true }`.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Logger, Option, Schedule, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
const Write = Activity.make("Write", { success: Schema.Never })
const notes = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const rules = Rules.of<typeof Diary>()
class Diary extends State.Compound<Diary>()("Diary", { notes }) {
  static states = States.make(() => [Open, Closed])
  static rules = rules(this, ({ on }) => [
    on(Note).update(Diary, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ invoke }) => [invoke(Write)])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const diary = Statechart.make(Diary, { accepts: [Note] })
const upgrade = Migration.make({
  from: diary,
  to: diary,
  migrationId: "close",
  rejection: Schema.Never,
  migrate: (source) =>
    diary.restore({
      _tag: "Running",
      configuration: [new Diary({ notes: (source.snapshot.states[0] as Diary).notes }), new Closed()],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Write)))],
    }),
})

it.live("an event that an upgrade overtakes is applied after it, and the log has no warning", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const logs: unknown[] = []
    const writes = yield* Deferred.make<void>()
    const upgraded = yield* Deferred.make<void>()
    const post = (n: number) =>
      Effect.flatMap(Engine.StatechartEngine, (engine) =>
        engine.send(diary.name, "one", { _tag: "Note", n }, { discard: true }),
      )
    const charts = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* diary.register({
        activities: {
          Write: () =>
            Effect.andThen(Deferred.succeed(writes, undefined), Effect.never).pipe(
              Effect.onInterrupt(() =>
                Effect.ignore(Effect.provideService(post(2), Engine.StatechartEngine, engine)),
              ),
            ),
        },
      })
    })
    const migration = store.migration!
    const host = BrowserStatechartEngine.layer(Layer.effectDiscard(charts), {
      beforeReady: Effect.void,
    }).pipe(
      Layer.provide(
        Layer.succeed(IndexedDbStorageService, {
          ...store,
          migration: {
            ...migration,
            commitMigration: (write) =>
              Effect.tap(migration.commitMigration(write), () => Deferred.succeed(upgraded, undefined)),
          },
          // The worker has begun to apply the event when the upgrade is saved.
          commitStep: (input) =>
            input.consumeEvent === undefined
              ? store.commitStep(input)
              : Effect.andThen(Deferred.await(upgraded), store.commitStep(input)),
        }),
      ),
      Layer.provideMerge(Logger.layer([Logger.make(({ message }) => void logs.push(message))])),
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(diary.name, "one")
      yield* Deferred.await(writes)
      yield* engine.send(diary.name, "one", { _tag: "Note", n: 1 })
      yield* BrowserMigration.migrate({ declaration: upgrade, instanceId: "one" })
      yield* post(3)
      const { states } = yield* engine.snapshot(diary.name, "one").pipe(
        Effect.repeat({
          until: (now) => (now.states[0] as Diary).notes.length === 3,
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeout("5 seconds"),
      )
      expect(states).toMatchObject([{ notes: [1, 2, 3] }, { _tag: "Closed" }])
      expect(logs).toEqual([])
    }).pipe(Effect.provide(host, { local: true }))
  }).pipe(
    Effect.provide(
      IndexedDbStorage.layer({ database: "upgrade", namespace: "events", indexedDB: new IDBFactory() }),
    ),
  ),
)

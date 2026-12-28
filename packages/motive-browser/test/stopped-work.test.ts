// Work that a machine stops leaves storage with it, and a child whose parent
// has left always ends.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Resource, Retry, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { BrowserGeneration, IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

const storage = () =>
  IndexedDbStorage.layer({ database: "stopped", namespace: "main", indexedDB: new IDBFactory() })
/** Let IndexedDB, the worker and the clock take turns until the answer arrives. */
function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    let value = yield* read
    for (let i = 0; i < 300 && !done(value); i++) {
      yield* TestClock.adjust(100)
      value = yield* read
    }
    return value
  })
}

const Touch = Schema.TaggedStruct("Touch", {})
const Leave = Schema.TaggedStruct("Leave", {})
const Told = Schema.TaggedStruct("Told", {})
const Idle = Timer.relative("Idle")
const Sync = Activity.make("Sync", { success: Schema.Never })
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Editing, Closed])
}
class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = deskRules(this, ({ arm, invoke, on }) => [
    arm(Idle),
    invoke(Sync),
    on(Touch, Editing).reenter(),
    on(Idle.Done, Closed),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const desk = Statechart.make(Desk, { accepts: [Touch, Leave] })
const target = { chartName: desk.name, instanceId: "desk" }

it.effect("a restarted timer and activity leave nothing saved behind", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const engine = yield* Engine.StatechartEngine
    const saved = Effect.map(store.listDuties(target), (rows) => rows.map((d) => d.kind).sort())
    yield* engine.start(target.chartName, target.instanceId)
    for (let i = 0; i < 20; i++) {
      yield* engine.send(target.chartName, target.instanceId, Touch.make({}))
      expect(yield* saved).toEqual(["Activity", "Timer"])
    }
    yield* engine.send(target.chartName, target.instanceId, Leave.make({}))
    expect(yield* saved).toEqual([])
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(
        desk.toLayer({ timers: { Idle: () => "15 minutes" }, activities: { Sync: () => Effect.never } }),
        { beforeReady: Effect.void },
      ).pipe(Layer.provideMerge(storage())),
    ),
  ),
)

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Backoff = Retry.make("Backoff")
const Work = Activity.make("Work", {
  success: Schema.Struct({ file: File.Output }),
  error: Schema.Literal("offline"),
})
const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Atomic<Kid>()("Kid") {
  static rules = kidRules(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Work).retry(Backoff),
    on(Work.Done),
    on(Work.Error),
  ])
}
const kid = Statechart.make(Kid)
const speakerRules = Rules.of<typeof Speaker>()
class Speaker extends State.Atomic<Speaker>()("Speaker") {
  static rules = speakerRules(this, ({ entry }) => [entry().emit(Told)])
}
const speaker = Statechart.make(Speaker)

/** A parent that owns one child until it is told to leave. */
function parentOf<C extends typeof kid | typeof speaker>(child: C) {
  const rules = Rules.of<typeof Home>()
  class Home extends State.Compound<Home>()("Home") {
    static states = States.make(() => [With, Without])
  }
  class With extends State.Atomic<With>()("With") {
    static rules = rules(this, ({ spawn, on }) => [spawn(child as typeof speaker), on(Leave, Without)])
  }
  class Without extends State.Atomic<Without>()("Without") {}
  return Statechart.make(Home, { accepts: [Leave] })
}
const parent = { chartName: "Home", instanceId: "home" }
const born = (store: DatabaseService) =>
  Effect.gen(function* () {
    const [birth] = yield* births(store, parent)
    return { chartName: birth!.chartName, instanceId: birth!.instanceId }
  })
const leave = Effect.flatMap(Engine.StatechartEngine, (engine) =>
  engine.send(parent.chartName, parent.instanceId, Leave.make({})),
)

for (const result of ["succeeds", "fails"])
  for (const retried of [false, true])
    it.effect(
      `a child ends when its ${retried ? "retried " : ""}activity ${result} just after its parent leaves`,
      () =>
        Effect.gen(function* () {
          const store = yield* IndexedDbStorageService
          const started = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          const finish = yield* Deferred.make<void>()
          const abandoned: string[] = []
          let runs = retried ? 0 : 1
          // Deliver the parent's Stop late, as a busy worker would.
          let hold = true
          const paced: DatabaseService = {
            ...store,
            claimDuties: (grant, now, limit, include) =>
              store.claimDuties(
                grant,
                now,
                limit,
                (d) => !(hold && d.kind === "Stop") && (include?.(d) ?? true),
              ),
          }
          const home = parentOf(kid)
          const worker = BrowserStatechartEngine.layer(
            Layer.merge(
              home.toLayer(),
              kid
                .toLayer({
                  retries: { Backoff: () => ({ times: 1 }) },
                  activities: {
                    Work: () =>
                      Effect.gen(function* () {
                        const run = runs++
                        yield* Deferred.succeed(started[run]!, undefined)
                        if (run === 0) return yield* Effect.fail("offline" as const)
                        yield* Deferred.await(finish)
                        return result === "succeeds" ? { file: "draft" } : yield* Effect.die("offline")
                      }),
                  },
                })
                .pipe(
                  Layer.provide(
                    File.toLayer(
                      File.of({
                        acquire: () => Effect.succeed("file"),
                        release: () => Effect.void,
                        releaseGrant: () => Effect.void,
                        prepare: () => Effect.succeed("draft"),
                        settle: () => Effect.void,
                        abandon: () =>
                          Effect.sync(() => {
                            abandoned.push("draft")
                          }),
                      }),
                    ),
                  ),
                ),
            ),
            { beforeReady: Effect.void },
          ).pipe(Layer.provide(Layer.succeed(IndexedDbStorageService, paced)))
          yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const ops = yield* Engine.StatechartOps
            yield* engine.start(parent.chartName, parent.instanceId)
            const child = yield* until(Effect.option(born(store)), (o) => o._tag === "Some").pipe(
              Effect.flatMap(Effect.fromOption),
            )
            const head = store.head(child)
            if (retried)
              yield* until(
                Effect.sync(() => runs),
                (n) => n === 2,
              )
            expect(yield* ops.listParked(kid.name)).toEqual([])
            yield* Deferred.await(started[1]!)
            yield* leave
            yield* Deferred.succeed(finish, undefined)
            for (let i = 0; i < 20; i++) {
              yield* TestClock.adjust(100)
              yield* head
            }
            expect(yield* head).toMatchObject({ incidentId: null })
            hold = false
            yield* (yield* BrowserGeneration).nudgeDeadlines
            expect(yield* until(head, (row) => row?.status === "cancelled")).toMatchObject({
              status: "cancelled",
              incidentId: null,
            })
            const owed = Effect.map(
              Effect.all([store.listDuties(parent), store.listDuties(child)]),
              (rows) => rows.flat().map((d) => d.kind),
            )
            expect(yield* until(owed, (rows) => !rows.length)).toEqual([])
            // A late result gives up any staged output exactly once.
            expect(abandoned).toEqual(["draft"])
          }).pipe(Effect.provide(worker, { local: true }))
        }).pipe(Effect.provide(storage())),
    )

it.effect("a child stopped after a restart gives up the output its first run had begun", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const staged = yield* Deferred.make<void>()
    const events: string[] = []
    let hold = true
    const paced: DatabaseService = {
      ...store,
      claimDuties: (grant, now, limit, include) =>
        store.claimDuties(grant, now, limit, (d) => !(hold && d.kind === "Stop") && (include?.(d) ?? true)),
    }
    const files = File.toLayer(
      File.of({
        acquire: () => Effect.succeed("file"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () =>
          Effect.gen(function* () {
            events.push("staged")
            yield* Deferred.succeed(staged, undefined)
            return yield* Effect.never
          }),
        settle: () => Effect.void,
        abandon: () => Effect.sync(() => void events.push("abandoned")),
      }),
    )
    const home = parentOf(kid)
    const worker = BrowserStatechartEngine.layer(
      Layer.merge(
        home.toLayer(),
        kid
          .toLayer({
            retries: {
              Backoff: () => {
                throw new Error("No policy")
              },
            },
            activities: { Work: () => Effect.succeed({ file: "draft" }) },
          })
          .pipe(Layer.provide(files)),
      ),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(Layer.succeed(IndexedDbStorageService, paced)))
    const child = yield* Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(parent.chartName, parent.instanceId)
      yield* Deferred.await(staged)
      yield* leave
      return yield* born(store)
    }).pipe(Effect.provide(worker, { local: true }))
    hold = false
    yield* Effect.gen(function* () {
      yield* until(store.head(child), (row) => row?.status === "cancelled")
      expect(yield* until(store.listDuties(child), (rows) => !rows.length)).toEqual([])
      expect(events).toEqual(["staged", "abandoned"])
    }).pipe(Effect.provide(worker, { local: true }))
  }).pipe(Effect.provide(storage())),
)

for (const left of [false, true])
  it.effect(
    `an operator redrives a child notification whose parent ${left ? "has left" : "still owns it"}`,
    () =>
      Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        let online = false
        const told: string[] = []
        const home = parentOf(speaker)
        const worker = BrowserStatechartEngine.layer(
          Layer.merge(
            home.toLayer(),
            speaker.toLayer(
              {
                emits: {
                  Told: () => (online ? Effect.sync(() => void told.push("told")) : Effect.die("offline")),
                },
              },
              { redelivery: { maxAttempts: 1 } },
            ),
          ),
          { beforeReady: Effect.void },
        )
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* engine.start(parent.chartName, parent.instanceId)
          const child = yield* until(Effect.option(born(store)), (o) => o._tag === "Some").pipe(
            Effect.flatMap(Effect.fromOption),
          )
          const [failed] = yield* until(store.listDuties(child), (rows) => rows[0]?.status === "exhausted")
          expect(yield* ops.listParked(speaker.name)).toEqual([])
          if (left) yield* leave
          online = true
          yield* ops.redriveOutbox(speaker.name, child.instanceId, [failed!.id])
          const status = left ? "cancelled" : "running"
          const after = yield* until(store.head(child), (row) => row?.status === status)
          expect(after).toMatchObject({ status, incidentId: null })
          // The message it already owed still goes out.
          const owed = Effect.map(Effect.all([store.listDuties(parent), store.listDuties(child)]), (rows) =>
            rows.flat().map((d) => d.kind),
          )
          expect(yield* until(owed, (rows) => !rows.length)).toEqual([])
          expect(told).toEqual(["told"])
          expect(yield* ops.listParked(speaker.name)).toEqual([])
        }).pipe(Effect.provide(worker, { local: true }))
      }).pipe(Effect.provide(storage())),
  )

const Tick = Schema.TaggedStruct("Tick", {})
const Watch = Activity.make("Watch", { success: Schema.Void, sends: [Tick] })
class Screen extends State.Atomic<Screen>()("Screen") {
  static rules = Rules.of<typeof Screen>()(this, ({ invoke, on }) => [
    invoke(Watch),
    on(Tick).when((): boolean => {
      throw new Error("Bad tick")
    }),
    on(Watch.Done),
  ])
}
const screen = Statechart.make(Screen)

for (const lost of [false, true])
  it.effect(
    `a redrive ends the handler whose discarded send parked its machine${lost ? ", if the store lost its answer" : ""}`,
    () =>
      Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        const who = { chartName: screen.name, instanceId: "one" }
        const log: string[] = []
        const worker = BrowserStatechartEngine.layer(
          screen.toLayer({
            activities: {
              Watch: Watch.of(({ send }) =>
                Effect.gen(function* () {
                  log.push("start")
                  if (log.length > 1) return
                  yield* send(Tick, {}, { discard: true })
                  return yield* Effect.never
                }).pipe(Effect.onInterrupt(() => Effect.sync(() => void log.push("stopped")))),
              ),
            },
          }),
          { beforeReady: Effect.void },
        ).pipe(
          Layer.provide(
            Layer.succeed(IndexedDbStorageService, {
              ...store,
              commitPark: (input) =>
                Effect.tap(store.commitPark(input), () =>
                  lost
                    ? new Engine.StorageError({
                        ...input.target,
                        operation: "commitPark",
                        phase: "AfterCommit",
                        evidence: [],
                      })
                    : Effect.void,
                ),
            }),
          ),
        )
        yield* Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          yield* (yield* Engine.StatechartEngine).start(who.chartName, who.instanceId)
          const parked = yield* until(store.head(who), (row) => !!row?.incidentId)
          const { requestId } = yield* ops.redriveParked({
            target: who,
            expectedIncidentId: parked!.incidentId!,
          })
          const answer = yield* until(ops.disposition(who, requestId), (now) => now?.outcome !== "Queued")
          expect(answer).toMatchObject({ outcome: "ReplayCommitted" })
          expect(log).toEqual(["start", "stopped", "start"])
        }).pipe(Effect.provide(worker, { local: true }))
      }).pipe(Effect.provide(storage())),
  )

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

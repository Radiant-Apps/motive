import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Layer, Logger, Option, Schema } from "effect"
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
import { IndexedDbStorageService } from "../src/internal.js"
import { makeLocks, makeSharedWorker } from "./sharedWorkers.js"

const Ring = Schema.TaggedStruct("Ring", {})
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

const ended = "A tab's request ended without an answer"
const logs: unknown[] = []
const loggers = {
  works: Logger.make(({ logLevel, message, cause }) => {
    if (logLevel === "Error") logs.push([message, cause.reasons])
  }),
  throws: Logger.make(({ logLevel }) => {
    if (logLevel === "Error") throw Error("the logger failed")
  }),
}
/** A tab, and a worker of its own whose log goes to `logs`. */
const tab = (
  ring: () => Effect.Effect<number>,
  logger: Logger.Logger<unknown, unknown> = loggers.works,
  change = (store: IndexedDbStorageService["Service"]) => store,
) =>
  Effect.gen(function* () {
    logs.length = 0
    const locks = makeLocks()
    const storage = Layer.effect(IndexedDbStorageService, Effect.map(IndexedDbStorageService, change)).pipe(
      Layer.provide(
        IndexedDbStorage.layer({ database: "door", namespace: "main", indexedDB: new IDBFactory() }),
      ),
    )
    const worker = yield* makeSharedWorker(locks, (host) =>
      BrowserStatechartEngine.runResident(
        BrowserStatechartEngine.layer(door.toLayer({ timers: { Bell: ring } }), {
          beforeReady: Effect.void,
        }).pipe(Layer.provide(storage)),
        { ...host, lockName: "app" },
      ).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger]))),
    )
    vi.stubGlobal("navigator", { locks: locks.owner().locks })
    return yield* Layer.build(
      BrowserStatechartClient.layerResident({
        workerUrl: "/worker.js",
        workerName: "app",
        workerFactory: worker.open,
      }),
    )
  })

const step = "a tab gets an answer when the step of its send interrupts itself"
for (const logger of ["works", "throws"] as const)
  it.live(step + " and its logger " + logger, () =>
    Effect.gen(function* () {
      let rings = 0
      const services = yield* tab(
        () => (rings++ ? Effect.succeed(3600000) : Effect.interrupt),
        loggers[logger],
      )
      const engine = Context.get(services, Engine.StatechartEngine)
      yield* engine.declare(door)
      yield* engine.start(door.name, "one")
      const ring = engine.send(door.name, "one", Ring.make({})).pipe(Effect.timeout("5 seconds"))
      expect(yield* Effect.flip(ring)).toMatchObject({
        _tag: "GenerationProtocolFailure",
        reason: "RequestStopped",
      })
      expect(yield* ring).toMatchObject({ outcome: "Handled" })
      expect(logs).toEqual(logger === "works" ? [[[ended], []]] : [])
    }),
  )

/** A worker whose store fails the first read of a checkpoint in this way. */
const failing = (cause: Cause.Cause<Engine.StorageError>) => {
  let first = true
  return Effect.map(
    tab(
      () => Effect.succeed(3600000),
      loggers.works,
      (store) => ({
        ...store,
        inspect: {
          ...store.inspect,
          headCheckpoint: () =>
            Effect.suspend(() => {
              if (!first) return Effect.succeedNone
              first = false
              return Effect.failCause(cause)
            }),
        },
      }),
    ),
    (services) =>
      Context.get(services, BrowserInspect)
        .headCheckpoint({ chartName: door.name, instanceId: "one" })
        .pipe(Effect.timeout("5 seconds")),
  )
}

class Note extends Context.Service<Note, string>()("test/Note") {}
const stops = {
  "an interruption": Cause.annotate(Cause.interrupt(), Context.make(Note, "private")),
  "an error of Motive's own": Cause.die(
    Object.assign(new Engine.GenerationProtocolFailure({ reason: "Diagnostic" }), { note: "private" }),
  ),
}
for (const [name, cause] of Object.entries(stops))
  it.live("the worker logs nothing private when a request ends with " + name, () =>
    Effect.gen(function* () {
      const read = yield* failing(cause)
      expect(yield* Effect.flip(read)).toMatchObject({ reason: "RequestStopped" })
      expect(logs).toEqual([[[ended], []]])
      expect(yield* read).toEqual(Option.none())
    }),
  )

const broken = new Engine.StorageError({
  chartName: door.name,
  instanceId: "one",
  operation: "below",
  phase: "Read",
  evidence: [],
})
const lost = [
  ["The caller got only another error of the same failure."],
  [expect.objectContaining({ _tag: "Die", defect: expect.objectContaining({ message: "clean up" }) })],
]

it.live("the worker logs an exception that came with the error for the tab", () =>
  Effect.gen(function* () {
    const failed = Cause.makeFailReason(broken)
    const thrown = Cause.makeDieReason(new Error("clean up"))
    const stopped = Cause.makeInterruptReason(1)
    for (const [cause, log] of [
      [Cause.fromReasons([failed, thrown, stopped]), [lost]],
      [Cause.fromReasons([thrown, failed]), [lost]],
      [Cause.fromReasons([failed, stopped]), []],
    ] as const) {
      const error = yield* Effect.flip(yield* failing(cause))
      expect(error).toMatchObject({ _tag: "StorageError", operation: "below" })
      expect(logs).toEqual(log)
    }
  }),
)

it.live("the worker logs once what a step threw beside the error for the tab", () =>
  Effect.gen(function* () {
    const ring = Effect.ensuring(Effect.die(broken), Effect.die(new Error("clean up")))
    const engine = Context.get(yield* tab(() => ring), Engine.StatechartEngine)
    yield* engine.declare(door)
    yield* engine.start(door.name, "one")
    const sent = engine.send(door.name, "one", Ring.make({})).pipe(Effect.timeout("5 seconds"))
    expect(yield* Effect.flip(sent)).toMatchObject({ _tag: "StorageError", operation: "below" })
    expect(logs).toEqual([lost])
  }),
)

it.live("the worker logs once what a rule threw, and the tab gets only evidence of it", () =>
  Effect.gen(function* () {
    const ring = () => Effect.die(new Error("private"))
    const engine = Context.get(yield* tab(ring), Engine.StatechartEngine)
    yield* engine.declare(door)
    yield* engine.start(door.name, "one")
    const sent = engine.send(door.name, "one", Ring.make({})).pipe(Effect.timeout("5 seconds"))
    const error = yield* Effect.flip(sent)
    expect(error).toMatchObject({ _tag: "StepDefect", evidence: [{ kind: "Die", index: 0 }] })
    expect(JSON.stringify(error)).not.toContain("private")
    expect(logs).toEqual([
      [
        ["The request failed and its event changed nothing."],
        [expect.objectContaining({ _tag: "Die", defect: expect.objectContaining({ message: "private" }) })],
      ],
    ])
  }),
)

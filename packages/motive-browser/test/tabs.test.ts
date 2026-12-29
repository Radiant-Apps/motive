// Tabs keep working when their worker crashes, retires or cannot start, and
// stop when its database is lost.
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, type Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, vi } from "vitest"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  BrowserStatechartClient,
  BrowserStatechartEngine,
  type LockManagerLike,
  type SharedWorkerLike,
} from "../src/index.js"
import { IndexedDbStorage } from "../src/internal.js"
import { record } from "../src/BrowserCodec.js"
import { makeLocks, makeSharedWorker } from "./sharedWorkers.js"

const Add = Schema.TaggedStruct("Add", {})
const rules = Rules.of<typeof Counter>()
class Counter extends State.Atomic<Counter>()("Counter", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Add).update(Counter, ({ state }) => ({ count: state.count + 1 })),
  ])
}
const counter = Statechart.make(Counter, { accepts: [Add] })
const id = "counter"
type Options = Partial<Parameters<typeof BrowserStatechartEngine.runResident>[1]>

/** One browser profile. Every worker and tab shares its locks and database. */
function makeProfile(namespace = "main") {
  const locks = makeLocks()
  const opened = new Set<IDBDatabase>()
  const indexedDB = new IDBFactory()
  const open = indexedDB.open.bind(indexedDB)
  indexedDB.open = (...args) => {
    const request = open(...args)
    request.addEventListener("success", () => opened.add(request.result))
    return request
  }
  const storage = { database: "tabs", namespace, indexedDB }
  const boot = (
    options: Options = {},
    before: (start: number) => Effect.Effect<void, Engine.GenerationProtocolFailure, Scope.Scope> = () =>
      Effect.void,
    derive = false,
  ) =>
    makeSharedWorker(locks, (host, start) => {
      // What the worker finds when it is given no locks.
      vi.stubGlobal("navigator", { locks: host.locks })
      return BrowserStatechartEngine.runResident(
        BrowserStatechartEngine.layer(counter.toLayer(), { beforeReady: before(start) }).pipe(
          Layer.provide(IndexedDbStorage.layer(storage)),
        ),
        { ...host, ...(!derive && { lockName: "app" }), ...options },
      )
    })
  /** Take every connection away and keep the data, as a browser can. */
  const closeDatabase = Effect.sync(() => {
    for (const db of opened) {
      db.close()
      db.onclose?.(new Event("close"))
    }
    opened.clear()
  })
  /** Open the database as the worker of another namespace does. */
  const openElsewhere = Effect.scoped(IndexedDbStorage.make({ ...storage, namespace: "other" }))
  const deleteDatabase = Effect.promise(
    () =>
      new Promise((resolve, reject) => {
        const request = storage.indexedDB.deleteDatabase(storage.database)
        request.onsuccess = resolve
        request.onerror = reject
      }),
  )
  const tab = (open: () => SharedWorkerLike, adapt = (locks: LockManagerLike) => locks) =>
    Effect.gen(function* () {
      const page = locks.owner()
      vi.stubGlobal("navigator", { locks: adapt(page.locks) })
      const services = yield* Layer.build(
        BrowserStatechartClient.layerResident({
          workerUrl: "/worker.js",
          workerName: "app",
          workerFactory: open,
        }),
      )
      const engine = Context.get(services, Engine.StatechartEngine)
      const ops = Context.get(services, Engine.StatechartOps)
      yield* engine.declare(counter)
      return {
        start: engine.start(counter.name, id),
        add: engine.send(counter.name, id, Add.make({})),
        addOnce: engine.send(counter.name, id, Add.make({}), { messageId: "once" }),
        interruptParkedOnce: ops.interruptParked({
          target: { chartName: counter.name, instanceId: id },
          expectedIncidentId: "incident",
          requestId: "once",
        }),
        read: Effect.map(engine.snapshot(counter.name, id), (s) => s.seq),
        watch: (seen: number[]) =>
          Effect.forkScoped(
            Stream.runForEach(engine.changes(counter.name, id), ({ cursor }) =>
              Effect.sync(() => {
                seen.push(cursor.seq)
              }),
            ),
          ),
        /** Close the page without running any of its code. */
        close: page.end,
      }
    })
  return { locks, boot, tab, deleteDatabase, closeDatabase, openElsewhere }
}
/** Pass a worker's messages to its tab through `gate`, which can hold them. */
function intercept(
  worker: SharedWorkerLike,
  gate: (message: Record<string, unknown>, pass: () => void) => void,
) {
  const { port } = worker
  type Listener = Parameters<typeof port.addEventListener>[1]
  const gates = new Map<Listener, Listener>()
  return {
    port: {
      ...port,
      addEventListener(type, listener) {
        const gated: Listener = (event) => {
          if (!record(event.data)) return
          gate(event.data, () => {
            if (gates.has(listener)) listener(event)
          })
        }
        gates.set(listener, gated)
        port.addEventListener(type, gated)
      },
      removeEventListener(type, listener) {
        port.removeEventListener(type, gates.get(listener) ?? listener)
        gates.delete(listener)
      },
    },
  } satisfies SharedWorkerLike
}
afterEach(() => {
  vi.unstubAllGlobals()
})

const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)))
/** Run one tab's call while IndexedDB, messages and the clock take turns. */
function settle<A, E>(call: Effect.Effect<A, E>, limit = 60_000) {
  return Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(call)
    let waited = 0
    while (true) {
      for (let i = 0; i < 40; i++) yield* turn
      const exit = fiber.pollUnsafe()
      if (exit) return { waited, exit }
      if (waited >= limit) {
        yield* Fiber.interrupt(fiber)
        return { waited, exit: "still waiting" as const }
      }
      yield* TestClock.adjust(50)
      waited += 50
    }
  })
}
const value = <A, E>(call: Effect.Effect<A, E>, limit?: number) =>
  Effect.map(settle(call, limit), ({ exit }) => {
    if (typeof exit === "string") throw new Error("Still waiting")
    if (Exit.isSuccess(exit)) return exit.value
    throw new Error(JSON.stringify(exit.cause))
  })
const reason = <A, E>(call: Effect.Effect<A, E>, limit?: number) =>
  Effect.map(settle(call, limit), ({ exit }) => {
    if (typeof exit === "string") return exit
    if (Exit.isSuccess(exit)) return "answered"
    const [failure] = exit.cause.reasons
    const error: unknown = failure && "error" in failure ? failure.error : failure
    if (error instanceof BrowserStatechartClient.WorkerStartFailed)
      return { reason: error.reason, detail: error.detail }
    if (error instanceof Engine.GenerationProtocolFailure) return error.reason
    return error instanceof Error ? error.name : String(error)
  })

it.effect("tabs find a new worker after theirs is killed, and miss no commit", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot()
    const a = yield* tab(worker.open)
    const b = yield* tab(worker.open)
    yield* value(a.start)
    const seen: number[] = []
    yield* a.watch(seen)
    yield* value(b.add)
    expect(yield* value(a.read)).toBe(2)
    worker.kill()
    expect(yield* value(b.add)).toMatchObject({ outcome: "Handled" })
    expect(yield* value(a.read)).toBe(3)
    expect(seen).toEqual([1, 2, 3])
    expect(worker.starts()).toBe(2)
  }),
)

it.effect("an unkeyed command reports an unknown outcome when its worker is killed", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot()
    const page = yield* tab(worker.open)
    yield* value(page.start)
    const command = yield* Effect.forkChild(Effect.flip(page.add))
    // One turn posts the message. A commit takes several.
    yield* turn
    worker.kill()
    const failure = yield* value(Fiber.join(command))
    expect(failure).toMatchObject({ _tag: "GenerationOutcomeUnknown", operation: "Send" })
  }),
)

it.effect("a worker that ends by choice closes, and its tabs find the next one", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot({ onRetire: Effect.sleep("10 seconds") })
    const page = yield* tab(worker.open)
    yield* value(page.start)
    const seen: number[] = []
    yield* page.watch(seen)
    yield* value(page.read)
    yield* TestClock.adjust("10 seconds")
    expect(yield* value(page.add)).toMatchObject({ outcome: "Handled" })
    expect(worker.starts()).toBe(2)
    yield* value(page.read)
    expect(seen).toEqual([1, 2])
  }),
)

for (const [name, value] of [
  ["maximumRequestsPerTab", 0],
  ["maximumStreamsPerTab", 1.5],
  ["inboxCapacity", Number.MAX_SAFE_INTEGER + 1],
] as const)
  it.effect(`an invalid ${name} reaches the tab before the worker closes`, () =>
    Effect.gen(function* () {
      const { boot, tab } = makeProfile()
      const worker = yield* boot({ [name]: value })
      const page = yield* tab(worker.open)
      expect(yield* reason(page.start)).toMatchObject({
        reason: "WorkerStartFailed",
        detail: expect.stringContaining(name),
      })
      expect(worker.starts()).toBe(1)
      expect(worker.running()).toBe(false)
    }),
  )

// An app's own error can have the name of an instruction to the tab.
for (const name of ["NoVault", "ReloadRequired", "StoreLost"])
  it.effect(
    `a worker that cannot start because of ${name} says so, and the next call starts it again`,
    () =>
      Effect.gen(function* () {
        const { boot, tab } = makeProfile()
        const failure = new Engine.GenerationProtocolFailure({ reason: name })
        const worker = yield* boot({}, (start) => (start === 1 ? Effect.fail(failure) : Effect.void))
        const page = yield* tab(worker.open)
        expect(yield* reason(page.start)).toEqual({ reason: "WorkerStartFailed", detail: name })
        expect(yield* value(page.start)).toMatchObject({ outcome: "Started" })
      }),
  )

it.effect("a worker that is given no locks uses the browser's", () =>
  Effect.gen(function* () {
    const { locks, boot, tab } = makeProfile()
    const worker = yield* boot({ locks: undefined })
    const page = yield* tab(worker.open)
    yield* value(page.start)
    expect(locks.held("app")).toBe(true)
    worker.kill()
    expect(yield* value(page.read)).toBe(1)
  }),
)

it.effect("the default lock follows the database and namespace across worker succession", () =>
  Effect.gen(function* () {
    const { locks, boot, tab } = makeProfile()
    const worker = yield* boot({}, undefined, true)
    const page = yield* tab(worker.open)
    yield* value(page.start)
    const name = 'motive-browser/resident/["tabs","main"]'
    expect(locks.held(name)).toBe(true)
    worker.kill()
    expect(yield* value(page.read)).toBe(1)
    expect(locks.held(name)).toBe(true)
  }),
)

it.effect("a tab sees the IndexedDB startup failure in the error message and detail", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile("")
    const page = yield* tab((yield* boot()).open)
    const error = yield* value(Effect.flip(page.start))
    expect(error).toBeInstanceOf(BrowserStatechartClient.WorkerStartFailed)
    expect(error).toMatchObject({
      _tag: "GenerationProtocolFailure",
      reason: "WorkerStartFailed",
      detail: "InvalidNamespace",
      message: "The worker could not start (InvalidNamespace).",
    })
  }),
)

it.effect("a worker with an explicitly blank lock name does not start", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const page = yield* tab((yield* boot({ lockName: " " })).open)
    expect(yield* reason(page.start)).toEqual({
      reason: "WorkerStartFailed",
      detail: "A lock name is required",
    })
  }),
)

it.effect("a page that goes for good stops waiting for its worker's lock", () =>
  Effect.gen(function* () {
    const window = new EventTarget()
    vi.stubGlobal("window", window)
    const { boot, tab } = makeProfile()
    const worker = yield* boot()
    const waits: (AbortSignal | undefined)[] = []
    const page = yield* tab(worker.open, (locks) => ({
      request(name, options, callback) {
        if (options.mode === "shared") waits.push(options.signal)
        return locks.request(name, options, callback)
      },
    }))
    const hide = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted }))
    yield* value(page.start)
    // The browser can show a page that it keeps again, so that one goes on waiting.
    hide(true)
    worker.kill()
    expect(yield* value(page.add)).toMatchObject({ outcome: "Handled" })
    expect(waits.map((signal) => signal?.aborted)).toEqual([false, false])
    hide(false)
    expect(waits.at(-1)?.aborted).toBe(true)
  }),
)

it.effect("a tab that cannot watch its worker's lock fails instead of waiting for ever", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot()
    const page = yield* tab(worker.open, (locks) => ({
      request: (name, options, callback) =>
        options.mode === "shared"
          ? Promise.reject(new Error("Refused"))
          : locks.request(name, options, callback),
    }))
    expect(yield* reason(page.start)).toBe("ResidentLockUnavailable")
    page.close()
  }),
)

it.effect("a late hello from a connection the tab gave up on leaves the tab working", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot()
    const other = yield* tab(worker.open)
    yield* value(other.start)
    let hello: (() => void) | undefined
    let opened = 0
    const page = yield* tab(() => {
      const connection = worker.open()
      if (++opened > 1) return connection
      const { port } = intercept(connection, () => {})
      const late = {
        ...port,
        close() {},
        postMessage: (m: unknown) => void (hello = () => port.postMessage(m)),
      }
      return { port: late }
    })
    expect(yield* value(page.read)).toBe(1)
    expect(opened).toBe(2)
    const seen: number[] = []
    yield* page.watch(seen)
    yield* value(page.read)
    hello!()
    yield* value(other.add)
    expect(yield* value(page.read)).toBe(2)
    expect(seen).toEqual([1, 2])
  }),
)

// Firefox reports a missing script on every other attempt.
for (const reports of ["no", "some", "all"])
  it.effect(`a worker that never answers fails the call in thirty seconds, with ${reports} errors`, () =>
    Effect.gen(function* () {
      const { locks, boot, tab } = makeProfile()
      const mute = yield* makeSharedWorker(locks, () => Effect.never)
      const worker = yield* boot()
      let attempts = 0
      const broken = (): SharedWorkerLike => {
        const fails = reports === "all" || (reports === "some" && attempts % 2 === 0)
        attempts++
        return {
          ...mute.open(),
          addEventListener: (_, failed) => {
            if (fails) queueMicrotask(() => failed({}))
          },
        }
      }
      let open = broken
      const page = yield* tab(() => open())
      const { exit, waited } = yield* settle(page.start)
      expect(exit).toMatchObject({ cause: { reasons: [{ error: { reason: "WorkerNotResponding" } }] } })
      expect(waited).toBeGreaterThan(25_000)
      expect(waited).toBeLessThan(36_000)
      expect(attempts).toBeLessThan(35)
      open = worker.open
      expect(yield* value(page.start)).toMatchObject({ outcome: "Started" })
    }),
  )

it.effect("a slow start is not mistaken for a dead worker", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const worker = yield* boot({}, () => Effect.sleep("2 minutes"))
    const page = yield* tab(worker.open)
    const { exit, waited } = yield* settle(page.start, 180_000)
    expect(exit).toMatchObject({ value: { outcome: "Started" } })
    expect(waited).toBeGreaterThanOrEqual(120_000)
    expect(worker.starts()).toBe(1)
  }),
)

it.effect("a newer worker says it is waiting until the older one's tabs close", () =>
  Effect.gen(function* () {
    const { boot, tab } = makeProfile()
    const older = yield* boot()
    const newer = yield* boot()
    const before = yield* tab(older.open)
    yield* value(before.start)
    const after = yield* tab(newer.open)
    expect(yield* reason(after.read)).toBe("AnotherWorkerActive")
    expect(yield* value(before.add)).toMatchObject({ outcome: "Handled" })
    // The browser ends a worker when its last tab closes.
    before.close()
    older.kill()
    expect(yield* value(after.read)).toBe(2)
  }),
)

it.effect(
  "a waiting worker asks about the locks, so the browser lets go of a page that the user left",
  () =>
    Effect.gen(function* () {
      const { locks, boot, tab } = makeProfile()
      const older = yield* boot()
      const newer = yield* boot()
      const before = yield* tab(older.open)
      yield* value(before.start)
      const after = yield* tab(newer.open)
      expect(yield* reason(after.read)).toBe("AnotherWorkerActive")
      // Chromium kept the page and its worker, and drops both when somebody asks.
      locks.keep(() => {
        before.close()
        older.kill()
      })
      expect(yield* value(after.read)).toBe(1)
      const { asked } = locks
      yield* TestClock.adjust("1 minute")
      expect(locks.asked).toBe(asked)
    }),
)

// Each command reached the worker, and its reply did not come back.
for (const [name, expected] of [
  ["start", "StoreLost"],
  ["addOnce", "StoreLost"],
  ["interruptParkedOnce", "StoreLost"],
  ["add", "GenerationOutcomeUnknown"],
] as const)
  it.effect(`no tab repeats ${name} or resumes once the database is deleted`, () =>
    Effect.gen(function* () {
      const { boot, tab, deleteDatabase } = makeProfile()
      const worker = yield* boot()
      let answered = 0
      let holding = false
      const page = yield* tab(() =>
        intercept(worker.open(), (message, pass) => {
          if (holding && message.kind === "Response") answered++
          else pass()
        }),
      )
      const other = yield* tab(worker.open)
      yield* value(page.start)
      const seen: number[] = []
      const watching = yield* other.watch(seen)
      yield* value(other.add)
      holding = true
      const call: Effect.Effect<unknown, Engine.Fault> = page[name]
      const command = yield* Effect.forkChild(call)
      for (let i = 0; i < 200 && !answered; i++) yield* turn
      expect(answered).toBe(1)
      yield* deleteDatabase
      expect(yield* reason(Fiber.join(command))).toBe(expected)
      expect(yield* reason(Fiber.join(watching))).toBe("StoreLost")
      expect(yield* reason(page.start)).toBe("StoreLost")
      expect(yield* reason(page.addOnce)).toBe("StoreLost")
      expect(yield* reason(other.read)).toBe("StoreLost")
      expect(answered).toBe(1)
      expect(seen).toEqual([1, 2])
      // The app opens it again by building the client again.
      const again = yield* tab(worker.open)
      expect(yield* value(again.start)).toMatchObject({ outcome: "Started" })
      expect(yield* value(again.addOnce)).toMatchObject({ outcome: "Handled" })
      // The stopped tabs do not answer, so let the worker give up on them.
      worker.kill()
      yield* TestClock.adjust(250)
    }),
  )

// The worker that serves the tab next did not make the new database itself.
for (const maker of ["a worker that then fails to start", "the worker of another namespace"])
  it.effect(`a tab stops when its database was deleted and ${maker} made the new one`, () =>
    Effect.gen(function* () {
      const { boot, tab, deleteDatabase, openElsewhere } = makeProfile()
      const failure = new Engine.GenerationProtocolFailure({ reason: "NoVault" })
      const fails = maker !== "the worker of another namespace"
      const worker = yield* boot({}, (start) => (fails && start === 2 ? Effect.fail(failure) : Effect.void))
      let answered = 0
      const page = yield* tab(() =>
        intercept(worker.open(), (message, pass) => {
          if (message.kind === "Response" && answered++) return
          pass()
        }),
      )
      const other = yield* tab(worker.open)
      yield* value(page.start)
      const seen: number[] = []
      const watching = yield* other.watch(seen)
      yield* value(other.add)
      const command = yield* Effect.forkChild(page.addOnce)
      for (let i = 0; i < 200 && (answered < 2 || seen.length < 3); i++) yield* turn
      expect(answered).toBe(2)
      worker.kill()
      yield* deleteDatabase
      if (!fails) yield* openElsewhere
      const stopped = fails ? { reason: "WorkerStartFailed", detail: "NoVault" } : "StoreLost"
      expect(yield* reason(Fiber.join(command))).toEqual(stopped)
      expect(yield* reason(Fiber.join(watching))).toEqual(stopped)
      expect(yield* reason(page.addOnce)).toBe("StoreLost")
      const resumed = yield* other.watch(seen)
      expect(yield* reason(Fiber.join(resumed))).toBe("StoreLost")
      expect(answered).toBe(2)
      expect(seen).toEqual([1, 2, 3])
      // The stopped tabs do not answer, so let the worker give up on them.
      worker.kill()
      yield* TestClock.adjust(250)
    }),
  )

it.effect("tabs go on when the browser closes the database and keeps the data", () =>
  Effect.gen(function* () {
    const { boot, tab, closeDatabase } = makeProfile()
    const worker = yield* boot()
    const page = yield* tab(worker.open)
    const other = yield* tab(worker.open)
    yield* value(page.start)
    const seen: number[] = []
    yield* other.watch(seen)
    yield* value(other.read)
    expect(yield* value(page.addOnce)).toMatchObject({ position: { seq: 2 } })
    yield* closeDatabase
    expect(yield* value(page.addOnce)).toMatchObject({ position: { seq: 2 } })
    expect(yield* value(other.add)).toMatchObject({ outcome: "Handled" })
    yield* value(other.read)
    expect(seen).toEqual([1, 2, 3])
    expect(worker.starts()).toBe(2)
  }),
)

// An app that signs out can end its worker first. The database can then go while
// the worker is still ending, or when no worker is left to report it.
for (const when of ["a tab is slow to answer", "an app service shuts down", "no worker runs"])
  it.effect(`no tab repeats a command when its worker retires and the database goes while ${when}`, () =>
    Effect.gen(function* () {
      const { boot, tab, deleteDatabase } = makeProfile()
      const retire = yield* Deferred.make<void>()
      let retiring = false
      const worker = yield* boot(
        { onRetire: Effect.suspend(() => (retiring ? Effect.never : Deferred.await(retire))) },
        (start) =>
          when === "an app service shuts down" && start === 1
            ? Effect.addFinalizer(() => Effect.sleep("1 second"))
            : Effect.void,
      )
      const other = yield* tab(() =>
        intercept(worker.open(), (message, pass) => {
          if (when !== "a tab is slow to answer" || message.kind !== "Retiring") pass()
        }),
      )
      yield* value(other.start)
      let answered = 0
      const page = yield* tab(() =>
        intercept(worker.open(), (message, pass) => {
          if (message.kind === "Retiring") retiring = true
          if (message.kind === "Response") answered++
          else pass()
        }),
      )
      const command = yield* Effect.forkChild(page.addOnce)
      for (let i = 0; i < 200 && !answered; i++) yield* turn
      expect(answered).toBe(1)
      yield* Deferred.succeed(retire, undefined)
      for (let i = 0; i < 40; i++) yield* turn
      expect(retiring).toBe(true)
      expect(worker.running()).toBe(when !== "no worker runs")
      yield* deleteDatabase
      expect(yield* reason(Fiber.join(command), 5000)).toBe("StoreLost")
      expect(yield* reason(page.start)).toBe("StoreLost")
      expect(answered).toBe(1)
      worker.kill()
      yield* TestClock.adjust(250)
    }),
  )

it.effect("a tab stops when the database went while another build's worker had it open", () =>
  Effect.gen(function* () {
    const { boot, tab, deleteDatabase } = makeProfile()
    const older = yield* boot()
    const newer = yield* boot()
    const page = yield* tab(newer.open)
    yield* value(page.start)
    const old = yield* tab(older.open)
    const reading = yield* Effect.forkChild(old.read)
    for (let i = 0; i < 40; i++) yield* turn
    newer.kill()
    expect(yield* value(Fiber.join(reading))).toBe(1)
    expect(yield* reason(page.addOnce)).toBe("AnotherWorkerActive")
    yield* deleteDatabase
    // The newer worker was next in line for the store.
    expect(yield* reason(old.read)).toBe("AnotherWorkerActive")
    expect(yield* reason(page.addOnce)).toBe("StoreLost")
    page.close()
    newer.kill()
    expect(yield* reason(old.read)).toBe("StoreLost")
    older.kill()
    yield* TestClock.adjust(250)
  }),
)

it.effect("a page opened just after the database is deleted starts on the new one", () =>
  Effect.gen(function* () {
    const { boot, tab, deleteDatabase } = makeProfile()
    const worker = yield* boot()
    // This tab does not answer, so the worker waits for it before it ends.
    const busy = yield* tab(() =>
      intercept(worker.open(), (message, pass) => {
        if (message.kind !== "Retiring") pass()
      }),
    )
    yield* value(busy.start)
    const page = yield* tab(worker.open)
    yield* deleteDatabase
    for (let i = 0; i < 40; i++) yield* turn
    expect(worker.running()).toBe(true)
    expect(yield* value(page.start)).toMatchObject({ outcome: "Started" })
    expect(worker.starts()).toBe(2)
  }),
)

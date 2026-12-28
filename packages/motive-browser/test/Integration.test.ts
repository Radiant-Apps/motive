import { expect, it } from "@effect/vitest"
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  PrimaryKey,
  Queue,
  Schema,
  Scope,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, vi } from "vitest"
import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
  View,
} from "@radiantops/motive"
import { compile, Engine, Identity, ruleDigest } from "@radiantops/motive/driver"
import { one, two, version } from "../../motive/test/message-release.js"
import { engineContractSuite } from "../../motive/test/EngineContract.js"
import { TimerDelivery } from "../../motive/test/contract.js"
import { fairShare } from "../../motive/test/fair-share.js"
import { branchWitness, LoanChart } from "../../motive/fixtures/Branches.js"
import { winnersOf } from "../../motive/test/contract-branches.js"
import { DecodeRevision, EncodeRevision, Revision } from "../../motive/fixtures/Send.js"
import { Assigned, TicketChart } from "../../motive/fixtures/Ticket.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import {
  BrowserInspect,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  type PortLike,
  type PortMessageEvent,
  type SharedWorkerConnectEvent,
  type SharedWorkerHostLike,
  type SharedWorkerLike,
} from "../src/index.js"
import { IndexedDbStorage, IndexedDbStorageService } from "../src/internal.js"
import { makeLocks } from "./sharedWorkers.js"

// These pages have no Web Locks, so they connect again without a pause that the
// test clock would have to pass.
beforeEach(() => {
  vi.stubGlobal("navigator", undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

let suiteDb = 0

function makeIndexedDbConformanceLayer(retention?: number) {
  const idb = new IDBFactory()
  const database = `motive-browser-contract-${++suiteDb}`
  const storage = IndexedDbStorage.layer({
    database,
    namespace: "contract",
    durability: "strict",
    indexedDB: idb,
  })
  return Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      const runtime = yield* makeBrowserRuntime(store, {
        generationId: `gen-${suiteDb}`,
        ...(retention !== undefined && { retention }),
      })
      return Context.make(Engine.StatechartEngine, runtime.driver).pipe(
        Context.add(Engine.StatechartOps, runtime.ops),
        Context.add(TimerDelivery, (target, firing) => runtime.deliverTimer(target, firing)),
      )
    }),
  ).pipe(Layer.provide(storage))
}

engineContractSuite("indexeddb-browser-resident", (_, retention) =>
  makeIndexedDbConformanceLayer(retention),
)
fairShare(() => makeIndexedDbConformanceLayer())

function makePortPair() {
  type Listener = (event: PortMessageEvent) => void
  interface Side {
    readonly port: PortLike
    readonly deliver: (data: unknown) => void
    readonly bind: (other: Side) => void
  }
  const createSide = (): Side => {
    const listeners = { message: new Set<Listener>(), messageerror: new Set<Listener>() }
    let closed = false
    let peer: Side | undefined
    const queue: unknown[] = []
    let started = false
    const deliver = (data: unknown) => {
      if (closed) return
      if (!started) {
        queue.push(data)
        return
      }
      for (const fn of Array.from(listeners.message)) fn({ data })
    }
    const port: PortLike = {
      postMessage(data) {
        if (closed || !peer) return
        const clone = structuredClone(data)
        queueMicrotask(() => peer?.deliver(clone))
      },
      start() {
        started = true
        while (queue.length > 0 && !closed) {
          const item = queue.shift()
          for (const fn of Array.from(listeners.message)) fn({ data: item })
        }
      },
      close() {
        closed = true
        queue.length = 0
        listeners.message.clear()
        listeners.messageerror.clear()
      },
      addEventListener(type, listener) {
        listeners[type].add(listener)
      },
      removeEventListener(type, listener) {
        listeners[type].delete(listener)
      },
    }
    return {
      port,
      deliver,
      bind(other: Side) {
        peer = other
      },
    }
  }
  const a = createSide()
  const b = createSide()
  a.bind(b)
  b.bind(a)
  return [a.port, b.port] as const
}

function makeWorkerCluster() {
  const connectListeners = new Set<(event: SharedWorkerConnectEvent) => void>()
  const pendingPorts: PortLike[] = []
  const host: SharedWorkerHostLike = {
    addEventListener(_type, listener) {
      connectListeners.add(listener)
      while (pendingPorts.length > 0) {
        const port = pendingPorts.shift()!
        queueMicrotask(() => listener({ ports: [port] }))
      }
    },
    removeEventListener(_type, listener) {
      connectListeners.delete(listener)
    },
  }
  const factory = (): SharedWorkerLike => {
    const [clientPort, workerPort] = makePortPair()
    queueMicrotask(() => {
      if (connectListeners.size === 0) pendingPorts.push(workerPort)
      else for (const listener of Array.from(connectListeners)) listener({ ports: [workerPort] })
    })
    return { port: clientPort }
  }
  return { host, factory }
}

/** Keep one page connected while each worker builds a fresh engine, bindings
 * and IndexedDB connection. The second store only inspects persisted rows. */
function resident<Out, E>(registrations: Layer.Layer<Out, E, Engine.StatechartEngine>) {
  return Effect.gen(function* () {
    const { host, factory } = makeWorkerCluster()
    const { locks } = makeLocks().owner()
    const storage = { database: "resident", namespace: "main", indexedDB: new IDBFactory() }
    const store = yield* IndexedDbStorage.make(storage)
    const tab = yield* Layer.build(
      BrowserStatechartClient.layerResident({
        workerUrl: "https://motive.local/worker.js",
        workerName: "resident",
        workerFactory: factory,
      }),
    )
    const launch = Effect.gen(function* () {
      const retire = yield* Deferred.make<void>()
      const generation = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
        Layer.provide(IndexedDbStorage.layer(storage)),
      )
      const fiber = yield* Effect.forkScoped(
        BrowserStatechartEngine.runResident(generation, {
          worker: host,
          locks,
          onRetire: Deferred.await(retire),
          retireTimeoutMs: 0,
        }),
      )
      return { stop: Effect.andThen(Deferred.succeed(retire, undefined), Fiber.join(fiber)) }
    })
    let worker = yield* launch
    return {
      engine: Context.get(tab, Engine.StatechartEngine),
      ops: Context.get(tab, Engine.StatechartOps),
      inspect: Context.get(tab, BrowserInspect),
      store,
      restart: Effect.gen(function* () {
        yield* worker.stop
        worker = yield* launch
      }),
    }
  })
}

it.effect("a declared Void input requires an explicit birth and survives worker replacement", () =>
  Effect.gen(function* () {
    const Tick = Schema.TaggedStruct("Tick", {})
    const rules = Rules.of<typeof Clock>()
    class Clock extends State.Atomic<Clock>()("Clock", { ticks: Schema.Int }) {
      static rules = rules(this, ({ on }) => [
        on(Tick).update(Clock, ({ state }) => ({ ticks: state.ticks + 1 })),
      ])
    }
    const chart = Statechart.make(Clock, {
      input: Schema.Void,
      init: () => [new Clock({ ticks: 0 })],
      accepts: [Tick],
    })
    const { engine, inspect, restart } = yield* resident(chart.toLayer())
    const target = { chartName: chart.name, instanceId: Statechart.id("clock") }
    const open = yield* chart.client.pipe(Effect.provideService(Engine.StatechartEngine, engine))
    const clock = open(target.instanceId)
    expect((yield* clock.send.Tick()).outcome).toBe("NotStarted")
    expect((yield* Effect.flip(engine.start(chart.name, clock.id)))._tag).toBe("MalformedInput")
    const malformed = Engine.StartInput.make({ input: { nested: undefined } })
    expect((yield* Effect.flip(engine.start(chart.name, clock.id, malformed)))._tag).toBe("MalformedInput")
    expect((yield* clock.start(undefined)).outcome).toBe("Started")
    expect((yield* clock.start(undefined)).outcome).toBe("AlreadyStarted")
    expect(Option.getOrThrow(yield* inspect.headCheckpoint(target)).birthDigest).toBe(
      Identity.digest("undefined"),
    )
    yield* clock.send.Tick()
    yield* restart
    expect((yield* clock.start(undefined)).outcome).toBe("AlreadyStarted")
    expect(Option.getOrThrow(yield* clock.read(chart.select())).ticks).toBe(1)
    const other = Engine.StartInput.make({ input: null })
    expect((yield* Effect.flip(engine.start(chart.name, clock.id, other)))._tag).toBe("InputMismatch")
  }),
)

it.effect("the resident driver returns the same timer and emission plan as memory", () =>
  Effect.gen(function* () {
    const Switch = Schema.TaggedStruct("Switch", {})
    class Notice extends Schema.TaggedClass<Notice, { readonly brand: unique symbol }>()("Notice", {
      n: Schema.FiniteFromString,
    }) {}
    const Alarm = Timer.relative("Alarm", { input: Schema.FiniteFromString })
    const rules = Rules.of<typeof Bell>()
    class Bell extends State.Compound<Bell>()("Bell") {
      static states = States.make(() => [Silent, Armed])
    }
    class Silent extends State.Atomic<Silent>()("Silent") {
      static rules = rules(this, ({ on }) => [on(Switch, Armed).emit(Notice, () => ({ n: 7 }))])
    }
    class Armed extends State.Atomic<Armed>()("Armed") {
      static rules = rules(this, ({ arm, on }) => [arm(Alarm, () => 7), on(Alarm.Done), on(Switch, Silent)])
    }
    const chart = Statechart.make(Bell, { accepts: [Switch] })
    const live = chart.toLayer({ timers: { Alarm: ({ input }) => input * 1000 } })
    const { engine } = yield* resident(live)
    yield* engine.declare(chart)
    const run = Effect.gen(function* () {
      const driver = yield* Engine.StatechartEngine
      yield* driver.start(chart.name, "bell")
      const start = yield* driver.send(chart.name, "bell", Switch.make({}))
      const stop = yield* driver.send(chart.name, "bell", Switch.make({}))
      if (!("result" in start && "result" in stop)) throw new Error("Expected two committed decisions")
      const [emit, arm] = start.result.plan
      expect(emit?._tag === "Emit" && emit.event).toBeInstanceOf(Notice)
      expect(arm?._tag === "Start" && arm.member).toEqual(start.result.snapshot.timers[0])
      expect(stop.result.plan).toEqual([{ _tag: "Stop", member: start.result.snapshot.timers[0] }])
      return start.result.plan.map((item) => {
        if (item._tag !== "Start") return item
        // Durable references also include a random birth id.
        const { ref: _ref, ...member } = item.member
        return { _tag: item._tag, member }
      })
    })
    const memory = yield* run.pipe(
      Effect.provide(live.pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
    )
    const browser = yield* run.pipe(Effect.provideService(Engine.StatechartEngine, engine))
    expect(browser).toEqual(memory)
    expect(browser).toMatchObject([
      { _tag: "Emit", event: { n: 7 } },
      { _tag: "Start", member: { input: 7, deadline: 7000 } },
    ])
  }),
)

it.effect("a resident release resolves the delegated provider and decodes its key", () =>
  Effect.gen(function* () {
    const Seat = Resource.make("Seat", { key: Schema.FiniteFromString, resource: Schema.String })
    const Desk = Seat.slot("Desk")
    const Reserve = Activity.make("Reserve", {
      input: Schema.Struct({ seat: Seat.Input }),
      success: Schema.Never,
    })
    const Leave = Schema.TaggedStruct("Leave", {})
    class Office extends State.Atomic<Office>()("Office") {
      static rules = Rules.of<typeof Office>()(this, ({ provide }) => [provide(Seat)])
    }
    const rules = Rules.of<typeof Visit>()
    class Visit extends State.Compound<Visit>()("Visit") {
      static states = States.make(() => [Present, Away])
    }
    class Present extends State.Atomic<Present>()("Present") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Reserve, () => ({ seat: Seat.acquire(7) })).using(Desk),
        on(Reserve.Error, Away),
        on(Leave, Away),
      ])
    }
    class Away extends State.Atomic<Away>()("Away") {}
    const office = Statechart.make(Office)
    const visit = Statechart.make(Visit, { accepts: [Leave] })
    const provider = office.resource(Seat)
    const id = Statechart.id("office")
    const live = Layer.merge(
      office.toLayer(undefined, { access: [provider.authorize({ input: () => true })] }),
      visit.toLayer(
        { activities: { Reserve: () => Effect.never } },
        { slots: { Desk: provider.instance(id) } },
      ),
    ).pipe(
      Layer.provide(
        Seat.toLayer(
          Seat.of({
            acquire: () => Effect.succeed("desk"),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
    const { engine } = yield* resident(live)
    yield* engine.declare(visit)
    yield* engine.start(office.name, id)
    yield* engine.start(visit.name, "visit")
    const reply = yield* engine.send(visit.name, "visit", Leave.make({}))
    if (!("result" in reply)) throw new Error("Expected a committed decision")
    const release = reply.result.plan.find((intent) => intent._tag === "Release")
    if (!release) throw new Error("Expected a grant release")
    expect(release.acquisition.key).toBe(7)
    expect(release.provider.resource).toBe(Seat.source)
    expect(release.provider.instanceId).toBe(id)
    expect(release.provider).toBe(reply.result.book[release.acquisition.provider])
  }),
)

it.effect("a worker without Web Locks fails before it opens storage", () =>
  Effect.gen(function* () {
    const { host } = makeWorkerCluster()
    let ready = false
    const generation = BrowserStatechartEngine.layer(TicketChart.toLayer(), {
      beforeReady: Effect.sync(() => {
        ready = true
      }),
    }).pipe(
      Layer.provide(
        IndexedDbStorage.layer({ database: "locks", namespace: "main", indexedDB: new IDBFactory() }),
      ),
    )
    const result = yield* Effect.result(
      BrowserStatechartEngine.runResident(generation, {
        worker: host,
        lockName: "tickets",
        onRetire: Effect.void,
      }),
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "GenerationProtocolFailure", reason: "ResidentLockUnavailable" },
    })
    expect(ready).toBe(false)
  }),
)

const Ttl = Timer.relative("Ttl", { input: Revision }).each("Expirations")
const Document = Resource.make("Document", { key: Revision, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Write = Activity.make("Write", { success: Schema.Struct({ revision: Document.Output }) })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: Document.Input.pipe(Resource.wait) }),
  success: Schema.Never,
})
const Next = Read.as("Next")
const codecs = Layer.merge(
  Layer.succeed(DecodeRevision)((text) => Number(text.slice(1))),
  Layer.succeed(EncodeRevision)((n) => "v" + n),
)
function documents(settled: string[], acquired: number[] = []) {
  return Layer.merge(
    codecs,
    Document.toLayer(
      Document.of({
        acquire: ({ key }) =>
          Effect.sync(() => {
            acquired.push(key)
            return "document"
          }),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed(7),
        abandon: () => Effect.void,
        settle: ({ _tag, key }) =>
          Effect.sync(() => {
            settled.push(_tag + "/" + key)
          }),
      }),
    ),
  )
}
const writer = Write.of(() => Effect.succeed({ revision: "staged" }))
const timers = { Ttl: () => 1000 }

for (const mode of ["parked", "unregistered", "versioned"]) {
  it.effect("a provider expires a foreign publication when the writer is " + mode, () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const store = yield* IndexedDbStorageService
      const Shelf = Document.slot("Shelf")
      class Library extends State.Atomic<Library>()("Library") {
        static rules = Rules.of<typeof Library>()(this, ({ provide }) => [provide(Document)])
      }
      class Writer extends State.Atomic<Writer>()("Writer") {
        static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
          invoke(Write).using(Shelf),
          on(Write.Done).when(() => {
            if (mode === "parked") throw new Error("offline")
            return true
          }),
          on(Write.Done),
          on(Write.Error),
        ])
      }
      const library = Statechart.make(Library)
      const consumer = Statechart.make(Writer)
      const provider = library.resource(Document)
      const id = Statechart.id("library")
      const calls: string[] = []
      const service = library.toLayer(
        { timers },
        {
          access: [provider.authorize({ output: () => true })],
          ...(mode === "versioned" && version({ release: "3", build: "library" }, two)),
        },
      )
      const both = Layer.merge(
        service,
        consumer.toLayer(
          {
            activities: { Write: writer },
          },
          {
            slots: { Shelf: provider.instance(id) },
            ...(mode === "versioned" && version(one)),
          },
        ),
      )
      const run = (reopen: boolean) =>
        BrowserStatechartEngine.layer(
          (reopen && mode === "unregistered" ? service : both).pipe(Layer.provide(documents(calls))),
          { beforeReady: Effect.void },
        )
      const target = { chartName: consumer.name, instanceId: "writer" }
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(library.name, id)
        yield* engine.start(consumer.name, target.instanceId)
        if (mode === "parked") yield* firstPark(yield* Engine.StatechartOps, consumer.name)
        else
          yield* store.listDuties(target).pipe(
            Effect.repeat({
              until: (rows) => rows.length === 1 && rows[0]?.kind === "Expiry",
              times: 100,
            }),
          )
        expect(calls).toEqual(["Publish/7"])
      }).pipe(Effect.provide(run(false), { local: true }))
      yield* TestClock.adjust(1000)
      yield* Effect.gen(function* () {
        const owner = { chartName: library.name, instanceId: id }
        expect(
          yield* store.listDuties(owner).pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 })),
        ).toEqual([])
        expect(calls).toEqual(["Publish/7", "Expire/7"])
        expect(yield* store.dueObligations(1000)).toEqual([])
      }).pipe(Effect.provide(run(true), { local: true }))
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "foreign", namespace: "worker", indexedDB: new IDBFactory() }),
      ),
    ),
  )
}

it.effect(
  "round-trips idle, publishing, granted and waiting ledgers with serviceful keys across succession",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const Begin = Schema.TaggedStruct("Begin", {})
      const Tick = Schema.TaggedStruct("Tick", {})
      const rules = Rules.of<typeof Library>()
      class Library extends State.Compound<Library>()("Library") {
        static states = States.make(() => [Idle, Writing, Reading])
        static rules = rules(this, ({ provide, on }) => [provide(Document, { capacity: 1 }), on(Tick)])
      }
      class Idle extends State.Atomic<Idle>()("Idle") {
        static rules = rules(this, ({ on }) => [on(Begin, Writing)])
      }
      class Writing extends State.Atomic<Writing>()("Writing") {
        static rules = rules(this, ({ invoke, on }) => [
          invoke(Write),
          on(Write.Done, Reading),
          on(Write.Error),
        ])
      }
      class Reading extends State.Atomic<Reading>()("Reading") {
        static rules = rules(this, ({ invoke, on }) => [
          invoke(Read, () => ({ document: Document.acquire(7) })),
          invoke(Next, () => ({ document: Document.acquire(7) })),
          on([Read.Error, Next.Error]),
        ])
      }
      const chart = Statechart.make(Library, { accepts: [Begin, Tick] })
      const settled: string[] = [],
        acquired: number[] = []
      const runs = yield* Queue.unbounded<void>()
      const live = chart
        .toLayer({
          activities: {
            Write: writer,
            Read: () => Effect.andThen(Queue.offer(runs, undefined), Effect.never),
          },
          timers,
        })
        .pipe(Layer.provide(documents(settled, acquired)))
      const { engine, restart } = yield* resident(live)
      yield* engine.declare(chart).pipe(Effect.provide(codecs))
      const id = "books"
      yield* engine.start(chart.name, id)
      expect((yield* engine.snapshot(chart.name, id)).seq).toBe(1)
      expect((yield* engine.resourceLedger(chart.name, id)).providers[0]?.ledger.entries).toEqual([])
      expect((yield* engine.send(chart.name, id, Begin.make({}))).outcome).toBe("Handled")
      yield* Queue.take(runs)
      const active = yield* engine.resourceLedger(chart.name, id)
      const provider = active.providers[0]!
      expect(provider.ledger.entries).toMatchObject([
        { key: 7, keyId: '$"v7"', status: "Granted" },
        { key: 7, keyId: '$"v7"', status: "Waiting" },
      ])
      for (const entry of provider.ledger.entries)
        expect(provider.owners[entry.id]).toMatchObject({ ref: entry.owner, instanceId: id })
      expect(Object.values(provider.retention)).toMatchObject([
        { key: 7, keyId: '$"v7"', deadline: 1000, detached: false },
      ])
      const history = yield* engine.changes(chart.name, id, { after: { seq: 1 } }).pipe(
        Stream.take(active.snapshot.seq - 1),
        Stream.map((change) => change.snapshot),
        Stream.runCollect,
      )
      expect(
        history.find((frame) => frame.activities[0]?.status === "Publishing")?.activities[0]?.publications,
      ).toMatchObject([{ key: 7, keyId: '$"v7"' }])
      expect(history.at(-1)?.facets.providers[provider.id]?.ledger).toEqual(provider.ledger)
      for (const seq of [1.5, NaN])
        expect(
          yield* Effect.flip(Stream.runHead(engine.changes(chart.name, id, { after: { seq } }))),
        ).toMatchObject({ _tag: "ChangesHistoryGap", expected: 0, observed: active.snapshot.seq })
      const observed = yield* Queue.unbounded<Engine.Ledger>()
      const listener = yield* Effect.forkScoped(
        engine
          .observeLedger(chart.name, id)
          .pipe(Stream.runForEach((value) => Queue.offer(observed, value))),
      )
      expect((yield* Queue.take(observed)).providers[0]?.retention).toEqual(provider.retention)
      yield* restart
      yield* Queue.take(runs)
      expect(acquired).toEqual([7, 7])
      expect(settled).toEqual(["Publish/7"])
      const resumed = yield* Queue.take(observed)
      expect(resumed.snapshot.seq).toBe(active.snapshot.seq + 1)
      expect(resumed.providers[0]?.ledger).toEqual(provider.ledger)
      expect(resumed.providers[0]?.retention).toEqual(provider.retention)
      expect((yield* engine.snapshot(chart.name, id)).activities.map((m) => m.status)).toEqual([
        "Running",
        "Waiting",
      ])
      const reply = yield* engine.send(chart.name, id, Tick.make({}))
      expect(reply).toMatchObject({
        outcome: "Handled",
        result: { snapshot: { seq: resumed.snapshot.seq + 1 } },
      })
      yield* Fiber.interrupt(listener)
      const interrupted = yield* engine.interrupt(chart.name, id)
      expect(interrupted._tag).toBe("Interrupted")
      expect(interrupted.facets.providers[provider.id]?.ledger.entries).toEqual([])
      expect(Object.values(interrupted.facets.providers[provider.id]!.retention)).toMatchObject([
        { key: 7, deadline: 1000, detached: true },
      ])
    }),
)

function firstPark(ops: Engine.Ops, chart: string) {
  return Effect.gen(function* () {
    const incidents = yield* ops
      .listParked(chart)
      .pipe(Effect.repeat({ until: (rows) => rows.length > 0, times: 100 }))
    expect(incidents).toHaveLength(1)
    return incidents[0]!
  })
}

function redrive(ops: Engine.Ops, incident: Engine.Incident) {
  return Effect.gen(function* () {
    const request = { target: incident.target, expectedIncidentId: incident.incidentId, requestId: "retry" }
    yield* ops.redriveParked(request)
    const done = yield* ops
      .disposition(request.target, request.requestId)
      .pipe(Effect.repeat({ until: (d) => d?.outcome === "ReplayCommitted", times: 100 }))
    expect(done).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
    expect(yield* ops.redriveParked(request)).toEqual(done)
    expect(yield* ops.listParked(request.target.chartName)).toEqual([])
    expect(yield* ops.incident(request.target, incident.incidentId)).toEqual(incident)
  })
}

it.effect("redrives an exhausted emit after worker restart and drains its lane in order", () =>
  Effect.gen(function* () {
    const Notice = Schema.TaggedStruct("Notice", { n: Schema.Int })
    const rules = Rules.of<typeof Notices>()
    class Notices extends State.Atomic<Notices>()("Notices") {
      static rules = rules(this, ({ entry }) => [
        entry()
          .emit(Notice, () => ({ n: 1 }))
          .emit(Notice, () => ({ n: 2 })),
      ])
    }
    const chart = Statechart.make(Notices)
    const deliveries: number[] = [],
      ids: string[] = []
    const { engine, store, ops, inspect, restart } = yield* resident(
      chart.toLayer(
        {
          emits: {
            Notice: ({ event, idempotencyKey }) =>
              Effect.gen(function* () {
                deliveries.push(event.n)
                ids.push(idempotencyKey)
                if (deliveries.length === 1) return yield* Effect.die("Offline")
              }),
          },
        },
        { redelivery: { maxAttempts: 1 } },
      ),
    )
    const target = { chartName: chart.name, instanceId: "outbox" }
    yield* engine.declare(chart)
    yield* engine.start(chart.name, target.instanceId)
    const jobs = yield* store
      .listDuties(target)
      .pipe(Effect.repeat({ until: ([d]) => d?.status === "exhausted", times: 100 }))
    expect(jobs).toMatchObject([
      { id: expect.stringContaining("Settlement/v1"), status: "exhausted", claimEpoch: null, attempts: 1 },
      { status: "pending", claimEpoch: null, attempts: 0 },
    ])
    expect((yield* engine.snapshot(chart.name, target.instanceId))._tag).toBe("Running")
    yield* restart
    expect(yield* ops.listParked(chart.name)).toEqual([])
    yield* ops.redriveOutbox(chart.name, target.instanceId, [jobs[0]!.id])
    expect(
      yield* store.listDuties(target).pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 })),
    ).toEqual([])
    expect(deliveries).toEqual([1, 1, 2])
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
    expect(yield* inspect.parkJournal(target)).toEqual([])
    expect((yield* engine.snapshot(chart.name, target.instanceId)).seq).toBe(1)
  }),
)

it.effect("reclaims a queued Activity redrive if the replaying generation retires before completion", () =>
  Effect.gen(function* () {
    const Deliver = Activity.make("Deliver", { success: Schema.Void })
    const rules = Rules.of<typeof Outbox>()
    class Outbox extends State.Compound<Outbox>()("Outbox") {
      static states = States.make(() => [Sending, Sent])
    }
    class Sending extends State.Atomic<Sending>()("Sending") {
      static rules = rules(this, ({ invoke, on }) => [invoke(Deliver), on(Deliver.Done, Sent)])
    }
    class Sent extends State.Done<Sent>()("Sent") {}
    const chart = Statechart.make(Outbox)
    const replaying = yield* Deferred.make<void>()
    const ids: string[] = []
    const { engine, store, ops, restart } = yield* resident(
      chart.toLayer({
        activities: {
          Deliver: ({ idempotencyKey }) =>
            Effect.gen(function* () {
              ids.push(idempotencyKey)
              if (ids.length === 1) return yield* Effect.die("offline")
              if (ids.length === 2) {
                yield* Deferred.succeed(replaying, undefined)
                return yield* Effect.never
              }
            }),
        },
      }),
    )
    yield* engine.declare(chart)
    yield* engine.start(chart.name, "scheduled")
    const incident = yield* firstPark(ops, chart.name)
    const { target, incidentId: expectedIncidentId } = incident
    yield* restart
    const queued = yield* ops.redriveParked({ target, expectedIncidentId, requestId: "retry" })
    yield* Deferred.await(replaying)
    expect(queued.outcome).toBe("Queued")
    expect(yield* ops.disposition(target, "retry")).toEqual(queued)
    expect(yield* store.listDuties(target)).toMatchObject([{ status: "delivering", attempts: 2 }])
    yield* restart
    yield* redrive(ops, incident)
    expect(ids).toEqual([ids[0], ids[0], ids[0]])
    expect((yield* engine.snapshot(chart.name, target.instanceId))._tag).toBe("Done")
    expect(yield* store.listDuties(target)).toEqual([])
  }),
)

it.effect("consumes the claimed owner timer with its replayed decision after a restart", () =>
  Effect.gen(function* () {
    const Alarm = Timer.relative("Alarm")
    let decisions = 0
    const rules = Rules.of<typeof Bell>()
    class Bell extends State.Atomic<Bell>()("Bell", {
      rang: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
    }) {
      static rules = rules(this, ({ arm, on }) => [
        arm(Alarm),
        on(Alarm.Done).update(Bell, () => {
          if (++decisions === 1) throw new Error("Failed decision")
          return { rang: true }
        }),
      ])
    }
    const chart = Statechart.make(Bell)
    const { engine, store, ops, restart } = yield* resident(chart.toLayer({ timers: { Alarm: () => 0 } }))
    yield* engine.declare(chart)
    yield* engine.start(chart.name, "bell")
    const incident = yield* firstPark(ops, chart.name)
    expect(incident.duties).toMatchObject([{ kind: "Timer", state: "Failed" }])
    yield* restart
    yield* redrive(ops, incident)
    expect(yield* store.listDuties(incident.target)).toEqual([])
    expect((yield* engine.snapshot(chart.name, "bell")).states[0]).toMatchObject({ rang: true })
    expect(decisions).toBe(2)
    const timeline = yield* engine.timeline(chart.name, "bell")
    expect(timeline.entries.map((s) => s.seq)).toEqual([1, 2])
    expect(timeline).not.toHaveProperty("steps")
  }),
)

it.effect("sends the branch that ran from the worker to a page", () =>
  Effect.gen(function* () {
    const { engine, inspect } = yield* resident(LoanChart.toLayer())
    const target = { chartName: LoanChart.name, instanceId: "loan" }
    yield* engine.declare(LoanChart)
    yield* engine.start(target.chartName, target.instanceId)
    for (const { event, winners } of branchWitness) {
      const reply = yield* engine.send(target.chartName, target.instanceId, event)
      expect(winnersOf("result" in reply ? reply.result.trace : undefined)).toEqual(winners)
    }
    const { entries } = yield* engine.timeline(target.chartName, target.instanceId)
    const saved = entries.map(({ trace }) => trace)
    expect(saved.slice(1).map((trace) => winnersOf(trace))).toEqual(
      branchWitness.map(({ winners }) => winners),
    )
    const steps = yield* inspect.steps(target)
    expect(steps.map(({ trace }) => trace)).toEqual(saved)
    const rules = Array(saved.length).fill(ruleDigest(compile(LoanChart)))
    expect(entries.map((entry) => entry.rules)).toEqual(rules)
    expect(steps.map((step) => step.rules)).toEqual(rules)
  }),
)

for (const parentStatus of ["done", "parked"]) {
  it.effect("settles retained expiry on a done child when its parent is " + parentStatus, () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const childRules = Rules.of<typeof Archive>()
      class Archive extends State.Compound<Archive>()("Archive") {
        static states = States.make(() => [Saving, Saved])
        static rules = childRules(this, ({ provide }) => [provide(Document)])
      }
      class Saving extends State.Atomic<Saving>()("Saving") {
        static rules = childRules(this, ({ invoke, on }) => [
          invoke(Write),
          on(Write.Done, Saved),
          on(Write.Error),
        ])
      }
      class Saved extends State.Done<Saved>()("Saved") {}
      const child = Statechart.make(Archive)
      const rules = Rules.of<typeof Parent>()
      class Parent extends State.Compound<Parent>()("Parent") {
        static states = States.make(() => [Open, Finished])
      }
      class Open extends State.Atomic<Open>()("Open") {
        static rules = rules(this, ({ spawn, on }) => [
          spawn(child),
          on(child.Done, Finished).when(() => parentStatus === "done"),
          on(child.Done).when((): boolean => {
            throw new Error("Offline")
          }),
          on(child.Done),
        ])
      }
      class Finished extends State.Done<Finished>()("Finished") {}
      const parent = Statechart.make(Parent)
      const calls: string[] = []
      const { engine, ops, inspect, store } = yield* resident(
        Layer.merge(
          child.toLayer({ activities: { Write: writer }, timers }).pipe(Layer.provide(documents(calls))),
          parent.toLayer(),
        ),
      )
      yield* engine.declare(parent)
      yield* engine.start(parent.name, "parent")
      if (parentStatus === "done")
        expect((yield* engine.awaitTerminal(parent.name, "parent"))._tag).toBe("Done")
      else yield* firstPark(ops, parent.name)
      const [ended] = yield* inspect.instancesByStatus({ chartName: child.name, status: "done" })
      const target = { chartName: child.name, instanceId: ended!.instanceId }
      const [provider] = yield* store.providerLedgers(target)
      const owed = store.providerObligations(provider!.providerId)
      expect(yield* owed).toMatchObject([{ kind: "Retention", nextDeliverAt: 1000 }])
      yield* TestClock.adjust(999)
      expect(calls).toEqual(["Publish/7"])
      yield* TestClock.adjust(1)
      expect(yield* owed.pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 }))).toEqual([])
      expect(calls).toEqual(["Publish/7", "Expire/7"])
      expect(yield* store.listDuties(target)).toEqual([])
      expect(Option.getOrThrow(yield* inspect.headCheckpoint(target))).toMatchObject({
        seq: ended!.seq + 1,
        status: "done",
      })
      expect(
        Option.getOrThrow(yield* inspect.headCheckpoint({ chartName: parent.name, instanceId: "parent" }))
          .status,
      ).toBe(parentStatus)
    }),
  )
}

it.effect("preserves committed terminal status when redriving a failed emit", () =>
  Effect.gen(function* () {
    const Broken = Schema.TaggedStruct("Broken", {})
    const Append = Schema.TaggedStruct("Append", { n: Schema.Int })
    const rules = Rules.of<typeof Closing>()
    class Closing extends State.Compound<Closing>()("Closing") {
      static states = States.make(() => [Finishing, Finished])
    }
    class Finishing extends State.Atomic<Finishing>()("Finishing") {
      static rules = rules(this, ({ entry, always, on }) => [
        entry().emit(Broken),
        always(Finished),
        on(Append),
      ])
    }
    class Finished extends State.Done<Finished>()("Finished") {}
    const chart = Statechart.make(Closing, { accepts: [Append] })
    const attempts: string[] = []
    const { engine, ops, inspect, store } = yield* resident(
      chart.toLayer(
        {
          emits: {
            Broken: ({ idempotencyKey }) =>
              Effect.suspend(() => {
                attempts.push(idempotencyKey)
                return attempts.length === 1 ? Effect.die("failed notification") : Effect.void
              }),
          },
        },
        { redelivery: { maxAttempts: 1 } },
      ),
    )
    yield* engine.declare(chart)
    yield* engine.start(chart.name, "already-done")
    const target = { chartName: chart.name, instanceId: "already-done" }
    const [failed] = yield* store
      .listDuties(target)
      .pipe(Effect.repeat({ until: ([d]) => d?.status === "exhausted", times: 100 }))
    expect(failed?.status).toBe("exhausted")
    expect((yield* engine.snapshot(chart.name, target.instanceId))._tag).toBe("Done")
    yield* ops.redriveOutbox(chart.name, target.instanceId, [failed!.id])
    expect(
      yield* store.listDuties(target).pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 })),
    ).toEqual([])
    const key = Identity.digest(failed!.id)
    expect(attempts).toEqual([key, key])
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect((yield* engine.snapshot(chart.name, "already-done"))._tag).toBe("Done")
    expect(Option.getOrThrow(yield* inspect.headCheckpoint(target))).toMatchObject({
      seq: 1,
      status: "done",
    })
    expect(
      yield* Effect.flip(engine.send(chart.name, "already-done", { _tag: "Append", n: 1 })),
    ).toMatchObject({ _tag: "InstanceEnded", status: "done" })
  }),
)

it.effect("interrupts a parked Running root atomically without replaying the failed activity", () =>
  Effect.gen(function* () {
    const FailOnce = Activity.make("FailOnce", { success: Schema.Void })
    const rules = Rules.of<typeof Runner>()
    class Runner extends State.Compound<Runner>()("Runner") {
      static states = States.make(() => [Working, Completed])
    }
    class Working extends State.Atomic<Working>()("Working") {
      static rules = rules(this, ({ invoke, on }) => [invoke(FailOnce), on(FailOnce.Done, Completed)])
    }
    class Completed extends State.Done<Completed>()("Completed") {}
    const chart = Statechart.make(Runner)
    let runs = 0
    const { engine, ops, store, restart } = yield* resident(
      chart.toLayer({
        activities: {
          FailOnce: () =>
            Effect.suspend(() => {
              runs++
              return Effect.die("boom")
            }),
        },
      }),
    )
    yield* engine.declare(chart)
    yield* engine.start(chart.name, "run-1")
    const incident = yield* firstPark(ops, chart.name)
    const request = {
      target: incident.target,
      expectedIncidentId: incident.incidentId,
      requestId: "interrupt-running",
    }
    const disposition = yield* ops.interruptParked(request)
    expect(disposition).toMatchObject({ seq: 2, outcome: "Interrupted", pending: [] })
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect(yield* store.listDuties(incident.target)).toEqual([])
    expect((yield* engine.snapshot(chart.name, "run-1"))._tag).toBe("Interrupted")
    yield* restart
    expect(runs).toBe(1)
    expect(yield* ops.disposition(incident.target, "interrupt-running")).toEqual(disposition)
    expect((yield* engine.snapshot(chart.name, "run-1"))._tag).toBe("Interrupted")
  }),
)

it.effect("redrives a non-local child outcome parked on its parent root atomically across restart", () =>
  Effect.gen(function* () {
    class LeafDone extends State.Done<LeafDone>()("LeafDone") {}
    const leaf = Statechart.make(LeafDone)
    let decisions = 0
    const rules = Rules.of<typeof Coordinator>()
    class Coordinator extends State.Compound<Coordinator>()("Coordinator") {
      static states = States.make(() => [Waiting, Finished])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = rules(this, ({ spawn, on }) => [
        spawn(leaf),
        on(leaf.Done, Finished).update(Coordinator, () => {
          decisions++
          if (decisions <= 2) throw new Error("Coordinator decode/decision failure #" + decisions)
          return {}
        }),
      ])
    }
    class Finished extends State.Done<Finished>()("Finished") {}
    const parent = Statechart.make(Coordinator)
    const { engine, ops, store, restart } = yield* resident(Layer.merge(leaf.toLayer(), parent.toLayer()))
    yield* engine.declare(parent)
    yield* engine.start(parent.name, "coord-1")
    const first = yield* firstPark(ops, parent.name)
    expect(first.duties[0]?.owner).toEqual(first.target)
    // First redrive fails again -> commits StillParked atomically without stranding head.resolving.
    const still = yield* ops.redriveParked({
      target: first.target,
      expectedIncidentId: first.incidentId,
      requestId: "redrive-1",
    })
    expect(still.outcome).toBe("StillParked")
    const headMid = yield* store.head(first.target)
    expect(headMid?.resolving).toBeNull()
    expect(headMid?.incidentId).not.toBeNull()
    expect(headMid?.incidentId).not.toBe(first.incidentId)

    // Restart generation and redrive the new incident -> commits ReplayCommitted atomically.
    yield* restart
    const [second] = yield* ops.listParked(parent.name)
    expect(second?.incidentId).toBe(headMid?.incidentId)
    const committed = yield* ops.redriveParked({
      target: second!.target,
      expectedIncidentId: second!.incidentId,
      requestId: "redrive-2",
    })
    expect(committed).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
    expect(yield* ops.listParked(parent.name)).toEqual([])
    expect((yield* engine.snapshot(parent.name, "coord-1"))._tag).toBe("Done")
    expect(decisions).toBe(3)
  }),
)

it.effect("redrives a committed Publish duty after interrupting its root", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const rules = Rules.of<typeof Publisher>()
    class Publisher extends State.Compound<Publisher>()("Publisher") {
      static states = States.make(() => [Staging, Published])
      static rules = rules(this, ({ provide }) => [provide(Document)])
    }
    class Staging extends State.Atomic<Staging>()("Staging") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Write),
        on(Write.Done, Published),
        on(Write.Error),
      ])
    }
    class Published extends State.Done<Published>()("Published") {}
    const chart = Statechart.make(Publisher)
    let publishAttempts = 0
    const settled: string[] = []
    const providerLayer = Layer.merge(
      codecs,
      Document.toLayer(
        Document.of({
          acquire: () => Effect.succeed("document"),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
          prepare: () => Effect.succeed(7),
          abandon: () => Effect.void,
          settle: ({ _tag, key }) =>
            Effect.suspend(() => {
              if (_tag === "Publish" && ++publishAttempts === 1) return Effect.die("publish offline")
              settled.push(_tag + "/" + key)
              return Effect.void
            }),
        }),
      ),
    )
    const { engine, ops, store } = yield* resident(
      chart
        .toLayer({ activities: { Write: writer }, timers }, { redelivery: { maxAttempts: 1 } })
        .pipe(Layer.provide(providerLayer)),
    )
    yield* engine.declare(chart).pipe(Effect.provide(codecs))
    yield* engine.start(chart.name, "pub-1")
    const target = { chartName: chart.name, instanceId: "pub-1" }
    const jobs = yield* store
      .listDuties(target)
      .pipe(Effect.repeat({ until: (rows) => rows.some((j) => j.status === "exhausted"), times: 100 }))
    expect(jobs).toMatchObject([
      { kind: "Expiry", status: "pending" },
      { kind: "Publish", status: "exhausted" },
    ])
    const [provider] = yield* store.providerLedgers(target)
    expect(yield* store.publicationObligations(provider!.providerId)).toHaveLength(1)
    expect(yield* ops.listParked(chart.name)).toEqual([])
    yield* engine.interrupt(chart.name, target.instanceId)
    yield* ops.redriveOutbox(chart.name, target.instanceId, [jobs[1]!.id])
    expect(
      yield* store
        .publicationObligations(provider!.providerId)
        .pipe(Effect.repeat({ until: (rows) => rows.length === 0, times: 100 })),
    ).toEqual([])
    expect(settled).toEqual(["Publish/7"])
    expect(publishAttempts).toBe(2)
    yield* TestClock.adjust(1000)
    expect(
      yield* store.listDuties(target).pipe(Effect.repeat({ until: (d) => !d.length, times: 100 })),
    ).toEqual([])
    expect(settled).toEqual(["Publish/7", "Expire/7"])
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect((yield* engine.snapshot(chart.name, "pub-1"))._tag).toBe("Interrupted")
  }),
)

it.effect("unparks a non-local ChildEmit with ReplayCommitted when its redriven guard declines", () =>
  Effect.gen(function* () {
    let readable = true
    const Note = Schema.TaggedStruct("Note", {
      text: Schema.String.check(Schema.makeFilter(() => readable || "Unknown payload")),
    })
    const emitterRules = Rules.of<typeof Emitter>()
    class Emitter extends State.Atomic<Emitter>()("Emitter") {
      static rules = emitterRules(this, ({ entry }) => [entry().emit(Note, () => ({ text: "hi" }))])
    }
    const emitter = Statechart.make(Emitter)
    let checks = 0
    const watcherRules = Rules.of<typeof Watcher>()
    class Watcher extends State.Compound<Watcher>()("Watcher") {
      static states = States.make(() => [Listening, Noted])
    }
    class Listening extends State.Atomic<Listening>()("Listening") {
      static rules = watcherRules(this, ({ spawn, on }) => [
        spawn(emitter),
        on(emitter.emits.Note, Noted).when(() => {
          checks++
          if (checks === 1) throw new Error("Guard defect on first delivery")
          return false
        }),
      ])
    }
    class Noted extends State.Done<Noted>()("Noted") {}
    const parent = Statechart.make(Watcher)
    const { engine, ops, store } = yield* resident(
      Layer.merge(emitter.toLayer({}, version(two)), parent.toLayer(undefined, version(one))),
    )
    yield* engine.declare(parent)
    yield* engine.start(parent.name, "watch-1")
    const incident = yield* firstPark(ops, parent.name)
    // This non-local replay runs directly against the journal. A failed
    // decode must leave that incident available for the next operator.
    readable = false
    expect(
      yield* Effect.flip(
        ops.redriveParked({
          target: incident.target,
          expectedIncidentId: incident.incidentId,
          requestId: "refused",
        }),
      ),
    ).toMatchObject({ _tag: "CheckpointIncompatible" })
    expect(yield* ops.listParked(parent.name)).toEqual([incident])
    readable = true
    const disposition = yield* ops.redriveParked({
      target: incident.target,
      expectedIncidentId: incident.incidentId,
      requestId: "redrive-declined",
    })
    expect(disposition).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
    expect(yield* ops.listParked(parent.name)).toEqual([])
    expect(yield* store.head(incident.target)).toMatchObject({
      incidentId: null,
      resolving: null,
      status: "running",
    })
    expect((yield* engine.snapshot(parent.name, "watch-1"))._tag).toBe("Running")
    expect(checks).toBe(2)
  }),
)

class KeyedNote
  extends Schema.TaggedClass<KeyedNote, { readonly brand: unique symbol }>()("KeyedNote", {
    id: Schema.NonEmptyString,
    body: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const UnkeyedPing = Schema.TaggedStruct("UnkeyedPing", { label: Schema.NonEmptyString })
const boardRules = Rules.of<typeof Board>()
class Board extends State.Atomic<Board>()("Board", {
  notes: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = boardRules(this, ({ on }) => [
    on(KeyedNote).update(Board, ({ state, event }) => ({ notes: [...state.notes, event.body] })),
    on(UnkeyedPing).update(Board, ({ state, event }) => ({ notes: [...state.notes, event.label] })),
  ])
}
const BoardChart = Statechart.make(Board, { accepts: [KeyedNote, UnkeyedPing] })
const boardNotes = BoardChart.select(
  Query.gen(function* () {
    return (yield* Board).notes
  }),
)

it.effect(
  "connects two tabs through BrowserStatechartClient -> runResident -> BrowserStatechartEngine -> IndexedDbStorage across generation succession",
  () =>
    Effect.gen(function* () {
      const idb = new IDBFactory()
      const { host, factory } = makeWorkerCluster()
      const { locks } = makeLocks().owner()
      const retireGen1 = yield* Deferred.make<void>()
      const retireGen2 = yield* Deferred.make<void>()
      let readyCount = 0

      const storage1 = IndexedDbStorage.layer({
        database: "motive-integration-db",
        namespace: "main",
        durability: "strict",
        indexedDB: idb,
      })
      const gen1Layer = BrowserStatechartEngine.layer(
        Layer.mergeAll(TicketChart.toLayer(), BoardChart.toLayer()),
        {
          generationId: "gen-1",
          beforeReady: Effect.sync(() => {
            readyCount++
          }),
        },
      ).pipe(Layer.provide(storage1))

      const worker1 = yield* Effect.forkScoped(
        BrowserStatechartEngine.runResident(gen1Layer, {
          worker: host,
          locks,
          lockName: "tickets",
          onRetire: Deferred.await(retireGen1),
        }),
      )

      const clientLayer = BrowserStatechartClient.layerResident({
        workerUrl: "https://motive.local/worker.js",
        workerName: "motive-integration",
        workerFactory: factory,
      })

      const tab1Scope = yield* Scope.make()
      const tab2Scope = yield* Scope.make()
      const tab1Ctx = yield* Layer.buildWithScope(clientLayer, tab1Scope)
      const tab2Ctx = yield* Layer.buildWithScope(clientLayer, tab2Scope)

      const runTab1 = <A, E, R extends Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect>(
        effect: Effect.Effect<A, E, R>,
      ) => Effect.provideContext(effect, tab1Ctx)
      const runTab2 = <A, E, R extends Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect>(
        effect: Effect.Effect<A, E, R>,
      ) => Effect.provideContext(effect, tab2Ctx)

      // Tab 1 starts Ticket first (changes rejects unborn instances by contract).
      yield* runTab1(
        Effect.gen(function* () {
          const ticket = (yield* TicketChart.client)(Statechart.id("t-42"))
          yield* ticket.start({ ticketId: "T-42" })
        }),
      )

      // Tab 2 subscribes to live Ticket commits over SharedWorker + IndexedDB.
      const observedSeqs = yield* Queue.unbounded<number>()
      const watcher = yield* Effect.forkScoped(
        runTab2(
          Effect.gen(function* () {
            const ticket = (yield* TicketChart.client)(Statechart.id("t-42"))
            yield* ticket.changes.pipe(
              Stream.runForEach((frame) => Queue.offer(observedSeqs, frame.seq).pipe(Effect.asVoid)),
            )
          }),
        ),
      )

      expect(yield* Queue.take(observedSeqs)).toBe(1)

      yield* runTab1(
        Effect.gen(function* () {
          const ticket = (yield* TicketChart.client)(Statechart.id("t-42"))
          const r1 = yield* ticket.send.Assign({ assignee: "Sam" })
          expect(r1._tag).toBe("Handled")

          const board = (yield* BoardChart.client)(Statechart.id("b-1"))
          yield* board.start()
          const r2 = yield* board.send.KeyedNote({ id: "note-1", body: "first" })
          expect(r2._tag).toBe("Handled")

          // Verify raw EventPrimaryKeyTypeId replay (I-ENG-037) across client -> worker -> IndexedDB.
          const engine = yield* Engine.StatechartEngine
          const rawEvent = Object.assign(
            { _tag: "UnkeyedPing", label: "ping-1" },
            {
              [Engine.EventPrimaryKeyTypeId]: "raw-key-1",
            },
          )
          const firstRaw = yield* engine.send(BoardChart.name, Statechart.id("b-1"), rawEvent)
          const replayRaw = yield* engine.send(BoardChart.name, Statechart.id("b-1"), rawEvent)
          expect(firstRaw.outcome).toBe("Handled")
          expect(replayRaw.outcome).toBe("Handled")
          if (firstRaw.outcome === "Handled" && replayRaw.outcome === "Handled")
            expect(replayRaw.position.seq).toBe(firstRaw.position.seq)
        }),
      )

      // Tab 2 receives seq 2 before succession.
      expect(yield* Queue.take(observedSeqs)).toBe(2)

      // Inspect domain read service works on Tab 2 without declaring any chart list in layerResident.
      const inspectedHead = yield* runTab2(
        Effect.flatMap(BrowserInspect, (inspect) =>
          inspect.headCheckpoint({ chartName: TicketChart.name, instanceId: "t-42" }),
        ),
      )
      expect(Option.isSome(inspectedHead)).toBe(true)
      expect(Option.getOrThrow(inspectedHead).seq).toBe(2)
      expect(readyCount).toBe(1)

      // Retire Generation 1 cleanly and boot Generation 2 on the SAME IndexedDB database.
      yield* Deferred.succeed(retireGen1, undefined)
      yield* Fiber.await(worker1)

      const storage2 = IndexedDbStorage.layer({
        database: "motive-integration-db",
        namespace: "main",
        durability: "strict",
        indexedDB: idb,
      })
      const gen2Layer = BrowserStatechartEngine.layer(
        Layer.mergeAll(TicketChart.toLayer(), BoardChart.toLayer()),
        {
          generationId: "gen-2",
          beforeReady: Effect.sync(() => {
            readyCount++
          }),
        },
      ).pipe(Layer.provide(storage2))

      const worker2 = yield* Effect.forkScoped(
        BrowserStatechartEngine.runResident(gen2Layer, {
          worker: host,
          locks,
          lockName: "tickets",
          onRetire: Deferred.await(retireGen2),
        }),
      )

      // Tab 1 replays keyed note-1 against Generation 2 -> same receipt, single append, AND pauses Ticket!
      yield* runTab1(
        Effect.gen(function* () {
          const board = (yield* BoardChart.client)(Statechart.id("b-1"))
          const replay = yield* board.send.KeyedNote({ id: "note-1", body: "first" })
          expect(replay._tag).toBe("Handled")
          const notes = yield* board.read(boardNotes)
          expect(notes).toEqual(Option.some(["first", "ping-1"]))

          // Conflicting content under note-1 fails explicitly with Conflict across restart.
          const conflict = yield* Effect.flip(board.send.KeyedNote({ id: "note-1", body: "mutated" }))
          expect(conflict._tag).toBe("Conflict")

          const ticket = (yield* TicketChart.client)(Statechart.id("t-42"))
          const paused = yield* ticket.send.Pause({ reason: "shift" })
          expect(paused._tag).toBe("Handled")
          const resumed = yield* ticket.send.Resume()
          expect(resumed._tag).toBe("Handled")
        }),
      )

      // Tab 2's live changes stream seamlessly resumes after seq 2 on Generation 2 and receives seq 3 and seq 4!
      const seq3 = yield* Queue.take(observedSeqs)
      const seq4 = yield* Queue.take(observedSeqs)
      expect(seq3).toBe(3)
      expect(seq4).toBe(4)
      expect(readyCount).toBe(2)

      // Projected View readAfter works through BrowserStatechartClient.
      const bannerView = View.make(TicketChart).withView(
        "banner",
        TicketChart.at(Assigned).select(
          Query.gen(function* () {
            return (yield* Assigned).assignee
          }),
        ),
        { schema: Schema.String, error: Schema.Never },
      )
      const viewResult = yield* runTab2(
        Effect.flatMap(Engine.StatechartEngine, (engine) =>
          engine.readView(bannerView, "t-42", "banner", {
            after: { chart: TicketChart.name, instance: "t-42", seq: 4 },
          }),
        ),
      )
      expect(viewResult.position.seq).toBe(4)
      expect(viewResult.value).toEqual({ _tag: "Some", value: "Sam" })

      yield* Fiber.interrupt(watcher)
      yield* Scope.close(tab1Scope, Exit.void)
      yield* Scope.close(tab2Scope, Exit.void)
      yield* Deferred.succeed(retireGen2, undefined)
      yield* Fiber.await(worker2)
    }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(
  "retrying a parked timer reports StillParked on an incompatible release and can be retried again",
  () =>
    Effect.gen(function* () {
      const timer = Timer.relative("Due")
      const rules = Rules.of<typeof Alarm>()
      let broken = true
      class Alarm extends State.Atomic<Alarm>()("Alarm", {
        rang: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
      }) {
        static rules = rules(this, ({ arm, on }) => [
          arm(timer),
          on(timer.Done).update(Alarm, () => {
            if (broken) throw new Error("Failed decision")
            return { rang: true }
          }),
        ])
      }
      const chart = Statechart.make(Alarm)
      const original = BrowserStatechartEngine.layer(chart.toLayer({ timers: { Due: () => 0 } }), {
        beforeReady: Effect.void,
      })
      const incident = yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(chart.name, "park")
        return yield* firstPark(yield* Engine.StatechartOps, chart.name)
      }).pipe(Effect.provide(original, { local: true }))
      broken = false
      const other = BrowserStatechartEngine.layer(Statechart.named(TicketChart, chart.name).toLayer(), {
        beforeReady: Effect.void,
      })
      const again = yield* Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        const { target, incidentId: expectedIncidentId } = incident
        yield* ops.redriveParked({ target, expectedIncidentId, requestId: "wrong" })
        expect(
          yield* ops.disposition(target, "wrong").pipe(
            Effect.repeat({
              until: (d) => d?.outcome !== "Queued",
              times: 100,
            }),
          ),
        ).toMatchObject({ outcome: "StillParked" })
        return yield* firstPark(ops, chart.name)
      }).pipe(Effect.provide(other, { local: true }))
      yield* Effect.gen(function* () {
        yield* redrive(yield* Engine.StatechartOps, again)
      }).pipe(Effect.provide(original, { local: true }))
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "retry", namespace: "worker", indexedDB: new IDBFactory() }),
      ),
    ),
)

it.effect(
  "refusing an overdue resource expiry without a duty leaves recovery ready and the retention intact",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const store = yield* IndexedDbStorageService
      const rules = Rules.of<typeof Archive>()
      class Archive extends State.Atomic<Archive>()("Archive") {
        static rules = rules(this, ({ provide, invoke, on }) => [
          provide(Document),
          invoke(Write),
          on(Write.Done),
          on(Write.Error),
        ])
      }
      const chart = Statechart.make(Archive)
      const target = { chartName: chart.name, instanceId: "archive" }
      const calls: string[] = []
      const original = BrowserStatechartEngine.layer(
        chart.toLayer({ activities: { Write: writer }, timers }).pipe(Layer.provide(documents(calls))),
        { beforeReady: Effect.void },
      )
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(chart.name, target.instanceId)
        expect(
          yield* store.listDuties(target).pipe(
            Effect.repeat({
              until: (rows) => rows.length === 1 && rows[0]?.kind === "Expiry",
              times: 100,
            }),
          ),
        ).toMatchObject([{ kind: "Expiry" }])
      }).pipe(Effect.provide(original, { local: true }))
      // Lose just the expiry duty. Recovery must consult the overdue ledger entry.
      yield* TestClock.adjust(1000)
      const grant = yield* store.reserve(target)
      const [expiry] = yield* store.claimDuties(grant, 1000)
      yield* store.completeDuty(expiry!.id, grant.epoch, expiry!.attempts)
      expect(yield* store.listDuties(target)).toEqual([])
      const owed = store.dueObligations(1000)
      const other = BrowserStatechartEngine.layer(Statechart.named(TicketChart, chart.name).toLayer(), {
        beforeReady: Effect.void,
      })
      yield* Effect.gen(function* () {
        expect(yield* owed).toMatchObject([{ kind: "Retention" }])
        expect(yield* store.head(target)).toMatchObject({ incidentId: null })
        expect(calls).toEqual(["Publish/7"])
      }).pipe(Effect.provide(other, { local: true }))
      yield* Effect.gen(function* () {
        expect(yield* owed.pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 }))).toEqual([])
        expect(
          yield* store
            .listDuties(target)
            .pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 })),
        ).toEqual([])
        expect(calls).toEqual(["Publish/7", "Expire/7"])
      }).pipe(Effect.provide(original, { local: true }))
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "expiry", namespace: "worker", indexedDB: new IDBFactory() }),
      ),
    ),
)

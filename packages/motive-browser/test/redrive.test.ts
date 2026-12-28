// Much of the work a machine saves is for another machine: a birth, an event, a
// stop, a wake, an expiry or an answer. A redrive of such work has to reach that
// machine while its sender is still parked, and ends once the work has been taken.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage, type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

/** Let IndexedDB, the worker and the clock take turns until the answer arrives. */
function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    let value = yield* read
    for (let i = 0; i < 100 && !done(value); i++) {
      yield* TestClock.adjust(100)
      value = yield* read
    }
    return value
  })
}

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Seat.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Ask = Schema.TaggedStruct("Ask", {})
const Finish = Schema.TaggedStruct("Finish", {})
const Told = Schema.TaggedStruct("Told", {})
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk", { asked: zero }) {
  static states = States.make(() => [Serving, Gone])
}
class Serving extends State.Atomic<Serving>()("Serving") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("one") })),
    on([Sit.Done, Sit.Error]),
    on(Ask)
      .update(Clerk, ({ target }) => ({ asked: target.asked + 1 }))
      .emit(Told),
    on(Finish, Gone),
  ])
}
class Gone extends State.Done<Gone>()("Gone") {}
const clerk = Statechart.make(Clerk, { accepts: [Ask, Finish] })

const Open = Schema.TaggedStruct("Open", {})
const Call = Schema.TaggedStruct("Call", {})
const Dismiss = Schema.TaggedStruct("Dismiss", {})
const Leave = Schema.TaggedStruct("Leave", {})
let deaf = false
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", { seats: zero, heard: zero }) {
  static states = States.make(() => [Busy, Closed])
  static rules = deskRules(this, ({ provide, on }) => [
    provide(Seat, { capacity: ({ state }) => state.seats }),
    on(Open).update(Desk, () => ({ seats: 1 })),
  ])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ spawn, on }) => [
    spawn(clerk),
    on(Call).send(clerk.events.Ask),
    on(Dismiss).send(clerk.events.Finish),
    on(clerk.emits.Told).update(Desk, ({ target }) => {
      if (deaf) throw new Error("Cannot hear")
      return { heard: target.heard + 1 }
    }),
    on(clerk.Done, Closed),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const desk = Statechart.make(Desk, { accepts: [Open, Call, Dismiss, Leave] })
const parent = { chartName: desk.name, instanceId: "desk" }
const send = (event: { readonly _tag: string }) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine.send(parent.chartName, parent.instanceId, event),
  )

interface Fault {
  kind?: string | undefined
  passing?: boolean
}
/** This store cannot save the step that takes work of the kind in `fault`. */
const failing = (store: DatabaseService, fault: Fault): DatabaseService => {
  const kinds = new Map<string, string>()
  return {
    ...store,
    claimDuties: (...args) =>
      Effect.tap(store.claimDuties(...args), (rows) =>
        Effect.sync(() => {
          for (const row of rows) kinds.set(row.id, row.kind)
        }),
      ),
    commitStep: (input) => {
      if (!fault.kind || kinds.get(input.consumeDuty?.id ?? "") !== fault.kind)
        return store.commitStep(input)
      return fault.passing
        ? Effect.fail(
            new Engine.StorageError({
              ...input.target,
              operation: "commitStep",
              phase: "BeforeCommit",
              evidence: [],
            }),
          )
        : Effect.die(new Error("offline"))
    },
  }
}
/** A desk with one clerk, on a store with a fault. */
const office = () =>
  Effect.gen(function* () {
    deaf = false
    const store = yield* IndexedDbStorageService
    const fault: Fault = {}
    const worker = BrowserStatechartEngine.layer(
      Layer.merge(clerk.toLayer({ activities: { Sit: () => Effect.never } }), desk.toLayer()).pipe(
        Layer.provide(
          Seat.toLayer(
            Seat.of({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        ),
      ),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(Layer.succeed(IndexedDbStorageService, failing(store, fault))))
    const child = Effect.map(births(store, parent), ([birth]): Target => ({
      chartName: birth!.chartName,
      instanceId: birth!.instanceId,
    }))
    const owed = Effect.gen(function* () {
      const rows = yield* Effect.all([store.listDuties(parent), store.listDuties(yield* child)])
      return rows.flat().filter((duty) => duty.kind !== "Activity")
    })
    return {
      store,
      fault,
      worker,
      child,
      owed,
      idle: until(owed, (rows) => !rows.length),
      /** A failed child delivery stays due without an incident. */
      park: (kind: string, event?: { readonly _tag: string }) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          if (!event) fault.kind = kind
          yield* engine.start(parent.chartName, parent.instanceId)
          if (event) {
            yield* until(store.head(yield* child), (row) => row?.status === "running")
            yield* until(owed, (rows) => !rows.length)
            fault.kind = kind
            yield* send(event)
          }
          const sender = kind.startsWith("Child") ? yield* child : parent
          if (sender !== parent) {
            const rows = yield* until(store.listDuties(sender), (rows) =>
              rows.some((d) => d.kind === kind && d.attempts > 0 && d.status === "pending"),
            )
            expect(rows.some((d) => d.kind === kind && d.attempts > 0)).toBe(true)
            expect(yield* ops.listParked(sender.chartName)).toEqual([])
            fault.kind = undefined
            return
          }
          yield* until(store.head(sender), (row) => !!row?.incidentId)
          const [incident] = yield* ops.listParked(sender.chartName)
          expect(incident).toMatchObject({ target: sender, duties: [{ kind, state: "Failed" }] })
          fault.kind = undefined
          return { target: sender, expectedIncidentId: incident!.incidentId, requestId: "retry" }
        }),
    }
  })
/** The redrive is over, and the machine that asked for it works again. */
const resolved = (store: DatabaseService, request: Engine.ParkRequest) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const done = yield* until(ops.disposition(request.target, "retry"), (d) => d?.outcome !== "Queued")
    expect(done).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
    expect(yield* ops.redriveParked(request)).toEqual(done)
    expect(yield* store.head(request.target)).toMatchObject({ incidentId: null, resolving: null })
  })
const root = (target: Target) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    Effect.map(engine.snapshot(target.chartName, target.instanceId), (s) => s.states[0]),
  )

const cases = [
  { kind: "Birth" },
  { kind: "Send", event: Call.make({}) },
  { kind: "Wake", event: Open.make({}) },
  { kind: "Stop", event: Leave.make({}) },
  { kind: "ChildEmit", event: Call.make({}) },
  { kind: "ChildOutcome", event: Dismiss.make({}) },
]
for (const { kind, event } of cases)
  it.effect(`a retried ${kind} reaches the other machine, and its sender works again`, () =>
    Effect.gen(function* () {
      const { store, worker, child, idle, park } = yield* office()
      yield* Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        const request = yield* park(kind, event)
        if (request) {
          expect(yield* ops.redriveParked(request)).toMatchObject({ outcome: "Queued" })
          yield* resolved(store, request)
        }
        expect(yield* idle).toEqual([])
        // Everything was taken once, and nothing was left behind.
        const calls = event?._tag === "Call" ? 1 : 0
        expect(yield* root(yield* child)).toMatchObject({ asked: calls })
        if (kind !== "Stop" && kind !== "ChildOutcome") {
          yield* send(Call.make({}))
          expect(yield* idle).toEqual([])
          expect(yield* root(parent)).toMatchObject({ heard: calls + 1 })
          yield* send(Leave.make({}))
        }
        expect(yield* idle).toEqual([])
        expect((yield* store.head(yield* child))?.status).toBe(
          kind === "ChildOutcome" ? "done" : "cancelled",
        )
      }).pipe(Effect.provide(worker, { local: true }))
    }).pipe(Effect.provide(storage())),
  )

it.effect("a child retry ends if the other machine no longer needs the work", () =>
  Effect.gen(function* () {
    const { store, worker, child, idle, park } = yield* office()
    yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      yield* park("ChildEmit", Call.make({}))
      yield* send(Leave.make({}))
      expect(yield* ops.listParked(clerk.name)).toEqual([])
      expect(yield* idle).toEqual([])
      expect((yield* store.head(yield* child))?.status).toBe("cancelled")
      expect(yield* root(parent)).toMatchObject({ heard: 0 })
    }).pipe(Effect.provide(worker, { local: true }))
  }).pipe(Effect.provide(storage())),
)

it.effect("a child retry ends if the other machine parks with the work", () =>
  Effect.gen(function* () {
    const { store, worker, idle, park } = yield* office()
    yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      yield* park("ChildEmit", Call.make({}))
      deaf = true
      const [incident] = yield* until(ops.listParked(parent.chartName), (rows) => rows.length > 0)
      expect(incident).toMatchObject({ target: parent, duties: [{ kind: "ChildEmit", state: "Failed" }] })
      deaf = false
      const next = { target: parent, expectedIncidentId: incident!.incidentId, requestId: "retry" }
      yield* ops.redriveParked(next)
      yield* resolved(store, next)
      expect(yield* idle).toEqual([])
      expect(yield* root(parent)).toMatchObject({ heard: 1 })
    }).pipe(Effect.provide(worker, { local: true }))
  }).pipe(Effect.provide(storage())),
)

it.effect("the next worker finishes a redrive that the last one had queued", () =>
  Effect.gen(function* () {
    const { store, fault, worker, child, idle, park } = yield* office()
    const request = yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      const request = (yield* park("Send", Call.make({})))!
      Object.assign(fault, { kind: "Send", passing: true })
      yield* ops.redriveParked(request)
      yield* TestClock.adjust(500)
      expect(yield* ops.disposition(parent, "retry")).toMatchObject({ outcome: "Queued" })
      return request
    }).pipe(Effect.provide(worker, { local: true }))
    fault.kind = undefined
    yield* Effect.gen(function* () {
      yield* resolved(store, request)
      expect(yield* idle).toEqual([])
      expect(yield* root(yield* child)).toMatchObject({ asked: 1 })
    }).pipe(Effect.provide(worker, { local: true }))
  }).pipe(Effect.provide(storage())),
)

const Tick = Schema.TaggedStruct("Tick", {})
const Rang = Schema.TaggedStruct("Rang", {})
const Swing = Activity.make("Swing", { success: Schema.Void, sends: [Tick] })
const bellRules = Rules.of<typeof Bell>()
class Bell extends State.Atomic<Bell>()("Bell") {
  static rules = bellRules(this, ({ invoke, on }) => [invoke(Swing), on(Swing.Done), on(Tick).emit(Rang)])
}
const bell = Statechart.make(Bell)

it.effect("a redrive can finish while a notification exhausts its own budget", () => {
  let swings = 0
  const rang = Deferred.makeUnsafe<void>()
  const worker = BrowserStatechartEngine.layer(
    bell.toLayer(
      {
        activities: {
          Swing: ({ send }) =>
            Effect.suspend(() =>
              ++swings === 1
                ? Effect.die(new Error("No rope"))
                : Effect.andThen(send(Tick.make({})), Deferred.await(rang)),
            ),
        },
        emits: {
          Rang: () =>
            Effect.andThen(Deferred.succeed(rang, undefined), Effect.die(new Error("Cannot ring"))),
        },
      },
      { redelivery: { maxAttempts: 1 } },
    ),
    { beforeReady: Effect.void },
  ).pipe(Layer.provide(storage()))
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* engine.start(bell.name, "one")
    const [first] = yield* until(ops.listParked(bell.name), (all) => all.length > 0)
    const { target, incidentId } = first!
    yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "retry" })
    const ended = yield* until(ops.disposition(target, "retry"), (d) => d?.outcome === "ReplayCommitted")
    expect(ended?.outcome).toBe("ReplayCommitted")
    expect(yield* ops.listParked(bell.name)).toEqual([])
    expect(swings).toBe(2)
  }).pipe(Effect.provide(worker))
})

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.eraseOnAcknowledged(Schema.String),
  Resource.consumeOnSuccess,
)
const Print = Activity.make("Print", { success: Schema.Struct({ page: Page.Output }) })
const pressRules = Rules.of<typeof Press>()
class Press extends State.Atomic<Press>()("Press") {
  static rules = pressRules(this, ({ invoke, on }) => [invoke(Print), on([Print.Done, Print.Error])])
}
const press = Statechart.make(Press)
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Atomic<Shop>()("Shop") {
  static rules = shopRules(this, ({ provide, spawn, on }) => [
    provide(Page),
    spawn(press),
    on(press.Defect),
  ])
}
const shop = Statechart.make(Shop)

it.effect("a retried Expiry reaches the other machine, and its sender works again", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const fault: Fault = { kind: "Expiry" }
    const settled: string[] = []
    const worker = BrowserStatechartEngine.layer(
      Layer.merge(
        press.toLayer({ activities: { Print: () => Effect.succeed({ page: "text" }) } }),
        shop.toLayer({ timers: { Ttl: () => "1 hour" } }),
      ).pipe(
        Layer.provide(
          Page.toLayer(
            Page.of({
              acquire: () => Effect.succeed("text"),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
              prepare: () => Effect.succeed("one"),
              abandon: () => Effect.void,
              settle: ({ _tag }) => Effect.sync(() => void settled.push(_tag)),
            }),
          ),
        ),
      ),
      { beforeReady: Effect.void },
    ).pipe(
      Layer.provide(
        Layer.succeed(IndexedDbStorageService, {
          ...failing(store, fault),
          // The worker also looks for what is due by itself. Here, only the saved work may do it.
          dueObligations: () => Effect.succeed([]),
        }),
      ),
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const owner = { chartName: shop.name, instanceId: "shop" }
      yield* engine.start(owner.chartName, owner.instanceId)
      const owed = store.listDuties(owner)
      yield* until(owed, (rows) => settled.length > 0 && !rows.length)
      yield* TestClock.adjust("1 hour")
      const [birth] = yield* births(store, owner)
      const target = { chartName: press.name, instanceId: birth!.instanceId }
      const pending = yield* until(store.listDuties(target), (rows) =>
        rows.some((d) => d.kind === "Expiry" && d.attempts > 0),
      )
      expect(pending.some((d) => d.kind === "Expiry" && d.attempts > 0)).toBe(true)
      expect(yield* ops.listParked(press.name)).toEqual([])
      fault.kind = undefined
      yield* until(owed, (rows) => settled.length > 1 && !rows.length)
      expect(settled).toEqual(["Publish", "Expire"])
      expect(yield* store.listDuties(target)).toEqual([])
    }).pipe(Effect.provide(worker))
  }).pipe(Effect.provide(storage())),
)

function storage() {
  return IndexedDbStorage.layer({ database: "redrive", namespace: "main", indexedDB: new IDBFactory() })
}

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

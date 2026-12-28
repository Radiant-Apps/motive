// Upgrade fixtures for databases where an older worker could park individual
// children. New workers only list roots. A previously issued request carrying
// the exact child incident must still clear its saved work across takeover.
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage, type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"
import { births } from "./family.js"

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Ask = Schema.TaggedStruct("Ask", {})
const Ring = Schema.TaggedStruct("Ring", {})
const Rang = Schema.TaggedStruct("Rang", {})
const Rest = Schema.TaggedStruct("Rest", {})
const Leave = Schema.TaggedStruct("Leave", {})
const Call = Schema.TaggedStruct("Call", {})
const Say = Schema.TaggedStruct("Say", {})
const Said = Schema.TaggedStruct("Said", {})
const Shut = Schema.TaggedStruct("Shut", {})
const Look = Activity.make("Look", { input: Schema.Struct({}), success: Schema.Void })
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk", { asked: zero, looked: zero }) {
  static states = States.make(() => [Serving, Home])
}
class Serving extends State.Atomic<Serving>()("Serving") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Look, () => ({})),
    on(Look.Done).update(Clerk, ({ target }) => ({ looked: target.looked + 1 })),
    on(Look.Error),
    on(Ask).update(Clerk, ({ target }) => ({ asked: target.asked + 1 })),
    on(Ring).emit(Rang),
    on(Leave, Home),
  ])
}
class Home extends State.Done<Home>()("Home") {}
const clerk = Statechart.make(Clerk, { accepts: [Ask, Ring, Leave] })

const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", { heard: zero, lost: zero }) {
  static states = States.make(() => [Busy, Idle, Gone])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ spawn, on }) => [
    spawn(clerk),
    on(Call).send(clerk.events.Ask),
    on(clerk.emits.Rang).update(Desk, ({ target }) => ({ heard: target.heard + 1 })),
    on(clerk.Defect).update(Desk, ({ target }) => ({ lost: target.lost + 1 })),
    on(clerk.Done),
    on(Say).emit(Said),
    on(Rest, Idle),
    on(Leave, Gone),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
class Gone extends State.Done<Gone>()("Gone") {}
const desk = Statechart.make(Desk, { accepts: [Call, Say, Rest, Leave] })

const hallRules = Rules.of<typeof Hall>()
class Hall extends State.Compound<Hall>()("Hall") {
  static states = States.make(() => [Staffed, Empty])
}
class Staffed extends State.Atomic<Staffed>()("Staffed") {
  static rules = hallRules(this, ({ spawn, on }) => [
    spawn(desk),
    on(Call).send(desk.events.Call),
    on(Say).emit(Said),
    on(Shut, Empty),
    on(desk.Done),
  ])
}
class Empty extends State.Atomic<Empty>()("Empty") {}
const hall = Statechart.make(Hall, { accepts: [Call, Say, Shut] })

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

/** Give a machine that must not move every chance to do so. One long adjustment is too few turns for IndexedDB. */
const settle = Effect.repeat(TestClock.adjust(100), { times: 60 })

const lost = (target: Target, operation: string, phase: "BeforeCommit" | "Unknown") =>
  new Engine.StorageError({ ...target, operation, phase, evidence: [] })

/** A desk with one clerk whose activity is running, and a hall above them if
 * asked for. The store cannot save a step that takes work named in `broken`,
 * and for work in `flaky` it asks the worker to try again. */
const office = (top: typeof desk | typeof hall = desk) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const told = yield* Deferred.make<void>()
    let looking = Deferred.makeUnsafe<void>()
    let looks = 0
    const requests = new Map<Target, Engine.ParkRequest>()
    const kinds = new Map<string, string>()
    const broken = new Set<string>()
    const flaky = new Set<string>()
    let forgetful = false
    let paused: readonly Target[] = []
    let unreadable: Target | undefined
    let race:
      | { readonly interrupt: Deferred.Deferred<void>; readonly step: Deferred.Deferred<void> }
      | undefined
    let around: (<A>(save: Effect.Effect<A, Engine.StorageError>) => typeof save) | undefined
    /** In a race, the interrupt has read its machine, but the step that takes the redriven work is saved first. */
    const second = <A>(save: Effect.Effect<A, Engine.StorageError>) =>
      around
        ? around(save)
        : race
          ? Deferred.succeed(race.interrupt, undefined).pipe(
              Effect.andThen(Deferred.await(race.step)),
              Effect.andThen(save),
            )
          : save
    const failing: DatabaseService = {
      ...store,
      head: (target) =>
        Effect.suspend(() =>
          target.instanceId === unreadable?.instanceId
            ? Effect.fail(
                new Engine.StorageError({ ...target, operation: "head", phase: "Read", evidence: [] }),
              )
            : store.head(target),
        ),
      claimDuties: (...args) =>
        Effect.suspend(() =>
          paused.some((target) => target.instanceId === args[0].instanceId)
            ? Effect.succeed([])
            : Effect.tap(store.claimDuties(...args), (rows) =>
                Effect.sync(() => {
                  for (const row of rows) kinds.set(row.id, row.chartName + " " + row.kind)
                }),
              ),
        ),
      commitStep: (input) => {
        const work = kinds.get(input.consumeDuty?.id ?? "") ?? ""
        if (broken.has(work)) return Effect.die(new Error("offline"))
        if (flaky.has(work)) return Effect.fail(lost(input.target, "commitStep", "BeforeCommit"))
        const save = store.commitStep(input)
        if (input.status === "interrupted") return second(save)
        return race && input.consumeDuty
          ? Deferred.await(race.interrupt).pipe(
              Effect.andThen(save),
              Effect.andThen(Deferred.succeed(race.step, undefined)),
              Effect.asVoid,
            )
          : save
      },
      setResolving: (...args) => {
        const save = store.setResolving(...args)
        if (forgetful) return Effect.andThen(save, Effect.fail(lost(args[0], "setResolving", "Unknown")))
        return args[5]?.interrupt ? second(save) : save
      },
    }
    const worker = BrowserStatechartEngine.layer(
      Layer.mergeAll(
        clerk.toLayer({
          activities: { Look: () => Effect.suspend(() => (looks++, Deferred.await(looking))) },
        }),
        desk.toLayer({
          // A redrive of this notification stays open until somebody has heard it.
          emits: { Said: () => Deferred.await(told) },
        }),
        hall.toLayer({ emits: { Said: () => Effect.void } }),
      ),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(Layer.succeed(IndexedDbStorageService, failing)))
    let scope = yield* Scope.make()
    yield* Effect.addFinalizer(() => Effect.suspend(() => Scope.close(scope, Exit.void)))
    let services = yield* Layer.buildWithScope(worker, scope)
    const engine = Effect.sync(() => Context.get(services, Engine.StatechartEngine))
    const ops = Effect.sync(() => Context.get(services, Engine.StatechartOps))
    const root = { chartName: top.name, instanceId: "top" }
    const machine = (chartName: string) =>
      until(births(store, root), (rows) => rows.some((b) => b.chartName === chartName)).pipe(
        Effect.map((rows): Target => {
          const { instanceId } = rows.find((b) => b.chartName === chartName)!
          return { chartName, instanceId }
        }),
      )
    yield* (yield* engine).start(root.chartName, root.instanceId)
    const parent = top === desk ? root : yield* machine(desk.name)
    const child = yield* machine(clerk.name)
    yield* until(store.head(child), (row) => row?.status === "running")
    yield* until(store.listDuties(child), (rows) => rows.some((duty) => duty.status === "delivering"))
    const send = (target: Target, event: { readonly _tag: string }) =>
      Effect.flatMap(engine, (e) => e.send(target.chartName, target.instanceId, event))
    const stop = (target: Target) =>
      Effect.flatMap(engine, (e) => e.interrupt(target.chartName, target.instanceId))
    const parked = (target: Target) => until(store.head(target), (row) => !!row?.incidentId)
    const request = (target: Target, requestId: string) =>
      Effect.map(store.parkIncidents(target.chartName), (records) => ({
        target,
        expectedIncidentId: records.find((r) => r.incident.instanceId === target.instanceId)!.incident
          .incidentId,
        requestId,
      }))
    /** What a worker saves when it cannot deliver this work. */
    const park = (target: Target, kind: string, claimed = false) =>
      Effect.gen(function* () {
        const grant = claimed ? (yield* store.head(target))! : yield* store.reserve(target)
        const job = (yield* claimed ? store.listDuties(target) : store.claimDuties(grant, 0)).find(
          (duty) => duty.kind === kind,
        )!
        const { id, source, seq, actionIndex, destination, attempts } = job
        const incidentId = "last " + kind
        yield* store.commitPark({
          target,
          epoch: grant.epoch,
          failedDuty: job,
          incident: {
            ...target,
            incidentId,
            seq: (yield* store.head(target))!.seq,
            occurredAt: 0,
            causeJson: "[]",
          },
          duties: [
            {
              ...target,
              incidentId,
              dutyId: id,
              seq,
              actionIndex,
              dutyJson: JSON.stringify({
                id,
                kind,
                source,
                owner: target,
                seq,
                actionIndex,
                destination,
                attempts,
                state: "Failed",
                delivery: job,
              }),
            },
          ],
        })
      })
    /** Each machine parks on the work that its event causes: the last worker could not deliver that. */
    const parkOn = <E = never>(
      owed: readonly (readonly [Target, { readonly _tag: string }, string])[],
      end?: Effect.Effect<unknown, E>,
    ) =>
      Effect.gen(function* () {
        paused = owed.map(([target]) => target)
        for (const [target, event] of owed) yield* send(target, event)
        if (end) {
          yield* end
          yield* until(store.head(parent), (row) => row?.status !== "running")
        }
        yield* Scope.close(scope, Exit.void)
        for (const [target, , kind] of owed) yield* park(target, kind)
        paused = []
        scope = yield* Scope.make()
        services = yield* Layer.buildWithScope(worker, scope)
      })
    const disposition = (target: Target, requestId = "retry") =>
      Effect.flatMap(ops, (o) => o.disposition(target, requestId))
    return {
      store,
      disposition,
      broken,
      flaky,
      /** The store saves a redrive, but its answer gets lost. */
      forget: Effect.sync(() => {
        forgetful = true
      }),
      /** Nothing takes the work of this machine until the next worker. */
      hold: (target: Target) =>
        Effect.sync(() => {
          paused = [...paused, target]
        }),
      /** How often each saved piece of work has been tried. */
      tries: (target: Target) =>
        Effect.map(store.listDuties(target), (rows) =>
          Object.fromEntries(rows.map((duty) => [duty.kind, duty.attempts])),
        ),
      root,
      parent,
      child,
      send,
      stop,
      parked,
      states: (target: Target) =>
        Effect.flatMap(engine, (e) =>
          Effect.map(e.snapshot(target.chartName, target.instanceId), (s) => s.states[0]),
        ),
      parkOn,
      /** The desk's call waits for the clerk, and the clerk's ring for the desk. */
      parkBoth: parkOn([
        [child, Ring.make({}), "ChildEmit"],
        [parent, Call.make({}), "Send"],
      ]),
      /** The child cannot save the end of its activity. */
      parkChild: Effect.gen(function* () {
        yield* park(child, "Activity", true)
        expect(yield* (yield* ops).listParked(child.chartName)).toEqual([])
        yield* Deferred.succeed(looking, undefined)
        looking = Deferred.makeUnsafe()
      }),
      /** The end of the activity that the child runs now, and how often it has begun. */
      look: Effect.suspend(() => Deferred.succeed(looking, undefined)),
      looks: (times: number) =>
        until(
          Effect.sync(() => looks),
          (n) => n === times,
        ),
      tell: Deferred.succeed(told, undefined),
      /** The store cannot read this machine, or can read all of them again. */
      unreadable: (target?: Target) =>
        Effect.sync(() => {
          unreadable = target
        }),
      /** What happens around the save of an interrupt. */
      around: (wrap: typeof around) =>
        Effect.sync(() => {
          around = wrap
        }),
      race: Effect.sync(() => {
        race = { interrupt: Deferred.makeUnsafe(), step: Deferred.makeUnsafe() }
      }),
      redrive: (target: Target) =>
        Effect.gen(function* () {
          const asked = requests.get(target) ?? (yield* request(target, "retry"))
          requests.set(target, asked)
          const answer = yield* (yield* ops).redriveParked(asked)
          yield* TestClock.adjust(500)
          return answer
        }),
      interrupt: (target: Target) =>
        Effect.gen(function* () {
          return yield* (yield* ops).interruptParked(yield* request(target, "interrupt"))
        }),
      answer: (target: Target) => until(disposition(target), (d) => d?.outcome !== "Queued"),
      works: (target: Target) =>
        Effect.map(store.head(target), (row) =>
          expect(row).toMatchObject({ incidentId: null, resolving: null }),
        ),
      idle: until(
        Effect.map(Effect.forEach([root, parent, child], store.listDuties), (all) => all.flat()),
        (rows) => !rows.length,
      ),
    }
  })
type Office = Effect.Success<ReturnType<typeof office>>
const storage = () =>
  IndexedDbStorage.layer({ database: "redrive", namespace: "main", indexedDB: new IDBFactory() })

for (const first of ["parent", "child"])
  it.effect(`redrives of a parked parent and its parked child free both, the ${first} first`, () =>
    Effect.gen(function* () {
      const { broken, parent, child, parkChild, ...o } = yield* office()
      // The desk cannot hand its call to the clerk. Then the clerk cannot save the end of its own activity.
      broken.add("Desk Send")
      yield* o.send(parent, Call.make({}))
      yield* o.parked(parent)
      yield* parkChild
      broken.clear()
      for (const target of first === "parent" ? [parent, child] : [child, parent]) yield* o.redrive(target)
      yield* o.look
      for (const target of [parent, child]) {
        expect(yield* o.answer(target)).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
        yield* o.works(target)
      }
      expect(yield* o.states(child)).toMatchObject({ asked: 1, looked: 1 })
    }).pipe(Effect.provide(storage())),
  )

for (const ended of ["parent", "child"] as const)
  it.effect(`an interrupt of the ${ended} frees two machines parked on work for each other`, () =>
    Effect.gen(function* () {
      const { parent, child, ...o } = yield* office()
      yield* o.parkBoth
      // Below a parked parent without a redrive, even an operator has to wait.
      expect(yield* Effect.flip(o.interrupt(child))).toEqual(
        new Engine.InstanceParked({ ...parent, incidentId: "last Send" }),
      )
      for (const target of [parent, child])
        expect(yield* o.redrive(target)).toMatchObject({ outcome: "Queued" })
      yield* settle
      for (const target of [parent, child])
        expect(yield* o.disposition(target)).toMatchObject({ outcome: "Queued" })

      const [target, other] = ended === "parent" ? [parent, child] : [child, parent]
      expect(yield* o.interrupt(target)).toMatchObject({ outcome: "Interrupted", pending: [] })
      // The answer to the redrive that this replaced, also if the operator asks again.
      expect(yield* o.redrive(target)).toMatchObject({ outcome: "Superseded", pending: [] })
      expect(yield* o.answer(other)).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
      expect(yield* o.idle).toEqual([])
      for (const who of [parent, child]) yield* o.works(who)
      const heads = yield* Effect.forEach([parent, child], o.store.head)
      expect(heads.map((head) => head?.status)).toEqual(
        ended === "parent" ? ["interrupted", "cancelled"] : ["running", "interrupted"],
      )
    }).pipe(Effect.provide(storage())),
  )

it.effect("an interrupt stops a redrive that is already running its activity", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkChild
    yield* o.redrive(child)
    expect(yield* o.looks(2)).toBe(2)
    expect(yield* o.interrupt(child)).toMatchObject({ outcome: "Interrupted", pending: [] })
    expect(yield* o.disposition(child)).toMatchObject({ outcome: "Superseded", pending: [] })
    yield* o.look
    expect(yield* o.idle).toEqual([])
    yield* o.works(child)
    expect(yield* o.states(child)).toMatchObject({ looked: 0 })
    expect(yield* o.states(parent)).toMatchObject({ lost: 1 })
  }).pipe(Effect.provide(storage())),
)

it.effect(
  "an interrupt of an ended machine replaces its redrive and still sends its last notification",
  () =>
    Effect.gen(function* () {
      const { parent, ...o } = yield* office()
      yield* o.parkOn([[parent, Say.make({}), "Emit"]], o.send(parent, Leave.make({})))
      yield* o.redrive(parent)
      expect(yield* o.interrupt(parent)).toMatchObject({ outcome: "Interrupted", pending: [] })
      expect(yield* o.disposition(parent)).toMatchObject({ outcome: "Superseded", pending: [] })
      expect(yield* o.store.head(parent)).toMatchObject({
        status: "done",
        incidentId: null,
        resolving: null,
      })
      yield* o.tell
      expect(yield* o.idle).toEqual([])
      yield* o.works(parent)
    }).pipe(Effect.provide(storage())),
)

for (const [name, event, kind, status] of [
  ["a running", Ring.make({}), "ChildEmit", "running"],
  ["an ended", Leave.make({}), "ChildOutcome", "done"],
] as const)
  it.effect(`an interrupt of ${name} child is a conflict if its redrive ends at that moment`, () =>
    Effect.gen(function* () {
      const { child, ...o } = yield* office()
      yield* o.parkOn([[child, event, kind]])
      yield* o.race
      yield* o.redrive(child)
      const error = yield* Effect.flip(o.interrupt(child))
      expect(error).toEqual(new Engine.ParkIncidentConflict({ ...child, expected: "last " + kind }))
      expect(yield* o.disposition(child)).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
      expect(yield* o.store.head(child)).toMatchObject({ status, incidentId: null, resolving: null })
      expect(yield* o.disposition(child, "interrupt")).toBeUndefined()
    }).pipe(Effect.provide(storage())),
  )

it.effect("an interrupt that fails while its incident is open does not call it a conflict", () =>
  Effect.gen(function* () {
    const { child, ...o } = yield* office()
    yield* o.parkOn([[child, Leave.make({}), "ChildOutcome"]])
    // Another worker has taken the ended machine over, which only the save can tell.
    yield* o.around((save) => Effect.andThen(o.store.reserve(child), save))
    expect(yield* Effect.flip(o.interrupt(child))).toMatchObject({ _tag: "StepDefect" })
    expect(yield* o.store.head(child)).toMatchObject({ incidentId: "last ChildOutcome" })
  }).pipe(Effect.provide(storage())),
)

it.effect(
  "an interrupt whose answer from the store was lost does not call its own success a conflict",
  () =>
    Effect.gen(function* () {
      const { child, ...o } = yield* office()
      yield* o.parkChild
      const lost = new Engine.StorageError({
        ...child,
        operation: "commitStep",
        phase: "Unknown",
        evidence: [],
      })
      yield* o.around((save) => Effect.andThen(save, Effect.fail(lost)))
      expect(yield* Effect.flip(o.interrupt(child))).toEqual(lost)
      expect(yield* o.disposition(child, "interrupt")).toMatchObject({ outcome: "Interrupted" })
    }).pipe(Effect.provide(storage())),
)

it.effect("an operator can interrupt a child although its parent's redrive waits for it", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkBoth
    yield* o.redrive(parent)
    expect(yield* o.interrupt(child)).toMatchObject({ outcome: "Interrupted" })
    expect(yield* o.answer(parent)).toMatchObject({ outcome: "ReplayCommitted" })
    expect(yield* o.idle).toEqual([])
    expect(yield* o.states(parent)).toMatchObject({ heard: 1, lost: 1 })
  }).pipe(Effect.provide(storage())),
)

it.effect("an interrupt that the store refuses for another reason keeps its error", () =>
  Effect.gen(function* () {
    const { child, ...o } = yield* office()
    yield* o.parkChild
    const closed = new Engine.StorageError({
      ...child,
      operation: "OwnershipFenceClosed",
      phase: "BeforeCommit",
      evidence: [],
    })
    yield* o.around(() => Effect.fail(closed))
    expect(yield* Effect.flip(o.interrupt(child))).toEqual(closed)
  }).pipe(Effect.provide(storage())),
)

it.effect("an interrupt below a parked parent stays uncertain if the store may have saved it", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkChild
    yield* o.parkOn([[parent, Say.make({}), "Emit"]])
    yield* o.redrive(parent)
    const uncertain = new Engine.StorageError({
      ...child,
      operation: "OwnershipFenceClosed",
      phase: "Unknown",
      evidence: [],
    })
    yield* o.around((save) => Effect.andThen(save, Effect.fail(uncertain)))
    expect(yield* Effect.flip(o.interrupt(child))).toEqual(uncertain)
    expect(yield* o.disposition(child, "interrupt")).toMatchObject({ outcome: "Interrupted" })
  }).pipe(Effect.provide(storage())),
)

it.effect("a parked machine that cannot be read does not replace the store's refusal", () =>
  Effect.gen(function* () {
    const { root, parent, child, ...o } = yield* office(hall)
    yield* o.parkChild
    yield* o.parkOn([[parent, Say.make({}), "Emit"]])
    const closed = { ...child, _tag: "StorageError", operation: "OwnershipFenceClosed" }
    for (const target of [parent, root]) {
      yield* o.around((save) => Effect.tapError(save, () => o.unreadable(target)))
      expect(yield* Effect.flip(o.interrupt(child))).toMatchObject(closed)
      yield* o.unreadable()
    }
    yield* o.around((save) => save)
    expect(yield* Effect.flip(o.interrupt(child))).toMatchObject({ _tag: "InstanceParked", ...parent })
  }).pipe(Effect.provide(storage())),
)

it.effect("a redriven child still waits for a parked ancestor that nobody has redriven", () =>
  Effect.gen(function* () {
    const { root, parent, child, ...o } = yield* office(hall)
    yield* o.parkChild
    yield* o.parkOn([
      [parent, Call.make({}), "Send"],
      [root, Call.make({}), "Send"],
    ])
    const before = yield* Effect.forEach([child, parent], o.tries)
    for (const target of [child, parent]) yield* o.redrive(target)
    yield* settle
    for (const target of [child, parent])
      expect(yield* o.disposition(target)).toMatchObject({ outcome: "Queued" })
    expect(yield* Effect.forEach([child, parent], o.tries)).toEqual(before)
    expect((yield* o.store.head(child))?.seq).toBe(1)
    yield* o.redrive(root)
    yield* o.look
    for (const target of [root, parent, child])
      expect(yield* o.answer(target)).toMatchObject({ outcome: "ReplayCommitted" })
    expect(yield* o.idle).toEqual([])
    expect(yield* o.states(child)).toMatchObject({ asked: 2, looked: 1 })
  }).pipe(Effect.provide(storage())),
)

// A parked machine has the status "parked" even if it had ended before. The link to its child is closed then.
for (const [status, top, end] of [
  ["done", desk, (o: Office) => o.send(o.parent, Leave.make({}))],
  ["interrupted", desk, (o: Office) => o.stop(o.parent)],
  ["cancelled", hall, (o: Office) => o.send(o.root, Shut.make({}))],
] as const)
  it.effect(`a redriven child ends without its activity under a parent that is ${status}`, () =>
    Effect.gen(function* () {
      const o = yield* office(top)
      const { parent, child, store } = o
      yield* o.parkChild
      yield* o.parkOn([[parent, Say.make({}), "Emit"]], end(o))
      const own = JSON.parse((yield* store.head(parent))!.headJson).status
      expect(own.toLowerCase()).toBe(status)
      expect(yield* o.redrive(parent)).toMatchObject({ outcome: "Queued" })
      expect(yield* store.head(parent)).toMatchObject({ status: "parked", resolving: "retry" })
      const before = yield* store.head(child)
      expect(before).toMatchObject({ status: "parked" })
      yield* o.redrive(child)
      yield* o.look
      yield* settle
      // The one step is the Stop of its parent. No incident of the parent holds it back.
      expect(yield* store.head(child)).toMatchObject({ status: "cancelled", seq: before!.seq + 1 })
      expect(yield* store.head(parent)).toMatchObject({ status: "parked", resolving: "retry" })
    }).pipe(Effect.provide(storage())),
  )

it.effect("a redriven child does not wait for a parked parent that has left", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkChild
    yield* o.parkOn([[parent, Say.make({}), "Emit"]], o.send(parent, Leave.make({})))
    yield* o.redrive(child)
    expect(yield* o.answer(child)).toMatchObject({ outcome: "ReplayCommitted" })
    expect(yield* o.store.head(parent)).toMatchObject({ status: "parked", resolving: null })
  }).pipe(Effect.provide(storage())),
)

it.effect("a message for a parked machine is not tried again before that machine is resolved", () =>
  Effect.gen(function* () {
    const { parent, child, flaky, ...o } = yield* office()
    flaky.add("Clerk ChildEmit")
    yield* o.send(child, Ring.make({}))
    yield* until(o.tries(child), ({ ChildEmit }) => ChildEmit! > 1)
    yield* o.parkOn([[parent, Call.make({}), "Send"]])
    flaky.clear()
    const before = yield* o.tries(child)
    yield* settle
    expect(yield* o.tries(child)).toEqual(before)
    yield* o.redrive(parent)
    yield* o.look
    expect(yield* o.idle).toEqual([])
    expect(yield* o.states(parent)).toMatchObject({ heard: 1 })
  }).pipe(Effect.provide(storage())),
)

it.effect("work for a parked machine is not tried again when its sender has other work", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkChild
    yield* o.send(parent, Call.make({}))
    yield* until(o.tries(parent), ({ Send }) => Send! > 0)
    yield* settle
    const { Send } = yield* o.tries(parent)
    yield* o.tell
    for (let i = 0; i < 3; i++) {
      yield* o.send(parent, Say.make({}))
      expect(yield* until(o.tries(parent), (all) => !("Emit" in all))).toEqual({ Send })
    }
    yield* o.redrive(child)
    yield* o.look
    expect(yield* o.idle).toEqual([])
    expect(yield* o.states(child)).toMatchObject({ asked: 1 })
  }).pipe(Effect.provide(storage())),
)

it.effect("a Stop for a parked child is not tried again while its parent is parked too", () =>
  Effect.gen(function* () {
    const { parent, child, store, ...o } = yield* office()
    yield* o.parkChild
    yield* o.parkOn([[parent, Say.make({}), "Emit"]], o.send(parent, Leave.make({})))
    yield* settle
    const before = yield* o.tries(parent)
    expect(before).toHaveProperty("Stop")
    yield* settle
    expect(yield* o.tries(parent)).toEqual(before)
    yield* o.interrupt(child)
    expect(yield* until(o.tries(parent), (all) => !("Stop" in all))).not.toHaveProperty("Stop")
    expect(yield* store.head(child)).toMatchObject({ status: "cancelled" })
    expect(yield* store.head(parent)).toMatchObject({ status: "parked", resolving: null })
  }).pipe(Effect.provide(storage())),
)

it.effect("the next worker finishes a notification and a stop below a parked machine", () =>
  Effect.gen(function* () {
    const { root, parent, child, flaky, ...o } = yield* office(hall)
    flaky.add("Desk Stop")
    yield* o.send(parent, Say.make({}))
    yield* o.send(parent, Rest.make({}))
    yield* until(o.tries(parent), ({ Emit, Stop }) => Emit === 1 && Stop! > 1)
    yield* o.parkOn([[root, Say.make({}), "Emit"]])
    flaky.clear()
    yield* o.tell
    yield* until(o.store.head(child), (row) => row?.status === "cancelled")
    expect(yield* o.store.head(child)).toMatchObject({ status: "cancelled" })
    expect(yield* until(o.tries(parent), (all) => !("Emit" in all))).not.toHaveProperty("Emit")
    expect(yield* o.store.head(root)).toMatchObject({ status: "parked", resolving: null })
  }).pipe(Effect.provide(storage())),
)

it.effect("work below a parked machine goes on although the answer to its redrive was lost", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkOn([[parent, Call.make({}), "Send"]])
    yield* settle
    yield* o.forget
    expect(yield* Effect.flip(o.redrive(parent))).toMatchObject({ phase: "Unknown" })
    expect(yield* o.answer(parent)).toMatchObject({ outcome: "ReplayCommitted" })
    yield* o.look
    expect(yield* o.idle).toEqual([])
    expect(yield* o.states(child)).toMatchObject({ asked: 1, looked: 1 })
  }).pipe(Effect.provide(storage())),
)

it.effect("a child whose parent has left ends although the answer to its last redrive was lost", () =>
  Effect.gen(function* () {
    const { parent, child, ...o } = yield* office()
    yield* o.parkChild
    yield* o.redrive(child)
    expect(yield* o.looks(2)).toBe(2)
    // The child cannot take the Stop while its redrive is open.
    yield* o.send(parent, Rest.make({}))
    yield* settle
    yield* o.forget
    yield* o.look
    expect(yield* o.idle).toEqual([])
    expect(yield* o.disposition(child)).toMatchObject({ outcome: "ReplayCommitted" })
    expect(yield* o.store.head(child)).toMatchObject({ status: "cancelled" })
  }).pipe(Effect.provide(storage())),
)

it.effect("a redrive ends at once if the parent has ended, whoever is parked above it", () =>
  Effect.gen(function* () {
    const { root, parent, child, ...o } = yield* office(hall)
    // The hall parks before it hears that the desk has ended. The clerk's ring for the desk is still stored.
    yield* o.parkOn(
      [
        [child, Ring.make({}), "ChildEmit"],
        [root, Say.make({}), "Emit"],
      ],
      Effect.andThen(o.hold(parent), o.send(parent, Leave.make({}))),
    )
    expect(yield* o.store.ownership(parent)).toMatchObject({ open: true })
    yield* o.redrive(child)
    expect(yield* o.answer(child)).toMatchObject({ outcome: "ReplayCommitted" })
    expect(yield* o.store.head(root)).toMatchObject({ status: "parked", resolving: null })
  }).pipe(Effect.provide(storage())),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

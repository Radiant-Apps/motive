// The browser stores the event of a send with `{ discard: true }` and returns. These tests follow such
// events when the worker ends, a save fails, a decision fails, or their machine cannot take them.
import { expect, it } from "@effect/vitest"
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  References,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, type Target } from "../src/index.js"
import { IndexedDbStorage, IndexedDbStorageService, type StepCommitInput } from "../src/internal.js"
import { births } from "./family.js"

const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
const Hold = Schema.TaggedStruct("Hold", {})
const Close = Schema.TaggedStruct("Close", {})
const Pass = Schema.TaggedStruct("Pass", { n: Schema.Int })
const Trip = Schema.TaggedStruct("Trip", {})
let reading: Effect.Effect<void> = Effect.void
/** To read this event takes an Effect of the app. */
const Reading = Schema.TaggedStruct("Reading", {
  n: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int, {
      decode: SchemaGetter.transformEffect((n: number) =>
        Effect.as(
          Effect.suspend(() => reading),
          n,
        ),
      ),
      encode: SchemaGetter.transform((n: number) => n),
    }),
  ),
})
const Maybe = Schema.TaggedStruct("Maybe", { title: Schema.UndefinedOr(Schema.String) })
const Slow = Timer.relative("Slow")
const Soon = Timer.relative("Soon")
const notes = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))

const pageRules = Rules.of<typeof Page>()
class Page extends State.Compound<Page>()("Page", { notes }) {
  static states = States.make(() => [Open, Waiting, Held, Closed])
  static rules = pageRules(this, ({ on }) => [
    on(Note).update(Page, ({ event, target }) => {
      if (event.n < 0) throw new Error("Cannot read this")
      return { notes: [...target.notes, event.n] }
    }),
    on(Close, Closed),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = pageRules(this, ({ on }) => [on(Hold, Held), on(Trip, Waiting)])
}
/** The next step belongs to a timer, so the page parks if it fails. */
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = pageRules(this, ({ arm, on }) => [arm(Soon), on(Soon.Done, Held)])
}
class Held extends State.Atomic<Held>()("Held") {
  static rules = pageRules(this, ({ arm, on }) => [arm(Slow), on(Slow.Done)])
}
class Closed extends State.Done<Closed>()("Closed") {}
const page = Statechart.make(Page, { accepts: [Note, Hold, Trip, Close] })

const bookRules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", { title: Schema.String }) {
  static rules = bookRules(this, ({ on, spawn }) => [
    spawn(page),
    on([page.Done, page.Defect]),
    on(Pass).send(page.events.Note, ({ event }) => ({ n: event.n })),
  ])
}
const book = Statechart.make(Book, {
  input: Schema.Struct({ title: Schema.String }),
  init: ({ input }) => [new Book(input)],
  accepts: [Pass],
})

const Paper = Resource.make("Paper", { key: Schema.String, resource: Schema.String })
const Errand = Activity.make("Errand", { success: Schema.Struct({ paper: Paper.Output }) })
class Shop extends State.Compound<Shop>()("Shop", { notes }) {
  static states = States.make(() => [Away, Back])
  static rules = Rules.of<typeof Shop>()(this, ({ provide, on }) => [
    provide(Paper),
    on([Note, Reading]).update(Shop, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
    on(Maybe),
  ])
}
class Away extends State.Atomic<Away>()("Away") {
  static rules = Rules.of<typeof Shop>()(this, ({ invoke, on }) => [
    invoke(Errand),
    on(Errand.Done, Back),
    on(Errand.Error),
  ])
}
class Back extends State.Atomic<Back>()("Back") {}
const shop = Statechart.make(Shop, { accepts: [Note, Reading, Maybe] })
let errand: Effect.Effect<void> = Effect.void
const published: string[] = []
const papers = Paper.toLayer(
  Paper.of({
    acquire: () => Effect.succeed("text"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    prepare: () => Effect.succeed("paper"),
    abandon: () => Effect.void,
    settle: ({ _tag }) => Effect.sync(() => void published.push(_tag)),
  }),
)

/** What a page does in the step that is slow. */
let slow: Effect.Effect<void> = Effect.void
let soon = 0
const charts = Layer.mergeAll(
  shop
    .toLayer({
      activities: {
        Errand: () =>
          Effect.as(
            Effect.suspend(() => errand),
            { paper: "text" },
          ),
      },
    })
    .pipe(Layer.provide(papers)),
  page.toLayer({ timers: { Slow: () => Effect.as(slow, "1 hour"), Soon: () => soon } }),
  book.toLayer(),
)
const at = (instanceId: string): Target => ({ chartName: page.name, instanceId })
const note = (n: number) => Note.make({ n })
const offline = (target: Target, operation: string, phase: Engine.StorageError["phase"]) =>
  Effect.fail(new Engine.StorageError({ ...target, operation, phase, evidence: [] }))
/** What the saves of this event do. The others work. */
const savesOf =
  (n: number, save: (input: StepCommitInput) => ReturnType<DatabaseService["commitStep"]>) =>
  ({ commitStep }: DatabaseService): Partial<DatabaseService> => ({
    commitStep: (input) =>
      input.consumeEvent !== undefined && input.step.eventJson.includes('"n":' + n + "}")
        ? save(input)
        : commitStep(input),
  })

/** One database, and the workers that open it one after another. */
const shelf = Effect.gen(function* () {
  slow = Effect.void
  soon = 0
  const scope = yield* Effect.scope
  const store = yield* IndexedDbStorage.make({
    database: "accepted",
    namespace: "main",
    indexedDB: new IDBFactory(),
  })
  const logs: unknown[] = []
  /** Where each of them comes from. */
  const places: unknown[] = []
  const logger = Logger.make(({ message, cause, fiber }) => {
    logs.push([message, Cause.pretty(cause)])
    places.push(fiber.getRef(References.CurrentLogAnnotations))
  })
  const worker = (over: Partial<DatabaseService> = {}) =>
    Effect.gen(function* () {
      const own = yield* Scope.fork(scope)
      const context = yield* BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void }).pipe(
        Layer.provide(Layer.succeed(IndexedDbStorageService, { ...store, ...over })),
        Layer.provideMerge(Logger.layer([logger])),
        Layer.buildWithScope(own),
      )
      const { engine, ops } = yield* Effect.provideContext(
        Effect.all({ engine: Engine.StatechartEngine, ops: Engine.StatechartOps }),
        context,
      )
      return {
        engine,
        ops,
        start: (who: Target) => engine.start(who.chartName, who.instanceId),
        startBook: (id: string) =>
          engine.start(book.name, id, { _tag: "Input", input: { title: "A book" } }),
        post: (who: Target, event: unknown, messageId?: string) =>
          engine.send(who.chartName, who.instanceId, event, {
            discard: true,
            ...(messageId !== undefined && { messageId }),
          }),
        send: (who: Target, event: unknown, messageId?: string) =>
          engine.send(
            who.chartName,
            who.instanceId,
            event,
            messageId === undefined ? undefined : { messageId },
          ),
        notes: (who: Target) =>
          Effect.map(
            engine.snapshot(who.chartName, who.instanceId),
            ({ states }) => (states[0] as Page).notes,
          ),
        end: Scope.close(own, Exit.void),
      }
    })
  /** The next slow step waits here, and then does this. */
  const hold = (last: Effect.Effect<void> = Effect.void) => {
    const begun = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    slow = Deferred.succeed(begun, undefined).pipe(Effect.andThen(Deferred.await(go)), Effect.andThen(last))
    return { begun: Deferred.await(begun), end: Deferred.succeed(go, undefined) }
  }
  const settled = (who: Target) => until(store.acceptedEvents(who), (rows) => !rows.length)
  return { store, logs, places, worker, hold, settled }
})
function until<A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    let value = yield* read
    while (!done(value)) {
      yield* Effect.sleep("5 millis")
      value = yield* read
    }
    return value
  }).pipe(Effect.timeout("5 seconds"))
}

it.live("the next worker applies what the last one accepted, once and in order", () =>
  Effect.gen(function* () {
    const { store, worker, hold, settled } = yield* shelf
    const first = yield* worker()
    const [one, fresh] = [at("one"), at("fresh")]
    yield* first.start(one)
    const step = hold()
    const lost = yield* Effect.forkChild(Effect.exit(first.send(one, Hold.make({}))))
    yield* step.begun
    for (const n of [1, 2, 3]) yield* first.post(one, note(n))
    yield* first.end
    yield* Fiber.interrupt(lost)
    expect(yield* store.acceptedEvents(one)).toMatchObject([
      { seq: 1, actionIndex: 1_000_000_001, kind: "Send", source: "Held", status: "pending" },
      { seq: 1, actionIndex: 1_000_000_002 },
      { seq: 1, actionIndex: 1_000_000_003 },
    ])

    slow = Effect.void
    const second = yield* worker()
    expect(yield* second.send(one, note(4))).toMatchObject({ outcome: "Handled" })
    expect(yield* second.notes(one)).toEqual([1, 2, 3, 4])
    // An event can start a machine that needs no input. No other work wakes the worker by now.
    yield* Effect.sleep("100 millis")
    yield* second.post(fresh, note(5))
    yield* settled(fresh)
    expect(yield* second.notes(fresh)).toEqual([5])
  }).pipe(Effect.scoped),
)

it.live("an event that nobody follows is found by the next worker", () =>
  Effect.gen(function* () {
    const { worker, hold, settled } = yield* shelf
    const first = yield* worker()
    const one = at("one")
    yield* first.start(one)
    const step = hold()
    const lost = yield* Effect.forkChild(Effect.exit(first.send(one, Hold.make({}))))
    yield* step.begun
    for (let n = 1; n <= 20; n++) yield* first.post(one, note(n))
    yield* first.end
    yield* Fiber.interrupt(lost)
    slow = Effect.void
    const second = yield* worker()
    yield* settled(one)
    expect(yield* second.notes(one)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  }).pipe(Effect.scoped),
)

it.live("a key is applied once, and what the machine already knows is answered at once", () =>
  Effect.gen(function* () {
    const { logs, worker, hold, settled } = yield* shelf
    const { start, post, send, notes } = yield* worker()
    const one = at("one")
    yield* start(one)
    yield* send(one, note(1), "a")
    const step = hold()
    const holding = yield* Effect.forkChild(send(one, Hold.make({})))
    yield* step.begun
    yield* post(one, note(1), "a")
    expect(yield* Effect.flip(post(one, note(9), "a"))).toMatchObject({ _tag: "Conflict", key: "a" })
    yield* post(one, note(2), "private-123456")
    yield* post(one, note(2), "private-123456")
    // Nobody can be told about this one any more.
    yield* post(one, note(3), "private-123456")
    yield* post(one, note(4))
    yield* step.end
    yield* Fiber.join(holding)
    yield* settled(one)
    expect(yield* notes(one)).toEqual([1, 2, 4])
    expect(logs).toHaveLength(1)
    expect(JSON.stringify(logs)).toMatch(/Dropped an accepted command.*Conflict/)
    // A key can be private.
    expect(JSON.stringify(logs)).not.toContain("private-123456")
  }).pipe(Effect.scoped),
)

it.live("an event whose decision fails is dropped, and the ones after it are applied", () =>
  Effect.gen(function* () {
    const { logs, worker, settled } = yield* shelf
    const { ops, start, post, notes } = yield* worker()
    const one = at("one")
    yield* start(one)
    for (const n of [1, -1, 2]) yield* post(one, note(n))
    yield* settled(one)
    expect(yield* notes(one)).toEqual([1, 2])
    expect(yield* ops.listParked(page.name)).toEqual([])
    expect(JSON.stringify(logs)).toMatch(/Dropped an accepted command.*Cannot read this/)
  }).pipe(Effect.scoped),
)

it.live("a machine that has ended or has no input takes no event", () =>
  Effect.gen(function* () {
    const { store, logs, worker, settled } = yield* shelf
    const { start, post, send } = yield* worker()
    const [one, two] = [at("one"), at("two")]
    for (const who of [one, two]) yield* start(who)
    yield* send(one, Close.make({}))
    expect(yield* Effect.flip(post(one, note(1)))).toEqual(
      new Engine.InstanceEnded({ ...one, status: "done" }),
    )
    // The first ends the machine, and the second has nowhere to go.
    for (const event of [Close.make({}), note(1)]) yield* Effect.ignore(post(two, event))
    yield* settled(two)
    const unborn = { chartName: book.name, instanceId: "unborn" }
    expect(yield* Effect.flip(post(unborn, Pass.make({ n: 1 })))).toEqual(
      new Engine.InstanceNotStarted(unborn),
    )
    expect(yield* store.listDuties(unborn)).toEqual([])
    expect(yield* Effect.flip(post(two, { _tag: "Note", n: "one" }))).toMatchObject({
      _tag: "MalformedEvent",
    })
    expect(logs).toEqual([])
  }).pipe(Effect.scoped),
)

it.live("a later command does not pass an event that cannot be saved yet", () =>
  Effect.gen(function* () {
    const { store, logs, worker, settled } = yield* shelf
    let broken = false
    const { engine, start, post, send, notes } = yield* worker(
      savesOf(1, (input) =>
        broken ? offline(input.target, "commitStep", "Unknown") : store.commitStep(input),
      )(store),
    )
    const one = at("one")
    yield* start(one)
    broken = true
    yield* post(one, note(1))
    // None of these has run, so the caller may safely try again.
    for (const refused of [
      Effect.flip(send(one, note(2))),
      Effect.flip(start(one)),
      Effect.flip(engine.interrupt(one.chartName, one.instanceId)),
    ])
      expect(yield* refused).toMatchObject({ _tag: "StorageError", phase: "BeforeCommit" })
    expect(yield* notes(one)).toEqual([])
    broken = false
    // Nothing else happens here. The worker tries again by itself.
    yield* settled(one)
    yield* send(one, note(2))
    yield* engine.interrupt(one.chartName, one.instanceId)
    expect(yield* notes(one)).toEqual([1, 2])
    expect(JSON.stringify(logs)).toContain("Cannot apply accepted events")
    expect(JSON.stringify(logs)).not.toContain("Dropped")
  }).pipe(Effect.scoped),
)

it.live("a due timer and a message of the parent are not tried more often than the event before them", () =>
  Effect.gen(function* () {
    const { store, worker, settled } = yield* shelf
    let broken = false
    let tries = 0
    const claims = { Timer: 0, Send: 0 }
    const { startBook, post, send, notes } = yield* worker({
      ...savesOf(1, (input) => {
        if (!broken) return store.commitStep(input)
        tries++
        return offline(input.target, "commitStep", "BeforeCommit")
      })(store),
      claimDuties: (...args) =>
        Effect.tap(store.claimDuties(...args), (rows) =>
          Effect.sync(() => {
            for (const { kind } of rows) if (kind === "Timer" || kind === "Send") claims[kind]++
          }),
        ),
    })
    const parent = { chartName: book.name, instanceId: "book" }
    yield* startBook("book")
    const [birth] = yield* until(births(store, parent), (all) => all.length > 0)
    const child = at(birth!.instanceId)
    yield* until(store.head(child), (row) => row?.status === "running")
    soon = 100
    yield* send(child, Trip.make({}))
    broken = true
    yield* post(child, note(1))
    yield* send(parent, Pass.make({ n: 2 }))
    yield* Effect.sleep("2 seconds")
    // Each of them can fail once before it waits, and once more each time the event is tried.
    expect(tries).toBeGreaterThan(1)
    expect(claims.Timer).toBeLessThanOrEqual(tries + 1)
    expect(claims.Send).toBeLessThanOrEqual(tries + 1)
    broken = false
    yield* settled(child)
    // Both follow without a long pause.
    yield* until(store.listDuties(child), (rows) =>
      rows.every(({ kind }) => kind !== "Timer" || rows.length === 1),
    )
    expect(yield* until(notes(child), (all) => all.length > 1)).toEqual([1, 2])
  }).pipe(Effect.scoped),
)

/** The database does not follow the test clock. So this waits in real time until something has
 * happened. */
const happens = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 1000; i++) {
      if (done(yield* read)) return
      yield* TestClock.withLive(Effect.sleep("5 millis"))
    }
    expect.fail("This did not happen")
  })
const childOf = (store: DatabaseService, parent: Target) =>
  Effect.gen(function* () {
    yield* happens(births(store, parent), (all) => all.length > 0)
    const [birth] = yield* births(store, parent)
    const child = at(birth!.instanceId)
    yield* happens(store.head(child), (row) => row?.status === "running")
    return child
  })
/** Its message to the child has failed so many times and waits for the next try. */
const triedTimes = (store: DatabaseService, parent: Target, times: number) =>
  happens(store.listDuties(parent), (rows) =>
    rows.some((row) => row.kind === "Send" && row.status === "pending" && row.attempts === times),
  )

/** Follows the scans in which the worker looks for work. */
const scansOf = (store: DatabaseService) => {
  const scans: { readonly at: number; done: boolean }[] = []
  let first = Infinity
  const hooks: Partial<DatabaseService> = {
    liveInstancesWithDuties: (chartName, now, limit) => {
      if (scans.at(-1)?.done !== false) scans.push({ at: now, done: false })
      return store.liveInstancesWithDuties(chartName, now, limit)
    },
    // A scan asks for these once it has been to every machine.
    dueObligations: (now, limit) => {
      scans.at(-1)!.done = true
      return store.dueObligations(now, limit)
    },
  }
  return {
    hooks,
    /** The store fails now. Only the scans that begin later count. */
    fails: () => {
      first = scans.length
    },
    /** Such a scan has been to every machine, at the present time of the test clock. */
    scanned: Effect.flatMap(Clock.currentTimeMillis, (now) =>
      happens(
        Effect.sync(() => scans.slice(first).some(({ at, done }) => done && at === now)),
        (done) => done,
      ),
    ),
  }
}

/** Once, the store claims a timer and loses the answer. */
const losesClaim = (store: DatabaseService) => {
  const { hooks, fails, scanned } = scansOf(store)
  let lost = false
  const claimDuties: DatabaseService["claimDuties"] = (grant, ...rest) =>
    Effect.flatMap(store.claimDuties(grant, ...rest), (rows) => {
      if (lost || !rows.some(({ kind }) => kind === "Timer")) return Effect.succeed(rows)
      lost = true
      fails()
      return offline(grant, "claimDuties", "Unknown")
    })
  return { over: { ...hooks, claimDuties }, scanned }
}
it.effect("an event does not wait if a claim fails after the last event", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const { over, scanned } = losesClaim(store)
    const { start, post, notes } = yield* worker(over)
    const one = at("one")
    yield* start(one)
    // This step starts a timer that is due at once.
    yield* post(one, Trip.make({}))
    // The claim has failed, and the worker has looked for more work and found none.
    yield* scanned
    yield* post(one, note(1))
    // The clock stands still, so the event cannot have waited for a pause.
    yield* happens(store.acceptedEvents(one), (rows) => !rows.length)
    expect(yield* notes(one)).toEqual([1])
  }).pipe(Effect.scoped),
)

it.effect("a message of the parent does not wait if a claim fails after the last event", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const { over, scanned } = losesClaim(store)
    const parent = { chartName: book.name, instanceId: "book" }
    let broken = true
    const { startBook, post, send, notes } = yield* worker({
      ...over,
      // The first try to save the event fails.
      commitStep: (input) => {
        if (input.consumeEvent === undefined || !broken) return store.commitStep(input)
        broken = false
        return offline(input.target, "commitStep", "BeforeCommit")
      },
      // So the message of the parent fails too. It comes due again shortly after the claim.
      releaseDuty: (grant, duty, due) =>
        store.releaseDuty(
          grant,
          duty,
          due === undefined || grant.instanceId !== parent.instanceId ? due : due + 150,
        ),
    })
    yield* startBook("book")
    const child = yield* childOf(store, parent)
    yield* post(child, Trip.make({}))
    yield* send(parent, Pass.make({ n: 2 }))
    yield* triedTimes(store, parent, 1)
    yield* TestClock.adjust("200 millis")
    yield* scanned
    yield* TestClock.adjust("150 millis")
    // A pause after the claim would still last for 50 ms.
    yield* happens(notes(child), (all) => all.length > 0)
    expect(yield* notes(child)).toEqual([2])
  }).pipe(Effect.scoped),
)

/** The next reads of the accepted events of this machine fail. */
const failingReads = (store: DatabaseService) => {
  const { hooks, fails, scanned } = scansOf(store)
  const next = { id: "", failures: 0 }
  const acceptedEvents: DatabaseService["acceptedEvents"] = (who, limit) =>
    Effect.suspend(() => {
      if (who.instanceId !== next.id || !next.failures) return store.acceptedEvents(who, limit)
      next.failures--
      fails()
      return offline(who, "acceptedEvents", "Read")
    })
  return { next, over: { ...hooks, acceptedEvents }, scanned }
}
it.effect("a message of the parent does not wait longer than the pause after a failed read", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const parent = { chartName: book.name, instanceId: "book" }
    const first = yield* worker()
    yield* first.startBook("book")
    const child = yield* childOf(store, parent)
    yield* first.end
    // This worker does not know yet that no event is stored for the child.
    const { next, over, scanned } = failingReads(store)
    const { send, notes } = yield* worker(over)
    Object.assign(next, { id: child.instanceId, failures: 2 })
    yield* send(parent, Pass.make({ n: 2 }))
    yield* triedTimes(store, parent, 1)
    yield* TestClock.adjust("200 millis")
    yield* triedTimes(store, parent, 2)
    // The message is due again after 200 ms, but the second pause takes 400.
    yield* TestClock.adjust("200 millis")
    yield* scanned
    yield* triedTimes(store, parent, 2)
    yield* TestClock.adjust("200 millis")
    yield* happens(notes(child), (all) => all.length > 0)
    expect(yield* notes(child)).toEqual([2])
  }).pipe(Effect.scoped),
)

it.effect("an event does not wait longer than the pause after a failed read", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const one = at("one")
    const first = yield* worker()
    yield* first.start(one)
    yield* first.end
    const { next, over, scanned } = failingReads(store)
    const { post, send, notes } = yield* worker(over)
    Object.assign(next, { id: one.instanceId, failures: 1 })
    expect(yield* Effect.flip(send(one, note(1)))).toMatchObject({ _tag: "StorageError" })
    // The worker has looked for work and found none.
    yield* scanned
    yield* post(one, note(2))
    yield* TestClock.adjust("200 millis")
    yield* happens(store.acceptedEvents(one), (rows) => !rows.length)
    expect(yield* notes(one)).toEqual([2])
  }).pipe(Effect.scoped),
)

it.effect("a message of the parent does not wait if a command ends the pause during a scan", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const parent = { chartName: book.name, instanceId: "book" }
    const first = yield* worker()
    yield* first.startBook("book")
    const child = yield* childOf(store, parent)
    yield* first.send(child, note(1), "one")
    yield* first.end
    const { next, over } = failingReads(store)
    const skipped = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const { send, notes } = yield* worker({
      ...over,
      // The scan at 400 ms has passed over the message, and then takes long.
      dueObligations: (now, limit) =>
        Effect.andThen(
          now === 400
            ? Effect.andThen(Deferred.succeed(skipped, undefined), Deferred.await(go))
            : Effect.void,
          store.dueObligations(now, limit),
        ),
    })
    Object.assign(next, { id: child.instanceId, failures: 2 })
    yield* send(parent, Pass.make({ n: 2 }))
    yield* triedTimes(store, parent, 1)
    yield* TestClock.adjust("200 millis")
    yield* triedTimes(store, parent, 2)
    yield* TestClock.adjust("200 millis")
    yield* Deferred.await(skipped)
    yield* TestClock.adjust("200 millis")
    // The child has done this before. So nothing is saved, and nothing wakes the worker.
    yield* send(child, note(1), "one")
    yield* Deferred.succeed(go, undefined)
    yield* happens(notes(child), (all) => all.length > 1)
    expect(yield* notes(child)).toEqual([1, 2])
  }).pipe(Effect.scoped),
)

it.effect("an event does not wait if the clock is set back after a pause", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const one = at("one")
    const first = yield* worker()
    yield* first.start(one)
    yield* first.end
    const { next, over, scanned } = failingReads(store)
    const { post, send, notes } = yield* worker(over)
    Object.assign(next, { id: one.instanceId, failures: 1 })
    expect(yield* Effect.flip(send(one, note(1)))).toMatchObject({ _tag: "StorageError" })
    yield* TestClock.adjust("200 millis")
    // The pause is over, and the worker plans nothing more for it.
    yield* scanned
    yield* TestClock.setTime(100)
    yield* post(one, note(2))
    yield* happens(store.acceptedEvents(one), (rows) => !rows.length)
    expect(yield* notes(one)).toEqual([2])
  }).pipe(Effect.scoped),
)

it.live("a command behind an event has not run if the store loses an answer", () =>
  Effect.gen(function* () {
    const { store, logs, worker } = yield* shelf
    let lost = 0
    const { start, post, send, notes } = yield* worker({
      ...savesOf(1, (input) =>
        Effect.andThen(
          store.commitStep(input),
          lost++ ? Effect.void : offline(input.target, "commitStep", "Unknown"),
        ),
      )(store),
      dropEvent: (grant, id) =>
        Effect.andThen(
          store.dropEvent(grant, id),
          grant.instanceId === "two" ? offline(at("two"), "dropEvent", "Unknown") : Effect.void,
        ),
    })
    const [one, two] = [at("one"), at("two")]
    for (const [who, n] of [
      [one, 1],
      [two, -1],
    ] as const) {
      yield* start(who)
      yield* post(who, note(n))
      expect(yield* Effect.flip(send(who, note(2)))).toMatchObject({
        _tag: "StorageError",
        phase: "BeforeCommit",
      })
      // The first event is gone, so nothing tries it again.
      yield* send(who, note(3)).pipe(Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 50 }))
    }
    expect(lost).toBe(1)
    expect(yield* notes(one)).toEqual([1, 3])
    expect(yield* notes(two)).toEqual([3])
    expect(JSON.stringify(logs).match(/Dropped an accepted command/g)).toHaveLength(1)
  }).pipe(Effect.scoped),
)

for (const [what, phase, reads] of [
  ["does not look for an event that the store refused", "BeforeCommit", false],
  ["finds an event that the store saved although its answer was lost", "Unknown", true],
] as const)
  it.live("the worker " + what, () =>
    Effect.gen(function* () {
      const { store, worker } = yield* shelf
      let looked = false
      const { start, post, send, notes } = yield* worker({
        acceptEvent: (event) =>
          Effect.andThen(
            reads ? Effect.asVoid(store.acceptEvent(event)) : Effect.void,
            offline(event.target, "acceptEvent", phase),
          ),
        acceptedEvents: (...args) => {
          looked = true
          return store.acceptedEvents(...args)
        },
      })
      const one = at("one")
      yield* start(one)
      looked = false
      expect(yield* Effect.flip(post(one, note(1)))).toMatchObject({ _tag: "StorageError", phase })
      // The command must pass the line. If the worker numbered the event,
      // either the follower or this command has looked for it by then.
      yield* send(one, note(2))
      expect(looked).toBe(reads)
      expect(yield* notes(one)).toEqual(reads ? [1, 2] : [2])
    }).pipe(Effect.scoped),
  )

it.live("an Activity runs and publishes once, although an event before its end cannot be saved yet", () =>
  Effect.gen(function* () {
    const { store, worker, settled } = yield* shelf
    let broken = true
    const { engine, start, post } = yield* worker(
      savesOf(1, (input) =>
        broken ? offline(input.target, "commitStep", "BeforeCommit") : store.commitStep(input),
      )(store),
    )
    const one = { chartName: shop.name, instanceId: "one" }
    const begun = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    let runs = 0
    published.length = 0
    errand = Effect.suspend(() => {
      runs++
      return Effect.andThen(Deferred.succeed(begun, undefined), Deferred.await(go))
    })
    const states = Effect.map(engine.snapshot(one.chartName, one.instanceId), (frame) => frame.states)
    yield* start(one)
    yield* Deferred.await(begun)
    yield* post(one, note(1))
    yield* post(one, note(2))
    yield* Effect.sleep("50 millis")
    yield* Deferred.succeed(go, undefined)
    yield* until(states, (now) => now.some((state) => state instanceof Back))
    expect(yield* store.acceptedEvents(one)).toHaveLength(2)
    broken = false
    yield* settled(one)
    expect((yield* states)[0]).toMatchObject({ notes: [1, 2] })
    expect(runs).toBe(1)
    expect(published).toEqual(["Publish"])
  }).pipe(Effect.scoped),
)

// An upgrade can cause one conflict, so the first neither counts nor is logged.
for (const [what, operation, free] of [
  ["can never be saved", "commitStep", 0],
  ["always conflicts with another write", "StaleEpochOrSequence", 1],
] as const)
  it.effect("an event that " + what + " is logged once and dropped after 100 attempts", () =>
    Effect.gen(function* () {
      const { store, logs, worker } = yield* shelf
      const tries: number[] = []
      let next = 0
      const { start, post, send, notes } = yield* worker({
        ...savesOf(13, (input) =>
          Effect.gen(function* () {
            tries.push(yield* Clock.currentTimeMillis)
            // It does not matter whether the store knows that nothing was saved.
            return yield* offline(input.target, operation, tries.length % 2 ? "Unknown" : "BeforeCommit")
          }),
        )({
          ...store,
          ...savesOf(14, (input) =>
            next++ < 5 ? offline(input.target, "commitStep", "BeforeCommit") : store.commitStep(input),
          )(store),
        }),
      })
      const one = at("one")
      yield* start(one)
      for (const n of [13, 14]) yield* post(one, note(n))
      // Neither new events nor commands make the worker try sooner.
      for (let n = 0; n < 20; n++) yield* post(one, note(2))
      for (let n = 0; n < 5; n++) expect((yield* Effect.exit(send(one, note(3))))._tag).toBe("Failure")
      expect(tries).toHaveLength(1)
      const warnings = () => JSON.stringify(logs).match(/Cannot apply accepted events/g) ?? []
      expect(warnings()).toHaveLength(1 - free)
      let left = 1
      for (let i = 0; i < 500 && left; i++) {
        const before = tries.length
        yield* TestClock.adjust("1 minute")
        // The database does not follow this clock, so give the worker time for its next try.
        yield* TestClock.withLive(
          Effect.repeat(Effect.sleep("2 millis"), { until: () => tries.length > before, times: 50 }),
        )
        left = (yield* store.acceptedEvents(one, 1)).length
        // Later, the worker has to wake up by itself.
        if (i < 50 && i % 5 === 0) yield* post(one, note(2))
      }
      expect(tries).toHaveLength(100 + free)
      // One for each of the two events.
      expect(warnings()).toHaveLength(2)
      const pauses = tries.slice(1).map((time, i) => time - tries[i]!)
      expect(pauses.every((pause, i) => pause >= Math.min(60_000, 200 * 2 ** (i - free)))).toBe(true)
      // The count of the first event does not go over to the next one.
      expect(next).toBe(6)
      expect((yield* notes(one)).filter((n) => n !== 2)).toEqual([14])
      expect(JSON.stringify(logs).match(/Dropped an accepted command/g)).toHaveLength(1)
      expect(JSON.stringify(logs)).toMatch(/Dropped an accepted command.*StorageError/)
    }).pipe(Effect.scoped),
  )

it.live("a long line is worked off in parts, and a command waits only for what came before it", () =>
  Effect.gen(function* () {
    const { store, worker, hold } = yield* shelf
    const sizes: number[] = []
    let [read, more] = [0, 0]
    let again: Effect.Effect<unknown> = Effect.void
    const { start, post, send, notes } = yield* worker({
      acceptedEvents: (who, limit) =>
        Effect.tap(store.acceptedEvents(who, limit), (rows) => Effect.sync(() => sizes.push(rows.length))),
      listDuties: (who) =>
        Effect.tap(store.listDuties(who), (rows) =>
          Effect.sync(() => {
            read += rows.filter(({ source }) => source === "Held").length
          }),
        ),
      // For every event that is applied, a new one comes.
      commitStep: (input) =>
        Effect.andThen(
          store.commitStep(input),
          Effect.suspend(() => (input.consumeEvent === undefined ? Effect.void : again)),
        ),
    })
    const one = at("one")
    yield* start(one)
    const step = hold()
    const holding = yield* Effect.forkChild(send(one, Hold.make({})))
    yield* step.begun
    // The worker applies 16 of these by itself, and the first command the others. The second command must
    // not go past the first one then.
    for (let n = 0; n < 32; n++) yield* post(one, note(n))
    again = Effect.suspend(() => (more++ < 500 ? Effect.orDie(post(one, note(1000))) : Effect.void))
    const waiting = yield* Effect.forEach([32, 33, 34], (n) => Effect.forkChild(send(one, note(n))))
    yield* step.end
    yield* Fiber.join(holding)
    for (const fiber of waiting) yield* Fiber.join(fiber)
    again = Effect.void
    expect(more).toBeLessThan(200)
    const all = yield* notes(one)
    expect(all.filter((n) => n < 1000)).toEqual(Array.from({ length: 35 }, (_, i) => i))
    expect(Math.max(...sizes)).toBe(16)
    expect(read).toBe(0)
  }).pipe(Effect.scoped),
)

it.live("an event whose handler meets another parked machine is tried again after a pause", () =>
  Effect.gen(function* () {
    const { logs, worker, hold, settled } = yield* shelf
    const { engine, ops, start, post, send, notes } = yield* worker()
    const [one, two] = [at("one"), at("two")]
    for (const who of [one, two]) yield* start(who)
    const failing = hold(Effect.die(new Error("No duration")))
    yield* send(one, Trip.make({}))
    yield* failing.begun
    yield* failing.end
    const [incident] = yield* until(ops.listParked(page.name), (all) => all.length > 0)
    let tries = 0
    slow = Effect.suspend(() => {
      tries++
      return Effect.asVoid(Effect.orDie(engine.snapshot(one.chartName, one.instanceId)))
    })
    yield* post(two, Hold.make({}))
    yield* post(two, note(1))
    yield* Effect.sleep("100 millis")
    expect(tries).toBe(1)
    yield* ops.interruptParked({
      target: one,
      expectedIncidentId: incident!.incidentId,
      requestId: "end",
    })
    yield* settled(two)
    expect(yield* notes(two)).toEqual([1])
    expect(JSON.stringify(logs)).not.toContain("Dropped")
  }).pipe(Effect.scoped),
)

it.live("an event whose decoder interrupts itself is dropped, and the Activity runs again", () =>
  Effect.gen(function* () {
    const { store, logs, places, worker, settled } = yield* shelf
    const one = { chartName: shop.name, instanceId: "one" }
    let runs = 0
    errand = Effect.suspend(() => {
      runs++
      return Effect.never
    })
    reading = Effect.void
    // This worker does not get to the events that it takes.
    const first = yield* worker({ acceptedEvents: () => Effect.succeed([]) })
    yield* first.start(one)
    yield* until(
      Effect.sync(() => runs),
      (n) => n === 1,
    )
    yield* first.post(one, { _tag: "Reading", n: 1 })
    yield* first.post(one, note(2))
    yield* first.end
    expect(yield* store.acceptedEvents(one)).toHaveLength(2)
    logs.length = places.length = 0

    reading = Effect.interrupt
    const second = yield* worker()
    yield* until(
      Effect.sync(() => runs),
      (n) => n === 2,
    )
    yield* settled(one)
    expect(yield* second.notes(one)).toEqual([2])
    expect(JSON.stringify(logs)).toMatch(/Dropped an accepted command.*Interrupted/)
    expect(places).toEqual([{ ...one, event: "Reading" }])
    errand = Effect.void
  }).pipe(Effect.scoped),
)

it.live("a worker that closes keeps an event whose handler ends because of that", () =>
  Effect.gen(function* () {
    const { store, worker } = yield* shelf
    const { start, post, send, end } = yield* worker()
    const one = { chartName: shop.name, instanceId: "one" }
    // The Activity must not take the turn of the command below.
    errand = Effect.never
    const gates = [1, 2].map(() => ({
      begun: Deferred.makeUnsafe<void>(),
      go: Deferred.makeUnsafe<void>(),
    }))
    const wait = ({ begun, go }: (typeof gates)[number]) =>
      Effect.andThen(Deferred.succeed(begun, undefined), Deferred.await(go))
    // The event is read when it is sent, and again when its turn comes.
    const reads = [
      Effect.void,
      wait(gates[0]!),
      Effect.void,
      Effect.andThen(wait(gates[1]!), Effect.interrupt),
    ]
    reading = Effect.suspend(() => reads.shift() ?? Effect.void)
    yield* start(one)
    yield* post(one, { _tag: "Reading", n: 0 })
    yield* Deferred.await(gates[0]!.begun)
    for (let n = 1; n < 16; n++) yield* post(one, note(n))
    yield* post(one, { _tag: "Reading", n: 16 })
    // After 16 events it is the turn of this command, which first applies the last one.
    const command = yield* Effect.forkChild(Effect.exit(send(one, note(17))))
    yield* Effect.sleep("20 millis")
    yield* Deferred.succeed(gates[0]!.go, undefined)
    yield* Deferred.await(gates[1]!.begun)
    const ending = yield* Effect.forkChild(end)
    yield* Effect.sleep("20 millis")
    yield* Deferred.succeed(gates[1]!.go, undefined)
    yield* Fiber.join(ending)
    expect(Exit.isFailure(yield* Fiber.join(command))).toBe(true)
    expect(yield* store.acceptedEvents(one)).toHaveLength(1)
    errand = Effect.void
  }).pipe(Effect.scoped),
)

it.live("an event that would lose a value when it is saved is refused", () =>
  Effect.gen(function* () {
    const { store, worker, settled } = yield* shelf
    const { start, post, notes } = yield* worker()
    const one = { chartName: shop.name, instanceId: "one" }
    yield* start(one)
    expect(yield* Effect.flip(post(one, { _tag: "Maybe", title: undefined }))).toMatchObject({
      _tag: "MalformedEvent",
    })
    expect(yield* store.acceptedEvents(one)).toEqual([])
    yield* post(one, { _tag: "Maybe", title: "one" })
    yield* post(one, note(1))
    yield* settled(one)
    expect(yield* notes(one)).toEqual([1])
  }).pipe(Effect.scoped),
)

it.live("a busy machine does not hold up the events of another", () =>
  Effect.gen(function* () {
    const { worker, hold, settled } = yield* shelf
    const { start, post, send, notes } = yield* worker()
    const [one, two] = [at("one"), at("two")]
    for (const who of [one, two]) yield* start(who)
    const step = hold()
    const holding = yield* Effect.forkChild(send(one, Hold.make({})))
    yield* step.begun
    yield* post(one, note(1))
    yield* post(two, note(2))
    yield* settled(two)
    expect(yield* notes(two)).toEqual([2])
    yield* step.end
    yield* Fiber.join(holding)
    yield* settled(one)
    expect(yield* notes(one)).toEqual([1])
  }).pipe(Effect.scoped),
)

it.live("a redrive of the parent reaches a child whose events wait for the parent", () =>
  Effect.gen(function* () {
    const { store, worker, settled } = yield* shelf
    const parent = { chartName: book.name, instanceId: "book" }
    let broken = false
    let late: Effect.Effect<void> = Effect.void
    let two: (child: Target) => Effect.Effect<void> = () => Effect.void
    const sends = new Set<string>()
    let steps = 0
    const { ops, startBook, post, send, notes } = yield* worker({
      claimDuties: (...args) =>
        Effect.tap(store.claimDuties(...args), (rows) =>
          Effect.sync(() => {
            for (const row of rows) if (row.kind === "Send") sends.add(row.id)
          }),
        ),
      commitStep: (input) => {
        if (input.consumeEvent !== undefined) steps++
        if (!broken || !sends.has(input.consumeDuty?.id ?? "")) return store.commitStep(input)
        // The child takes two events, and its parent parks before the child applies them.
        late = Effect.asVoid(until(store.head(parent), (row) => !!row?.incidentId)).pipe(Effect.orDie)
        return Effect.andThen(two(input.target), Effect.die(new Error("offline")))
      },
      acceptedEvents: (who, limit) =>
        Effect.andThen(who.chartName === page.name ? late : Effect.void, store.acceptedEvents(who, limit)),
    })
    two = (child) => Effect.orDie(Effect.forEach([1, 2], (n) => post(child, note(n)), { discard: true }))
    yield* startBook("book")
    const [birth] = yield* until(births(store, parent), (all) => all.length > 0)
    const child = { chartName: page.name, instanceId: birth!.instanceId }
    yield* until(store.head(child), (row) => row?.status === "running")
    broken = true
    yield* send(parent, Pass.make({ n: 3 }))
    const [incident] = yield* until(ops.listParked(book.name), (all) => all.length > 0)
    broken = false
    late = Effect.void
    const { target, incidentId } = incident!
    // A later send must not pass the two events, so it has to wait for the parent as well.
    expect(yield* Effect.flip(send(child, note(4)))).toEqual(
      new Engine.InstanceParked({ ...parent, incidentId }),
    )
    expect(yield* notes(child)).toEqual([])
    // Nor does it run the rules and handlers of a step that the store then refuses.
    expect(steps).toBe(0)
    yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "retry" })
    yield* settled(child)
    expect(yield* notes(child)).toEqual([3, 1, 2])
    expect(yield* ops.disposition(target, "retry")).toMatchObject({ outcome: "ReplayCommitted" })
  }).pipe(Effect.scoped),
)

it.live("an interrupt drops the events of a parked machine", () =>
  Effect.gen(function* () {
    const { store, logs, places, worker, hold, settled } = yield* shelf
    const { ops, start, post, send } = yield* worker()
    const one = at("one")
    yield* start(one)
    const step = hold(Effect.die(new Error("No duration")))
    yield* send(one, Trip.make({}))
    yield* step.begun
    yield* post(one, note(1))
    yield* post(one, note(2), "second")
    yield* step.end
    const [incident] = yield* until(ops.listParked(page.name), (all) => all.length > 0)
    const { incidentId, duties } = incident!
    const held = { kind: "Send", source: "Held", state: "Deferred" }
    expect(duties.slice(1)).toMatchObject([held, held])
    // Nothing deletes the incident, so it keeps no copy of what is in the events.
    const [saved] = yield* store.parkIncidents(page.name, { target: one, incidentId })
    expect(saved!.duties.map(({ dutyJson }) => "delivery" in JSON.parse(dutyJson))).toEqual([
      true,
      false,
      false,
    ])
    expect(yield* Effect.flip(post(one, note(3)))).toEqual(
      new Engine.InstanceParked({ ...one, incidentId }),
    )
    yield* ops.interruptParked({ target: one, expectedIncidentId: incidentId, requestId: "end" })
    yield* settled(one)
    expect(yield* Effect.flip(post(one, note(3)))).toEqual(
      new Engine.InstanceEnded({ ...one, status: "interrupted" }),
    )
    expect(JSON.stringify(logs)).toContain("Dropped accepted events with their interrupted machine")
    // The first entry is about the incident itself.
    expect(places).toMatchObject([{ ...one, incidentId }, one])
    expect(places[1]).toEqual({ ...one, count: 2, events: [{ event: "Note" }, { event: "Note" }] })
  }).pipe(Effect.scoped),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service

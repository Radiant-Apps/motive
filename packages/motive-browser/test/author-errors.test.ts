import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Equal,
  Hash,
  Layer,
  Option,
  Schedule,
  Schema,
  SchemaGetter,
} from "effect"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, vi } from "vitest"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { authorErrors, boom, journal, only, savedErrors } from "../../motive/test/author-errors.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import {
  BrowserMigration,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "../src/index.js"
import { BrowserMigrationParticipant, IndexedDbStorageService } from "../src/internal.js"
import { makeLocks, makeSharedWorker } from "./sharedWorkers.js"

type Store = IndexedDbStorageService["Service"]
/** The worker's own engine. These tests register charts while it runs. */
const worker = (change = (store: Store) => store) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const runtime = yield* makeBrowserRuntime(change(yield* IndexedDbStorageService))
      return Context.make(Engine.StatechartEngine, runtime.driver).pipe(
        Context.add(Engine.StatechartOps, runtime.ops),
        Context.add(BrowserMigrationParticipant, runtime.migration),
      )
    }),
  ).pipe(
    Layer.provideMerge(
      IndexedDbStorage.layer({ database: "errors", namespace: "main", indexedDB: new IDBFactory() }),
    ),
  )
authorErrors("browser", () => worker())
savedErrors("browser", () => worker())

/** A test with a log and a worker of its own. */
const logged = <E>(
  body: (
    log: ReturnType<typeof journal>,
  ) => Effect.Effect<void, E, Layer.Success<ReturnType<typeof worker>>>,
  change?: (store: Store) => Store,
) =>
  Effect.suspend(() => {
    const log = journal()
    return body(log).pipe(Effect.provide(worker(change).pipe(Layer.provideMerge(log.logger))))
  })

let mode: "ok" | "encode" | "decode" = "ok"
const Note = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value: string) => (mode === "decode" ? boom("decode-secret") : value)),
    encode: SchemaGetter.transform((value: string) => (mode === "encode" ? boom("encode-secret") : value)),
  }),
)
const note = Note.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const Write = Schema.TaggedStruct("Write", { note: Schema.String })
const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Print = Activity.make("Print", { success: Schema.Struct({ page: Page.Output }) })
const rules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", {
  note,
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Page),
    invoke(Print),
    on(Print.Done),
    on(Print.Error),
    on(Write).update(Book, ({ event }) => ({ note: event.note })),
  ])
}
const book = Statechart.make(Book, { accepts: [Write] })
const who = { chartName: book.name, instanceId: "a" }
const pages = Page.toLayer(
  Page.of({
    prepare: ({ material }) => Effect.succeed(material),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  }),
)
/** A book that has printed its page and owes nothing more until the page expires. */
const printed = (expires: number) =>
  Effect.gen(function* () {
    mode = "ok"
    const engine = yield* Engine.StatechartEngine
    yield* book
      .register({
        timers: { Ttl: () => expires },
        activities: { Print: () => Effect.succeed({ page: "p" }) },
      })
      .pipe(Effect.provide(pages))
    yield* engine.start(book.name, "a")
    const store = yield* IndexedDbStorageService
    yield* Effect.zip(store.head(who), store.listDuties(who)).pipe(
      Effect.repeat({
        until: ([head, duties]) => (head?.seq ?? 0) > 1 && duties.every((duty) => duty.kind === "Expiry"),
        schedule: Schedule.spaced("5 millis"),
      }),
      Effect.timeout("4 seconds"),
    )
    const { seq } = yield* engine.snapshot(book.name, "a")
    return { engine, seq }
  })
it.live("browser: a state codec that throws while saving is logged and nothing is saved", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine, seq } = yield* printed(3_600_000)
      mode = "encode"
      const refused = yield* Effect.flip(engine.send(book.name, "a", { _tag: "Write", note: "x" }))
      expect(refused).toMatchObject({ _tag: "StepDefect", evidence: [{ kind: "Die", index: 0 }] })
      expect(JSON.stringify(refused)).not.toContain("secret")
      expect((yield* only(log, "encode-secret")).annotations).toMatchObject(who)
      mode = "ok"
      expect((yield* engine.snapshot(book.name, "a")).seq).toBe(seq)
    }),
  ),
)

it.live("browser: an accepted event that is dropped is logged once, with what its step threw", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine, seq } = yield* printed(3_600_000)
      mode = "encode"
      yield* engine.send(book.name, "a", { _tag: "Write", note: "x" }, { discard: true })
      expect(yield* only(log, "encode-secret")).toMatchObject({
        message: "Dropped an accepted command",
        annotations: { ...who, event: "Write" },
      })
      mode = "ok"
      expect((yield* engine.snapshot(book.name, "a")).seq).toBe(seq)
    }),
  ),
)

let reads = 0
let thrown = () => new Error("event-secret")
const hostile = (key: PropertyKey) =>
  Object.defineProperty(new Error("event-secret"), key, {
    get: () => boom("the worker ran code of the error"),
  })
/** The worker reads an event when it takes it, and again when it applies it. */
const Unsteady = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value: string) => {
      if ([2, 3].includes(++reads)) throw thrown()
      return value
    }),
    encode: SchemaGetter.transform((value: string) => value),
  }),
)
const Unroll = Schema.TaggedStruct("Unroll", { text: Unsteady })
class Scroll extends State.Atomic<Scroll>()("Scroll", { text: Schema.optionalKey(Schema.String) }) {
  static rules = Rules.of<typeof Scroll>()(this, ({ on }) => [
    on(Unroll).update(Scroll, ({ event }) => ({ text: event.text })),
  ])
}
const scroll = Statechart.make(Scroll, { accepts: [Unroll] })

for (const [what, make, text] of [
  ["", () => new Error("event-secret"), /event-secret[^]*\n\s+at /],
  [", also if its message throws", () => hostile("message"), /could not be read/],
  [", also if its stack throws", () => hostile("stack"), /event-secret/],
  [", also if its hash throws", () => hostile(Hash.symbol), /event-secret[^]*\n\s+at /],
  [", also if its equality throws", () => hostile(Equal.symbol), /event-secret[^]*\n\s+at /],
] as const)
  it.live(
    `browser: what the codec of a waiting event threw is logged once, and the event is not lost${what}`,
    () =>
      logged((log) =>
        Effect.gen(function* () {
          reads = 0
          thrown = make
          yield* scroll.register()
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(scroll.name, "a")
          yield* engine.send(scroll.name, "a", { _tag: "Unroll", text: "x" }, { discard: true })
          yield* engine
            .snapshot(scroll.name, "a")
            .pipe(
              Effect.repeat({ until: ({ seq }) => seq === 2, schedule: Schedule.spaced("20 millis") }),
              Effect.timeout("5 seconds"),
            )
          expect(log.entries).toMatchObject([
            {
              level: "WARN",
              message: "Cannot read an accepted event. It stays saved and waits for a release that can.",
              annotations: { chartName: scroll.name, instanceId: "a", event: "Unroll" },
              cause: expect.stringMatching(text),
            },
          ])
        }),
      ),
  )

it.live("browser: a saved machine that cannot be read is logged once, not on every read", () =>
  logged((log) =>
    Effect.gen(function* () {
      const { engine, seq } = yield* printed(3_600_000)
      const read = engine.snapshot(book.name, "a")
      mode = "decode"
      for (let i = 0; i < 3; i++)
        expect(yield* Effect.flip(read)).toMatchObject({ _tag: "CheckpointIncompatible" })
      expect(yield* only(log, "decode-secret")).toMatchObject({
        message: expect.stringMatching(/unchanged/),
        annotations: { ...who, seq },
      })
      // Once it can be read again, a later failure is a new one.
      mode = "ok"
      yield* read
      mode = "decode"
      yield* Effect.flip(read)
      expect(log.about("decode-secret")).toHaveLength(2)
    }),
  ),
)

it.live("browser: a codec that throws when a scan finds an expired Resource is logged once", () =>
  logged(
    (log) =>
      Effect.gen(function* () {
        const { engine, seq } = yield* printed(300)
        mode = "encode"
        yield* Effect.sleep(800)
        expect(log.about("encode-secret")).toMatchObject([
          {
            level: "WARN",
            message: "Cannot recover machine",
            annotations: who,
            cause: expect.stringMatching(/\n\s+at /),
          },
        ])
        mode = "ok"
        yield* engine
          .snapshot(book.name, "a")
          .pipe(
            Effect.repeat({ until: (frame) => frame.seq > seq, schedule: Schedule.spaced("50 millis") }),
            Effect.timeout("4 seconds"),
          )
      }),
    // Without a saved duty for the expiry, only the scan finds it.
    (store) => ({
      ...store,
      listDuties: (target) =>
        Effect.map(store.listDuties(target), (duties) => duties.filter(({ kind }) => kind !== "Expiry")),
      claimDuties: (grant, now, limit, include = () => true) =>
        store.claimDuties(grant, now, limit, (duty) => duty.kind !== "Expiry" && include(duty)),
    }),
  ),
)

const memoRules = Rules.of<typeof Memo>()
class Memo extends State.Atomic<Memo>()("Memo", { note }) {
  static rules = memoRules(this, ({ on }) => [on(Write)])
}
const memo = Statechart.make(Memo, { accepts: [Write] })
it.live(
  "browser: a codec that throws during a migration is logged, and its caller gets only evidence",
  () =>
    logged((log) =>
      Effect.gen(function* () {
        mode = "ok"
        const engine = yield* Engine.StatechartEngine
        yield* memo.register()
        yield* engine.start(memo.name, "a")
        const declaration = Migration.make({
          from: memo,
          to: memo,
          migrationId: "v2",
          rejection: Schema.Never,
          // The new state is complete. Saving it is what fails.
          migrate: () =>
            Effect.tap(
              memo.restore({ _tag: "Running", configuration: [new Memo({ note: "moved" })] }),
              () =>
                Effect.sync(() => {
                  mode = "encode"
                }),
            ),
        })
        const refused = yield* Effect.flip(BrowserMigration.migrate({ declaration, instanceId: "a" }))
        expect(refused).toMatchObject({ _tag: "CheckpointIncompatible", artifact: "Plan" })
        expect(JSON.stringify(refused)).not.toContain("secret")
        expect(yield* only(log, "encode-secret")).toMatchObject({
          message: "The migration failed and the machine did not change.",
          annotations: { chartName: memo.name, instanceId: "a" },
        })
        mode = "ok"
        expect((yield* engine.snapshot(memo.name, "a")).seq).toBe(1)
      }),
    ),
)

const binderRules = Rules.of<typeof Binder>()
class Binder extends State.Atomic<Binder>()("Binder") {
  static rules = binderRules(this, ({ spawn }) => [spawn(memo)])
}
const binder = Statechart.make(Binder)
it.live("browser: a codec that throws when a migration cancels a child is logged", () =>
  logged((log) =>
    Effect.gen(function* () {
      mode = "ok"
      const engine = yield* Engine.StatechartEngine
      yield* memo.register()
      yield* binder.register()
      yield* engine.start(binder.name, "a")
      const store = yield* IndexedDbStorageService
      yield* store
        .listDuties({ chartName: binder.name, instanceId: "a" })
        .pipe(
          Effect.repeat({ until: (rows) => rows.length === 0, schedule: Schedule.spaced("5 millis") }),
          Effect.timeout("4 seconds"),
        )
      const declaration = Migration.make({
        from: binder,
        to: binder,
        migrationId: "replace",
        rejection: Schema.Never,
        migrate: (source) =>
          Effect.suspend(() => {
            mode = "encode"
            const child = Option.getOrThrow(source.child(memo))
            return binder.restore({
              _tag: "Running",
              configuration: [new Binder()],
              dispositions: [Migration.replace(child, memo)],
            })
          }),
      })
      const refused = yield* Effect.flip(BrowserMigration.migrate({ declaration, instanceId: "a" }))
      expect(refused).toMatchObject({ _tag: "StepDefect" })
      expect(JSON.stringify(refused)).not.toContain("secret")
      expect((yield* only(log, "encode-secret")).annotations).toMatchObject({ chartName: memo.name })
      mode = "ok"
    }),
  ),
)

const Lease = Resource.make("Lease", { key: Schema.String, resource: Schema.String })
const Relet = Resource.make("Lease", { key: Note, resource: Schema.String })
const Hold = Activity.make("Hold", {
  input: Schema.Struct({ lease: Lease.Input }),
  success: Schema.Void,
})
const studyRules = Rules.of<typeof Study>()
class Study extends State.Atomic<Study>()("Study") {
  static rules = studyRules(this, ({ provide, invoke, on }) => [
    provide(Lease),
    invoke(Hold, () => ({ lease: Lease.acquire("desk") })),
    on(Hold.Done),
    on(Hold.Error),
  ])
}
const laterRules = Rules.of<typeof Later>()
class Later extends State.Atomic<Later>()("Study") {
  static rules = laterRules(this, ({ provide }) => [provide(Relet)])
}
const study = Statechart.make(Study)
const later = Statechart.make(Later)
for (const what of ["hook", "codec"] as const)
  it.live("browser: work of a machine of another release is logged once if its " + what + " throws", () =>
    Effect.gen(function* () {
      const log = journal()
      const target = { chartName: study.name, instanceId: "a" }
      const owed = (until: (tries: number) => boolean) =>
        Effect.flatMap(IndexedDbStorageService, (store) =>
          store.listDuties(target).pipe(
            Effect.repeat({
              until: (rows) => rows.some((row) => row.kind === "Release" && until(row.attempts)),
              schedule: Schedule.spaced("10 millis"),
            }),
            Effect.timeout("8 seconds"),
          ),
        )
      const leases = { acquire: () => Effect.succeed("desk"), release: () => Effect.void }
      const earlier = study
        .toLayer({ activities: { Hold: () => Effect.void } })
        .pipe(Layer.provide(Lease.toLayer(Lease.of({ ...leases, releaseGrant: () => Effect.never }))))
      const next = later
        .toLayer()
        .pipe(
          Layer.provide(Relet.toLayer(Relet.of({ ...leases, releaseGrant: () => boom("hook-secret") }))),
        )
      mode = "ok"
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(study.name, "a")
        yield* owed((tries) => tries > 0)
      }).pipe(
        Effect.provide(BrowserStatechartEngine.layer(earlier, { beforeReady: Effect.void }), {
          local: true,
        }),
      )
      if (what === "codec") mode = "decode"
      yield* Effect.provide(
        owed((tries) => tries > 3),
        BrowserStatechartEngine.layer(next, { beforeReady: Effect.void }),
        { local: true },
      ).pipe(Effect.provide(log.logger))
      mode = "ok"
      expect(log.about(what === "hook" ? "hook-secret" : "decode-secret")).toMatchObject([
        {
          level: "WARN",
          message: "Cannot deliver work owed by an incompatible machine",
          annotations: target,
          cause: expect.stringMatching(/\n\s+at /),
        },
      ])
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "owed", namespace: "main", indexedDB: new IDBFactory() }),
      ),
    ),
  )

class Realm extends Context.Service<Realm, "tab" | "worker">()("test/Realm") {}
const Local = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((value: string) =>
      Effect.map(Realm, (realm) => (realm === "tab" ? boom("tab-secret") : value)),
    ),
    encode: SchemaGetter.transform((value: string) => value),
  }),
)
class Sheet extends State.Atomic<Sheet>()("Sheet", {
  text: Local.pipe(Schema.withConstructorDefault(Effect.succeed("hello"))),
}) {}
const sheet = Statechart.make(Sheet)
afterEach(() => {
  vi.unstubAllGlobals()
})
it.live("browser: a codec that throws only in the tab is logged there", () => {
  const [inWorker, inTab] = [journal(), journal()]
  return Effect.gen(function* () {
    const locks = makeLocks()
    const engineLayer = BrowserStatechartEngine.layer(
      sheet.toLayer().pipe(Layer.provide(Layer.succeed(Realm, "worker"))),
      { beforeReady: Effect.void },
    ).pipe(
      Layer.provide(
        IndexedDbStorage.layer({ database: "tab", namespace: "main", indexedDB: new IDBFactory() }),
      ),
    )
    const worker = yield* makeSharedWorker(locks, (host) =>
      BrowserStatechartEngine.runResident(engineLayer, { ...host, lockName: "app" }).pipe(
        Effect.provide(inWorker.logger),
      ),
    )
    vi.stubGlobal("navigator", { locks: locks.owner().locks })
    const services = yield* Layer.build(
      BrowserStatechartClient.layerResident({
        workerUrl: "/worker.js",
        workerName: "app",
        workerFactory: worker.open,
      }),
    )
    const engine = Context.get(services, Engine.StatechartEngine)
    yield* engine.declare(sheet).pipe(Effect.provideService(Realm, "tab"))
    yield* engine.start(sheet.name, "a")
    const refused = yield* Effect.flip(engine.snapshot(sheet.name, "a"))
    expect(refused).toMatchObject({ _tag: "CheckpointIncompatible", artifact: "Snapshot" })
    expect(JSON.stringify(refused)).not.toContain("secret")
    expect((yield* only(inTab, "tab-secret")).annotations).toMatchObject({
      chartName: "Sheet",
      instanceId: "a",
    })
    expect(inWorker.entries).toEqual([])
  }).pipe(Effect.provide(inTab.logger), Effect.scoped)
})

const broken = (operation: string, phase: Engine.StorageError["phase"]) =>
  new Engine.StorageError({ ...who, operation, phase, evidence: [] })
let unplugged = false
it.live("browser: an exception that came with a failed read of a machine is logged", () =>
  logged(
    (log) =>
      Effect.gen(function* () {
        const { engine } = yield* printed(3_600_000)
        unplugged = true
        const refused = yield* Effect.flip(engine.snapshot(book.name, "a"))
        unplugged = false
        expect(refused).toMatchObject({ _tag: "StorageError", operation: "ledgers" })
        expect(yield* only(log, "cleanup-secret")).toMatchObject({
          message: "The caller got only another error of the same failure.",
          annotations: who,
        })
      }),
    (store) => ({
      ...store,
      providerLedgers: (target) =>
        Effect.suspend(() =>
          unplugged
            ? Effect.failCause(
                Cause.combine(
                  Cause.fail(broken("ledgers", "Read")),
                  Cause.die(new Error("cleanup-secret")),
                ),
              )
            : store.providerLedgers(target),
        ),
    }),
  ),
)

const Tell = Activity.make("Tell", { success: Schema.Void })
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ invoke, on }) => [invoke(Tell), on(Tell.Done)])
}
const desk = Statechart.make(Desk)
it.live("browser: a failure whose incident is saved without confirmation is logged once", () =>
  logged(
    (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* desk.register({ activities: { Tell: () => boom("emit-secret") } })
        yield* engine.start(desk.name, "a")
        const entry = yield* only(log, "emit-secret")
        expect(entry.message).toMatch(/could not confirm/)
        expect(entry.annotations).toMatchObject({ chartName: "Desk", instanceId: "a", kind: "Activity" })
        const ops = yield* Engine.StatechartOps
        expect(yield* ops.listParked(desk.name)).toHaveLength(1)
      }),
    (store) => ({
      ...store,
      commitPark: (input) =>
        Effect.andThen(store.commitPark(input), Effect.fail(broken("commitPark", "Unknown"))),
    }),
  ),
)

const Letter = Schema.TaggedStruct("Letter", {
  text: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform(() => boom("letter-secret")),
      encode: SchemaGetter.transform((value: string) => value),
    }),
  ),
})
const writerRules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writerRules(this, ({ entry }) => [entry().emit(Letter, () => ({ text: "hello" }))])
}
const writer = Statechart.make(Writer)
const readerRules = Rules.of<typeof Reader>()
class Reader extends State.Atomic<Reader>()("Reader") {
  static rules = readerRules(this, ({ spawn, on }) => [spawn(writer), on(writer.emits.Letter)])
}
const reader = Statechart.make(Reader)
const houseRules = Rules.of<typeof House>()
class House extends State.Atomic<House>()("House") {
  static rules = houseRules(this, ({ spawn }) => [spawn(reader)])
}
const house = Statechart.make(House)
it.live("browser: a child that cannot read a message is logged once, and its parent leads to it", () =>
  logged((log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* Effect.all([writer.register(), reader.register(), house.register()])
      yield* engine.start(house.name, "a")
      const entry = yield* only(log, "letter-secret")
      expect(entry.message).toMatch(/its parent was told/)
      expect(entry.annotations).toMatchObject({ chartName: "Reader", kind: "ChildEmit" })
      const [incident] = yield* (yield* Engine.StatechartOps).listParked(house.name)
      expect(
        log.entries.find((each) => each.annotations.incidentId === incident?.incidentId),
      ).toMatchObject({
        annotations: {
          chartName: "House",
          childChartName: "Reader",
          childInstanceId: entry.annotations.instanceId,
        },
      })
    }),
  ),
)

const End = Activity.make("End", { success: Schema.Void })
const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Compound<Kid>()("Kid") {
  static states = States.make(() => [Busy, Over])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = kidRules(this, ({ invoke, on }) => [invoke(End), on(End.Done, Over)])
}
class Over extends State.Done<Over>()("Over") {}
const kid = Statechart.make(Kid)
const Wait = Activity.make("Wait", { success: Schema.Never })
const homeRules = Rules.of<typeof Home>()
class Home extends State.Atomic<Home>()("Home", {
  kids: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) {
  static rules = homeRules(this, ({ spawn, invoke, on }) => [
    spawn(kid),
    invoke(Wait),
    on(kid.Done).update(Home, (): { kids: number } => boom("home-secret")),
  ])
}
const home = Statechart.make(Home)
const closes = { fail: false, failed: 0 }
it.live("browser: a failure is logged even if the database fails right after its incident", () =>
  logged(
    (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const begun = yield* Deferred.make<void>()
        const stopped = yield* Deferred.make<number>()
        yield* kid.register({ activities: { End: () => Deferred.await(begun) } })
        yield* home.register({
          activities: {
            Wait: () =>
              Effect.andThen(Deferred.succeed(begun, undefined), Effect.never).pipe(
                Effect.ensuring(
                  Deferred.complete(
                    stopped,
                    Effect.sync(() => log.about("home-secret").length),
                  ),
                ),
              ),
          },
        })
        yield* engine.start(home.name, "a")
        const entry = yield* only(log, "home-secret")
        const [incident] = yield* (yield* Engine.StatechartOps).listParked(home.name)
        expect(entry.annotations).toMatchObject({
          chartName: "Home",
          instanceId: "a",
          incidentId: incident!.incidentId,
        })
        expect(closes.failed).toBe(1)
        // A failed write after the incident must not keep the parent running.
        // The finalizer should already have seen the log entry.
        expect(yield* Deferred.await(stopped).pipe(Effect.timeoutOption("1 second"))).toEqual(
          Option.some(1),
        )
      }),
    (store) => ({
      ...store,
      commitPark: (input) =>
        Effect.tap(store.commitPark(input), () =>
          Effect.sync(() => {
            closes.fail = true
          }),
        ),
      completeDuty: (...args) =>
        Effect.suspend(() => {
          if (!closes.fail) return store.completeDuty(...args)
          closes.fail = false
          closes.failed++
          return Effect.fail(broken("completeDuty", "BeforeCommit"))
        }),
    }),
  ),
)
